import {
  encodeSseEvent,
  likelyIncompleteReply,
  outputTokenCount,
  parseUpstreamSse,
  streamedMetadata,
  streamedText,
} from "./chat-protocol.js";
import { constantTimeEqual, hash, passwordHash, randomToken } from "./auth-crypto.js";
import {
  HttpError,
  boundedInteger,
  errorResponse,
  json,
  readJson,
  securityHeaders,
} from "./http.js";
import { recordModelEvent, runModelWithFallback } from "./model-runtime.js";
import { handleConversationShare, handlePublicShare } from "./shares.js";
import { handleFiles } from "./files.js";

export { likelyIncompleteReply, parseUpstreamSse, streamedText } from "./chat-protocol.js";
export { boundedInteger } from "./http.js";

const MODEL = "@cf/qwen/qwen3-30b-a3b-fp8";
const GUEST_DAILY_LIMIT = 5;
const USER_DAILY_LIMIT = 40;
const ADMIN_DAILY_LIMIT = 200;
const FREE_TIER_GLOBAL_DAILY_LIMIT = 20;
const MAX_MESSAGE_CHARS = 6000;
const SESSION_DAYS = 30;
const RATE_RETENTION_MS = 2 * 24 * 60 * 60 * 1000;
const RATE_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const EVENT_RETENTION_DAYS = 30;
const USAGE_RETENTION_DAYS = 35;
const REVOKED_SHARE_RETENTION_DAYS = 7;
const BASE_SYSTEM_PROMPT = [
  "You are SERA, a polished, helpful bilingual Arabic and English assistant.",
  "Reply naturally in the user's language. Be accurate, practical, and honest about uncertainty.",
  "Never invent current facts, tool use, web access, citations, or sources.",
  "Use GitHub-flavored Markdown when structure helps. Label fenced code blocks with the correct language.",
  "Fit the answer within the available output budget. Prefer a concise complete answer over an unfinished long answer, and never intentionally stop mid-sentence.",
].join(" ");
const CHAT_MODE_CONFIG = {
  fast: {
    instruction: "Prioritize a direct, concise answer. Expand only when useful or requested.",
    maxTokens: 2000,
    temperature: 0.5,
  },
  think: {
    instruction: "Analyze complex requests carefully, check assumptions, and give a clear conclusion with verifiable steps. Do not reveal hidden chain-of-thought; provide only a concise reasoning summary when helpful.",
    maxTokens: 3200,
    temperature: 0.35,
  },
  code: {
    instruction: "Act as a senior software engineering assistant. Produce runnable code, state important assumptions, debug precisely, and explain commands and changes. Use fenced code blocks with language labels.",
    maxTokens: 3200,
    temperature: 0.3,
  },
};

const ALLOWED_ORIGINS = new Set([
  "https://our-ai-app.songokualshareef.workers.dev",
]);

let schemaPromise;
let lastRateCleanup = 0;

function resolveChatMode(value) {
  const id = typeof value === "string" && Object.hasOwn(CHAT_MODE_CONFIG, value) ? value : "fast";
  return { id, ...CHAT_MODE_CONFIG[id] };
}

function modelUserMessage(message, mode) {
  return `${message}\n\n${mode.id === "fast" ? "/no_think" : "/think"}`;
}

async function initDb(db) {
  if (!schemaPromise) {
    schemaPromise = db.batch([
      db.prepare("CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password_hash TEXT NOT NULL, salt TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', role TEXT NOT NULL DEFAULT 'user', created_at TEXT NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS usage_counters (subject_type TEXT NOT NULL, subject_id TEXT NOT NULL, usage_date TEXT NOT NULL, message_count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(subject_type, subject_id, usage_date))"),
      db.prepare("CREATE TABLE IF NOT EXISTS rate_windows (rate_key TEXT NOT NULL, window_start INTEGER NOT NULL, request_count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(rate_key, window_start))"),
      db.prepare("CREATE TABLE IF NOT EXISTS conversation_shares (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, user_id TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL, expires_at TEXT NOT NULL, created_at TEXT NOT NULL, revoked_at TEXT)"),
      db.prepare("CREATE TABLE IF NOT EXISTS system_events (id TEXT PRIMARY KEY, event_type TEXT NOT NULL, user_id TEXT, conversation_id TEXT, mode TEXT, model TEXT, duration_ms INTEGER NOT NULL DEFAULT 0, success INTEGER NOT NULL DEFAULT 0, retry_used INTEGER NOT NULL DEFAULT 0, fallback_used INTEGER NOT NULL DEFAULT 0, error_code TEXT, created_at TEXT NOT NULL)"),
      db.prepare("CREATE TABLE IF NOT EXISTS file_uploads (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, conversation_id TEXT, r2_key TEXT UNIQUE NOT NULL, filename TEXT NOT NULL, content_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, created_at TEXT NOT NULL)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_conversations_user_updated ON conversations(user_id, updated_at DESC)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON messages(conversation_id, created_at)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_users_status_created ON users(status, created_at DESC)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_shares_token ON conversation_shares(token_hash)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_shares_conversation ON conversation_shares(conversation_id, revoked_at)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_events_created ON system_events(created_at DESC)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_files_user_created ON file_uploads(user_id, created_at DESC)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_files_conversation ON file_uploads(conversation_id, created_at)"),
    ]).catch((error) => {
      schemaPromise = undefined;
      throw error;
    });
  }
  await schemaPromise;
}

function bearerToken(request) {
  const authorization = request.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+([A-Za-z0-9_-]{32,200})$/i);
  return match?.[1] || null;
}

async function sessionUser(request, db) {
  const token = bearerToken(request);
  if (!token) return null;
  const tokenHash = await hash(token);
  const user = await db.prepare(
    "SELECT users.id, users.email, users.name, users.status, users.role, sessions.expires_at FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.token_hash = ?",
  ).bind(tokenHash).first();
  if (!user || user.expires_at <= new Date().toISOString() || user.status !== "approved") {
    await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
    return null;
  }
  return { ...user, tokenHash };
}

async function requireUser(request, db) {
  const user = await sessionUser(request, db);
  if (!user) throw new HttpError(401, "UNAUTHORIZED", "Sign in is required");
  return user;
}

async function requireAdmin(request, db) {
  const user = await requireUser(request, db);
  if (user.role !== "admin") throw new HttpError(403, "FORBIDDEN", "Administrator access is required");
  return user;
}

async function consumeWindow(db, key, limit, windowMs) {
  const windowStart = Math.floor(Date.now() / windowMs) * windowMs;
  const row = await db.prepare(`
    INSERT INTO rate_windows(rate_key, window_start, request_count) VALUES(?, ?, 1)
    ON CONFLICT(rate_key, window_start) DO UPDATE SET request_count = request_count + 1
    WHERE rate_windows.request_count < ?
    RETURNING request_count
  `).bind(key, windowStart, limit).first();
  return { allowed: Boolean(row), remaining: row ? Math.max(0, limit - Number(row.request_count)) : 0 };
}

function scheduleRateWindowCleanup(db, ctx) {
  const now = Date.now();
  if (now - lastRateCleanup < RATE_CLEANUP_INTERVAL_MS) return;
  lastRateCleanup = now;
  const cleanup = db.prepare("DELETE FROM rate_windows WHERE window_start < ?")
    .bind(now - RATE_RETENTION_MS)
    .run()
    .catch((error) => {
      console.error(JSON.stringify({ message: String(error?.message || error), phase: "rate_window_cleanup" }));
    });
  if (ctx?.waitUntil) ctx.waitUntil(cleanup);
}

async function cleanupExpiredData(db, now = new Date()) {
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const eventCutoff = new Date(nowMs - EVENT_RETENTION_DAYS * 86_400_000).toISOString();
  const usageCutoff = new Date(nowMs - USAGE_RETENTION_DAYS * 86_400_000).toISOString().slice(0, 10);
  const revokedShareCutoff = new Date(nowMs - REVOKED_SHARE_RETENTION_DAYS * 86_400_000).toISOString();

  return db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at < ?").bind(nowIso),
    db.prepare("DELETE FROM conversation_shares WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)")
      .bind(nowIso, revokedShareCutoff),
    db.prepare("DELETE FROM rate_windows WHERE window_start < ?").bind(nowMs - RATE_RETENTION_MS),
    db.prepare("DELETE FROM system_events WHERE created_at < ?").bind(eventCutoff),
    db.prepare("DELETE FROM usage_counters WHERE usage_date < ?").bind(usageCutoff),
  ]);
}

async function reserveDailyUsage(db, type, subjectId, limit) {
  const date = new Date().toISOString().slice(0, 10);
  const row = await db.prepare(`
    INSERT INTO usage_counters(subject_type, subject_id, usage_date, message_count) VALUES(?, ?, ?, 1)
    ON CONFLICT(subject_type, subject_id, usage_date) DO UPDATE SET message_count = message_count + 1
    WHERE usage_counters.message_count < ?
    RETURNING message_count
  `).bind(type, subjectId, date, limit).first();
  return { allowed: Boolean(row), date, used: Number(row?.message_count || limit), remaining: row ? Math.max(0, limit - Number(row.message_count)) : 0 };
}

async function refundDailyUsage(db, type, subjectId, date) {
  await db.prepare("UPDATE usage_counters SET message_count = MAX(0, message_count - 1) WHERE subject_type = ? AND subject_id = ? AND usage_date = ?")
    .bind(type, subjectId, date).run();
}

async function refundChatReservations(db, subjectType, subjectId, date) {
  const results = await Promise.allSettled([
    refundDailyUsage(db, subjectType, subjectId, date),
    refundDailyUsage(db, "system", "workers-ai-free", date),
  ]);
  const failed = results.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
}

function validateEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    throw new HttpError(400, "INVALID_EMAIL", "Enter a valid email address");
  }
  return email;
}

function validateName(value) {
  const name = String(value || "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 60) throw new HttpError(400, "INVALID_NAME", "Name must be between 2 and 60 characters");
  return name;
}

function validatePassword(value) {
  const password = String(value || "");
  if (password.length < 10 || password.length > 128) {
    throw new HttpError(400, "INVALID_PASSWORD", "Password must be between 10 and 128 characters");
  }
  return password;
}

function validateTitle(value, fallback = "محادثة جديدة") {
  const title = String(value || "").trim().replace(/\s+/g, " ");
  if (!title) return fallback;
  if (title.length > 100) throw new HttpError(400, "INVALID_TITLE", "Conversation title is too long");
  return title;
}

function validateMessage(value) {
  const message = String(value || "").trim();
  if (!message) throw new HttpError(400, "MESSAGE_REQUIRED", "Message is required");
  if (message.length > MAX_MESSAGE_CHARS) throw new HttpError(400, "MESSAGE_TOO_LONG", `Message must be ${MAX_MESSAGE_CHARS} characters or fewer`);
  return message;
}

function titleFromMessage(message) {
  const compact = message.replace(/\s+/g, " ").trim();
  return compact.length <= 64 ? compact : `${compact.slice(0, 61)}…`;
}

async function getOwnedConversation(db, id, userId) {
  return db.prepare("SELECT id, user_id, title, created_at, updated_at FROM conversations WHERE id = ? AND user_id = ?")
    .bind(id, userId).first();
}

async function storedChatHistory(db, conversationId, message, regenerate) {
  const rows = await db.prepare(`
    SELECT id, role, content, created_at FROM (
      SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 16
    ) ORDER BY created_at ASC
  `).bind(conversationId).all();
  const stored = (rows.results || []).filter((item) => item.role === "user" || item.role === "assistant");
  let regeneratedTurn = null;

  if (regenerate) {
    const previousUser = stored.at(-2);
    const previousAssistant = stored.at(-1);
    if (
      !previousUser || previousUser.role !== "user" || previousUser.content !== message ||
      !previousAssistant || previousAssistant.role !== "assistant"
    ) {
      throw new HttpError(409, "REGENERATE_MISMATCH", "The last saved turn no longer matches this message");
    }
    regeneratedTurn = { userId: previousUser.id, assistantId: previousAssistant.id };
    stored.splice(-2, 2);
  }

  return {
    history: stored.map(({ role, content }) => ({ role, content })),
    regeneratedTurn,
  };
}

function suppliedGuestHistory(body, message) {
  if (!Array.isArray(body.history)) return [];
  const history = body.history.slice(-8).map((item) => ({
    role: item?.role === "assistant" ? "assistant" : "user",
    content: String(item?.content || "").trim().slice(0, 2000),
  })).filter((item) => item.content);

  // Older clients included the newly submitted prompt in `history`. The model
  // receives it below, so remove only that trailing duplicate.
  const last = history.at(-1);
  if (last?.role === "user" && last.content === message) history.pop();
  return history;
}

async function handleAuth(request, env, url, headers, requestId, ipHash) {
  if (url.pathname === "/auth/register" && request.method === "POST") {
    const throttle = await consumeWindow(env.DB, `register:${ipHash}`, 5, 60 * 60 * 1000);
    if (!throttle.allowed) throw new HttpError(429, "TOO_MANY_REQUESTS", "Too many registration attempts. Try again later");
    const body = await readJson(request, 8_000);
    const email = validateEmail(body.email);
    const name = validateName(body.name);
    const password = validatePassword(body.password);
    const salt = randomToken(16);
    const passwordHashValue = await passwordHash(password, salt);
    try {
      await env.DB.prepare("INSERT INTO users(id, email, name, password_hash, salt, status, role, created_at) VALUES(?, ?, ?, ?, ?, 'pending', 'user', ?)")
        .bind(crypto.randomUUID(), email, name, passwordHashValue, salt, new Date().toISOString()).run();
    } catch (error) {
      if (String(error?.message || error).toLowerCase().includes("unique")) {
        throw new HttpError(409, "EMAIL_EXISTS", "This email is already registered");
      }
      throw error;
    }
    return json({ ok: true, status: "pending" }, 201, headers, requestId);
  }

  if (url.pathname === "/auth/login" && request.method === "POST") {
    const body = await readJson(request, 8_000);
    const email = validateEmail(body.email);
    const password = String(body.password || "");
    const emailHash = await hash(email);
    const [ipThrottle, accountThrottle] = await Promise.all([
      consumeWindow(env.DB, `login-ip:${ipHash}`, 15, 15 * 60 * 1000),
      consumeWindow(env.DB, `login-account:${emailHash}`, 8, 15 * 60 * 1000),
    ]);
    if (!ipThrottle.allowed || !accountThrottle.allowed) {
      throw new HttpError(429, "TOO_MANY_REQUESTS", "Too many sign-in attempts. Try again later");
    }
    const user = await env.DB.prepare("SELECT id, email, name, password_hash, salt, status, role FROM users WHERE email = ?").bind(email).first();
    const candidateHash = await passwordHash(password, user?.salt || "missing-user-salt");
    if (!user || !constantTimeEqual(candidateHash, user.password_hash)) {
      throw new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password");
    }
    if (user.status === "pending") throw new HttpError(403, "ACCOUNT_PENDING", "Your account is waiting for approval");
    if (user.status === "blocked") throw new HttpError(403, "ACCOUNT_BLOCKED", "Your account has been blocked");
    if (user.status !== "approved") throw new HttpError(403, "ACCOUNT_INACTIVE", "Your account is not active");
    const token = randomToken();
    const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(new Date().toISOString()),
      env.DB.prepare("INSERT INTO sessions(token_hash, user_id, expires_at) VALUES(?, ?, ?)").bind(await hash(token), user.id, expiresAt),
    ]);
    return json({ token, expiresAt, user: { id: user.id, email: user.email, name: user.name, role: user.role } }, 200, headers, requestId);
  }

  if (url.pathname === "/auth/change-password" && request.method === "POST") {
    const user = await requireUser(request, env.DB);
    const throttle = await consumeWindow(env.DB, `change-password:${user.id}`, 5, 60 * 60 * 1000);
    if (!throttle.allowed) {
      throw new HttpError(429, "TOO_MANY_REQUESTS", "Too many password change attempts. Try again later");
    }
    const body = await readJson(request, 8_000);
    const currentPassword = String(body.currentPassword ?? body.current_password ?? "");
    const newPassword = validatePassword(body.newPassword ?? body.new_password);
    if (!currentPassword || currentPassword.length > 128) {
      throw new HttpError(400, "CURRENT_PASSWORD_REQUIRED", "Current password is required");
    }
    if (currentPassword === newPassword) {
      throw new HttpError(400, "PASSWORD_UNCHANGED", "New password must be different from the current password");
    }
    const credentials = await env.DB.prepare("SELECT password_hash, salt FROM users WHERE id = ? AND status = 'approved'")
      .bind(user.id).first();
    const candidateHash = await passwordHash(currentPassword, credentials?.salt || "missing-user-salt");
    if (!credentials || !constantTimeEqual(candidateHash, credentials.password_hash)) {
      throw new HttpError(401, "INVALID_CURRENT_PASSWORD", "Current password is incorrect");
    }

    const salt = randomToken(16);
    const nextPasswordHash = await passwordHash(newPassword, salt);
    const token = randomToken();
    const tokenHash = await hash(token);
    const expiresAt = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
    await env.DB.batch([
      env.DB.prepare("UPDATE users SET password_hash = ?, salt = ? WHERE id = ? AND status = 'approved'")
        .bind(nextPasswordHash, salt, user.id),
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id),
      env.DB.prepare("INSERT INTO sessions(token_hash, user_id, expires_at) VALUES(?, ?, ?)")
        .bind(tokenHash, user.id, expiresAt),
    ]);
    return json({
      ok: true,
      token,
      expiresAt,
      user: { id: user.id, email: user.email, name: user.name, role: user.role },
    }, 200, headers, requestId);
  }

  if (url.pathname === "/auth/logout" && request.method === "POST") {
    const token = bearerToken(request);
    if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hash(token)).run();
    return json({ ok: true }, 200, headers, requestId);
  }

  if ((url.pathname === "/auth/me" || url.pathname === "/me") && request.method === "GET") {
    const user = await requireUser(request, env.DB);
    const limit = user.role === "admin" ? ADMIN_DAILY_LIMIT : USER_DAILY_LIMIT;
    const today = new Date().toISOString().slice(0, 10);
    const usage = await env.DB.prepare("SELECT message_count FROM usage_counters WHERE subject_type = 'user' AND subject_id = ? AND usage_date = ?")
      .bind(user.id, today).first();
    return json({ user: { id: user.id, email: user.email, name: user.name, role: user.role }, usage: { used: Number(usage?.message_count || 0), limit, remaining: Math.max(0, limit - Number(usage?.message_count || 0)) } }, 200, headers, requestId);
  }
  return null;
}

async function handleConversations(request, env, url, headers, requestId) {
  if (url.pathname === "/conversations") {
    const user = await requireUser(request, env.DB);
    if (request.method === "GET") {
      const limit = boundedInteger(url.searchParams.get("limit"), 50, 1, 100);
      const query = String(url.searchParams.get("q") || "").trim().slice(0, 100);
      const rows = await env.DB.prepare(`
        SELECT c.id, c.title, c.created_at, c.updated_at,
          COUNT(m.id) AS message_count,
          COALESCE((SELECT content FROM messages lm WHERE lm.conversation_id = c.id ORDER BY lm.created_at DESC LIMIT 1), '') AS preview
        FROM conversations c LEFT JOIN messages m ON m.conversation_id = c.id
        WHERE c.user_id = ?
          AND (? = '' OR instr(lower(c.title), lower(?)) > 0 OR EXISTS (
            SELECT 1 FROM messages sm
            WHERE sm.conversation_id = c.id AND instr(lower(sm.content), lower(?)) > 0
          ))
        GROUP BY c.id ORDER BY c.updated_at DESC LIMIT ?
      `).bind(user.id, query, query, query, limit).all();
      return json({ conversations: rows.results || [] }, 200, headers, requestId);
    }
    if (request.method === "POST") {
      const body = await readJson(request, 4_000);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const title = validateTitle(body.title);
      await env.DB.prepare("INSERT INTO conversations(id, user_id, title, created_at, updated_at) VALUES(?, ?, ?, ?, ?)")
        .bind(id, user.id, title, now, now).run();
      return json({ conversation: { id, title, created_at: now, updated_at: now } }, 201, headers, requestId);
    }
  }

  const match = url.pathname.match(/^\/conversations\/([0-9a-f-]{36})(?:\/(messages|share))?$/i);
  if (!match) return null;
  const user = await requireUser(request, env.DB);
  const conversation = await getOwnedConversation(env.DB, match[1], user.id);
  if (!conversation) throw new HttpError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");

  if (match[2] === "share") {
    return handleConversationShare(request, env.DB, url, headers, requestId, user, conversation);
  }
  if (match[2] === "messages" && request.method === "GET") {
    const rows = await env.DB.prepare("SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC LIMIT 300")
      .bind(conversation.id).all();
    return json({ conversation, messages: rows.results || [] }, 200, headers, requestId);
  }
  if (!match[2] && request.method === "GET") {
    const rows = await env.DB.prepare("SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC LIMIT 300")
      .bind(conversation.id).all();
    return json({ conversation, messages: rows.results || [] }, 200, headers, requestId);
  }
  if (!match[2] && request.method === "PATCH") {
    const body = await readJson(request, 4_000);
    const title = validateTitle(body.title, "");
    if (!title) throw new HttpError(400, "INVALID_TITLE", "Conversation title is required");
    const updatedAt = new Date().toISOString();
    await env.DB.prepare("UPDATE conversations SET title = ?, updated_at = ? WHERE id = ? AND user_id = ?")
      .bind(title, updatedAt, conversation.id, user.id).run();
    return json({ conversation: { ...conversation, title, updated_at: updatedAt } }, 200, headers, requestId);
  }
  if (!match[2] && request.method === "DELETE") {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM conversation_shares WHERE conversation_id = ?").bind(conversation.id),
      env.DB.prepare("UPDATE file_uploads SET conversation_id = NULL WHERE conversation_id = ? AND user_id = ?").bind(conversation.id, user.id),
      env.DB.prepare("DELETE FROM messages WHERE conversation_id = ?").bind(conversation.id),
      env.DB.prepare("DELETE FROM conversations WHERE id = ? AND user_id = ?").bind(conversation.id, user.id),
    ]);
    return json({ ok: true }, 200, headers, requestId);
  }
  throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
}

async function handleAdmin(request, env, url, headers, requestId) {
  if (!url.pathname.startsWith("/admin/")) return null;
  const admin = await requireAdmin(request, env.DB);

  if (url.pathname === "/admin/stats" && request.method === "GET") {
    const today = new Date().toISOString().slice(0, 10);
    const results = await env.DB.batch([
      env.DB.prepare("SELECT COUNT(*) AS total, SUM(status = 'pending') AS pending, SUM(status = 'approved') AS approved, SUM(status = 'blocked') AS blocked FROM users"),
      env.DB.prepare("SELECT COUNT(*) AS total FROM conversations"),
      env.DB.prepare("SELECT COUNT(*) AS total FROM messages"),
      env.DB.prepare("SELECT COALESCE(SUM(message_count), 0) AS total FROM usage_counters WHERE usage_date = ?").bind(today),
      env.DB.prepare("SELECT COUNT(DISTINCT subject_id) AS total FROM usage_counters WHERE usage_date = ? AND subject_type = 'user'").bind(today),
      env.DB.prepare(`
        SELECT COUNT(*) AS total,
          COALESCE(SUM(success = 0), 0) AS errors,
          COALESCE(SUM(retry_used = 1), 0) AS retries,
          COALESCE(SUM(fallback_used = 1), 0) AS fallbacks,
          COALESCE(ROUND(AVG(duration_ms)), 0) AS avg_latency_ms
        FROM system_events WHERE event_type = 'model_request' AND created_at >= ?
      `).bind(`${today}T00:00:00.000Z`),
    ]);
    const first = (index) => results[index]?.results?.[0] || {};
    return json({
      users: first(0),
      conversations: Number(first(1).total || 0),
      messages: Number(first(2).total || 0),
      requestsToday: Number(first(3).total || 0),
      activeUsersToday: Number(first(4).total || 0),
      modelRequestsToday: Number(first(5).total || 0),
      modelErrorsToday: Number(first(5).errors || 0),
      modelRetriesToday: Number(first(5).retries || 0),
      modelFallbacksToday: Number(first(5).fallbacks || 0),
      averageModelLatencyMs: Number(first(5).avg_latency_ms || 0),
    }, 200, headers, requestId);
  }

  if (url.pathname === "/admin/users" && request.method === "GET") {
    const requestedStatus = url.searchParams.get("status");
    const status = ["pending", "approved", "blocked"].includes(requestedStatus || "") ? requestedStatus : "";
    const query = String(url.searchParams.get("q") || "").trim().slice(0, 100);
    const limit = boundedInteger(url.searchParams.get("limit"), 50, 1, 100);
    const today = new Date().toISOString().slice(0, 10);
    const rows = await env.DB.prepare(`
      SELECT u.id, u.email, u.name, u.status, u.role, u.created_at, COALESCE(uc.message_count, 0) AS messages_today
      FROM users u LEFT JOIN usage_counters uc ON uc.subject_type = 'user' AND uc.subject_id = u.id AND uc.usage_date = ?
      WHERE (? = '' OR u.status = ?)
        AND (? = '' OR instr(lower(u.email), lower(?)) > 0 OR instr(lower(u.name), lower(?)) > 0)
      ORDER BY u.created_at DESC LIMIT ?
    `).bind(today, status || "", status || "", query, query, query, limit).all();
    return json({ users: rows.results || [] }, 200, headers, requestId);
  }

  const match = url.pathname.match(/^\/admin\/users\/([0-9a-f-]{36})$/i);
  if (!match) throw new HttpError(404, "NOT_FOUND", "Not found");
  const targetId = match[1];
  if (request.method === "PATCH") {
    const body = await readJson(request, 4_000);
    const status = String(body.status || "");
    if (!["approved", "pending", "blocked"].includes(status)) throw new HttpError(400, "INVALID_STATUS", "Invalid account status");
    if (targetId === admin.id && status !== "approved") throw new HttpError(400, "SELF_ACTION_FORBIDDEN", "You cannot deactivate your own account");
    const result = await env.DB.prepare("UPDATE users SET status = ? WHERE id = ?").bind(status, targetId).run();
    if (!result.meta?.changes) throw new HttpError(404, "USER_NOT_FOUND", "User not found");
    if (status !== "approved") await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(targetId).run();
    return json({ ok: true, id: targetId, status }, 200, headers, requestId);
  }
  if (request.method === "DELETE") {
    if (targetId === admin.id) throw new HttpError(400, "SELF_ACTION_FORBIDDEN", "You cannot delete your own account");
    const target = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(targetId).first();
    if (!target) throw new HttpError(404, "USER_NOT_FOUND", "User not found");
    if (env.FILES && typeof env.FILES.delete === "function") {
      const files = await env.DB.prepare("SELECT r2_key FROM file_uploads WHERE user_id = ? LIMIT 500").bind(targetId).all();
      await Promise.all((files.results || []).map((file) => env.FILES.delete(file.r2_key).catch(() => {})));
    }
    await env.DB.batch([
      env.DB.prepare("DELETE FROM conversation_shares WHERE user_id = ?").bind(targetId),
      env.DB.prepare("DELETE FROM file_uploads WHERE user_id = ?").bind(targetId),
      env.DB.prepare("DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE user_id = ?)").bind(targetId),
      env.DB.prepare("DELETE FROM conversations WHERE user_id = ?").bind(targetId),
      env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(targetId),
      env.DB.prepare("DELETE FROM usage_counters WHERE subject_type = 'user' AND subject_id = ?").bind(targetId),
      env.DB.prepare("DELETE FROM users WHERE id = ?").bind(targetId),
    ]);
    return json({ ok: true }, 200, headers, requestId);
  }
  throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
}

async function persistChatTurn(env, user, conversation, conversationId, message, reply, regeneratedTurn) {
  if (!user) return { userId: null, assistantId: null };

  const now = new Date();
  const userCreatedAt = now.toISOString();
  const assistantCreatedAt = new Date(now.getTime() + 1).toISOString();
  const userMessageId = regeneratedTurn?.userId || crypto.randomUUID();
  const assistantMessageId = regeneratedTurn?.assistantId || crypto.randomUUID();
  const statements = [];

  if (regeneratedTurn) {
    await env.DB.batch([
      env.DB.prepare("UPDATE messages SET content = ?, created_at = ? WHERE id = ? AND conversation_id = ? AND role = 'assistant'")
        .bind(reply, assistantCreatedAt, assistantMessageId, conversationId),
      env.DB.prepare("UPDATE conversations SET updated_at = ? WHERE id = ? AND user_id = ?")
        .bind(assistantCreatedAt, conversationId, user.id),
    ]);
    return { userId: userMessageId, assistantId: assistantMessageId };
  }

  if (!conversation) {
    statements.push(
      env.DB.prepare("INSERT INTO conversations(id, user_id, title, created_at, updated_at) VALUES(?, ?, ?, ?, ?)")
        .bind(conversationId, user.id, titleFromMessage(message), userCreatedAt, assistantCreatedAt),
    );
  }

  statements.push(
    env.DB.prepare("INSERT INTO messages(id, conversation_id, role, content, created_at) VALUES(?, ?, 'user', ?, ?)")
      .bind(userMessageId, conversationId, message, userCreatedAt),
    env.DB.prepare("INSERT INTO messages(id, conversation_id, role, content, created_at) VALUES(?, ?, 'assistant', ?, ?)")
      .bind(assistantMessageId, conversationId, reply, assistantCreatedAt),
    env.DB.prepare("UPDATE conversations SET updated_at = ? WHERE id = ? AND user_id = ?")
      .bind(assistantCreatedAt, conversationId, user.id),
  );

  await env.DB.batch(statements);
  return { userId: userMessageId, assistantId: assistantMessageId };
}

async function handleChatStream(request, env, headers, requestId, ipHash) {
  const body = await readJson(request, 64_000);
  const message = validateMessage(body.message);
  const mode = resolveChatMode(body.mode);
  const suppliedToken = Boolean(request.headers.get("authorization"));
  const user = await sessionUser(request, env.DB);
  if (suppliedToken && !user) throw new HttpError(401, "UNAUTHORIZED", "Your session is invalid or has expired");

  const burstKey = user ? `chat-user:${user.id}` : `chat-guest:${ipHash}`;
  const burst = await consumeWindow(env.DB, burstKey, user ? 12 : 6, 60_000);
  if (!burst.allowed) throw new HttpError(429, "RATE_LIMITED", "Too many messages. Wait a moment and try again", { remaining: 0 });

  const subjectType = user ? "user" : "guest";
  const subjectId = user ? user.id : ipHash;
  const limit = user ? (user.role === "admin" ? ADMIN_DAILY_LIMIT : USER_DAILY_LIMIT) : GUEST_DAILY_LIMIT;
  const quota = await reserveDailyUsage(env.DB, subjectType, subjectId, limit);
  if (!quota.allowed) throw new HttpError(429, "DAILY_LIMIT_REACHED", "Daily message limit reached", { remaining: 0, limit });
  const globalQuota = await reserveDailyUsage(env.DB, "system", "workers-ai-free", FREE_TIER_GLOBAL_DAILY_LIMIT);
  if (!globalQuota.allowed) {
    await refundDailyUsage(env.DB, subjectType, subjectId, quota.date);
    throw new HttpError(429, "FREE_TIER_DAILY_LIMIT", "The free AI allowance has been reached for today", {
      remaining: 0,
      resetAt: `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z`,
    });
  }

  let responseStarted = false;
  try {
    let conversation = null;
    let conversationId = null;
    const regenerate = body.regenerate === true;
    if (user) {
      const requestedConversationId = body.conversationId || body.conversation_id;
      if (regenerate && !requestedConversationId) {
        throw new HttpError(400, "REGENERATE_CONVERSATION_REQUIRED", "A saved conversation is required to regenerate a response");
      }
      conversationId = requestedConversationId ? String(requestedConversationId) : crypto.randomUUID();
      if (!/^[0-9a-f-]{36}$/i.test(conversationId)) throw new HttpError(400, "INVALID_CONVERSATION", "Invalid conversation ID");
      if (requestedConversationId) {
        conversation = await getOwnedConversation(env.DB, conversationId, user.id);
        if (!conversation) throw new HttpError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
      }
    }

    let history = [];
    let regeneratedTurn = null;
    if (user && conversation) {
      const stored = await storedChatHistory(env.DB, conversationId, message, regenerate);
      history = stored.history;
      regeneratedTurn = stored.regeneratedTurn;
    } else if (!user) {
      history = suppliedGuestHistory(body, message);
    }

    const systemPrompt = `${BASE_SYSTEM_PROMPT} ${mode.instruction}`;
    const modelStartedAt = Date.now();
    let modelRun;
    try {
      modelRun = await runModelWithFallback(env.AI, env, MODEL, {
        messages: [{ role: "system", content: systemPrompt }, ...history, { role: "user", content: modelUserMessage(message, mode) }],
        max_tokens: mode.maxTokens,
        temperature: mode.temperature,
        stream: true,
      });
    } catch (error) {
      await recordModelEvent(env.DB, {
        userId: user?.id,
        conversationId,
        mode: mode.id,
        model: String(env.AI_MODEL_PRIMARY || MODEL),
        durationMs: Date.now() - modelStartedAt,
        success: false,
        errorCode: "MODEL_START_FAILED",
      });
      throw error;
    }
    const modelStream = modelRun.result;
    const upstream = typeof modelStream?.body?.getReader === "function" ? modelStream.body : modelStream;
    if (!upstream || typeof upstream.getReader !== "function") throw new Error("Model did not return a readable stream");

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    let upstreamReader;
    let cancelled = false;
    const reset = `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z`;

    const output = new ReadableStream({
      async start(controller) {
        responseStarted = true;
        let reply = "";
        let parserBuffer = "";
        let upstreamDone = false;
        let finishReason = "";
        let usage = null;
        let doneSent = false;

        try {
          controller.enqueue(encodeSseEvent(encoder, "meta", { conversationId, remaining: quota.remaining, limit, mode: mode.id }));
          upstreamReader = upstream.getReader();

          while (!upstreamDone && !cancelled) {
            const { value, done } = await upstreamReader.read();
            if (done) break;
            const parsed = parseUpstreamSse(parserBuffer, decoder.decode(value, { stream: true }));
            parserBuffer = parsed.buffer;
            upstreamDone = parsed.done;
            if (parsed.finishReason) finishReason = parsed.finishReason;
            if (parsed.usage) usage = parsed.usage;
            for (const text of parsed.deltas) {
              reply += text;
              controller.enqueue(encodeSseEvent(encoder, "delta", { text }));
            }
          }

          if (!upstreamDone) {
            const parsed = parseUpstreamSse(parserBuffer, decoder.decode(), true);
            upstreamDone = parsed.done;
            if (parsed.finishReason) finishReason = parsed.finishReason;
            if (parsed.usage) usage = parsed.usage;
            for (const text of parsed.deltas) {
              reply += text;
              controller.enqueue(encodeSseEvent(encoder, "delta", { text }));
            }
          }
          if (cancelled) return;
          if (!upstreamDone && !finishReason) throw new HttpError(502, "STREAM_INCOMPLETE", "The model stream ended before completion");
          if (!reply.trim()) throw new Error("Empty model response");

          const cleanReply = reply.trim();
          const incomplete = likelyIncompleteReply(cleanReply, finishReason, usage, mode.maxTokens);
          const messages = await persistChatTurn(env, user, conversation, conversationId, message, cleanReply, regeneratedTurn);
          await recordModelEvent(env.DB, {
            userId: user?.id,
            conversationId,
            mode: mode.id,
            model: modelRun.model,
            durationMs: Date.now() - modelStartedAt,
            success: true,
            retried: modelRun.retried,
            fallbackUsed: modelRun.fallbackUsed,
          });
          controller.enqueue(encodeSseEvent(encoder, "done", {
            conversationId,
            messages: user ? messages : null,
            finishReason: finishReason || (incomplete ? "suspected_length" : "stop"),
            incomplete,
            outputTokens: outputTokenCount(usage),
          }));
          doneSent = true;
          controller.close();
        } catch (error) {
          if (cancelled) return;
          console.error(JSON.stringify({ requestId, message: String(error?.message || error), phase: "chat_stream" }));
          await recordModelEvent(env.DB, {
            userId: user?.id,
            conversationId,
            mode: mode.id,
            model: modelRun.model,
            durationMs: Date.now() - modelStartedAt,
            success: false,
            retried: modelRun.retried,
            fallbackUsed: modelRun.fallbackUsed,
            errorCode: error instanceof HttpError ? error.code : "STREAM_ERROR",
          });
          let refunded = false;
          if (!doneSent) {
            try {
              await refundChatReservations(env.DB, subjectType, subjectId, quota.date);
              refunded = true;
            } catch (refundError) {
              console.error(JSON.stringify({ requestId, message: String(refundError?.message || refundError), phase: "chat_stream_refund" }));
            }
          }
          try {
            const streamError = error instanceof HttpError && error.code === "STREAM_INCOMPLETE";
            controller.enqueue(encodeSseEvent(encoder, "error", {
              error: streamError ? "The response stopped before it finished. Try again" : "Something went wrong. Try again later",
              code: streamError ? "STREAM_INCOMPLETE" : "STREAM_ERROR",
              status: streamError ? 502 : 500,
              remaining: refunded ? Math.min(limit, quota.remaining + 1) : quota.remaining,
              limit,
            }));
            controller.close();
          } catch {
            // The client disconnected before the error event could be delivered.
          }
        } finally {
          try {
            upstreamReader?.releaseLock();
          } catch {
            // The reader may already be released after cancellation.
          }
        }
      },
      async cancel(reason) {
        cancelled = true;
        // A user cancellation keeps the reservation: model work may already
        // have been consumed, and disconnects must not become a quota bypass.
        try {
          await upstreamReader?.cancel(reason);
        } catch {
          // Upstream cancellation is best effort.
        }
      },
    });

    return new Response(output, {
      status: 200,
      headers: {
        ...headers,
        "cache-control": "no-cache, no-store, no-transform",
        "content-type": "text/event-stream; charset=utf-8",
        "x-accel-buffering": "no",
        ...(conversationId ? { "x-conversation-id": conversationId } : {}),
        "x-ratelimit-limit": String(limit),
        "x-ratelimit-remaining": String(quota.remaining),
        "x-ratelimit-reset": reset,
        "x-request-id": requestId,
      },
    });
  } catch (error) {
    if (!responseStarted) await refundChatReservations(env.DB, subjectType, subjectId, quota.date);
    throw error;
  }
}

async function handleChat(request, env, url, headers, requestId, ipHash) {
  if (url.pathname === "/chat/stream") {
    if (request.method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
    return handleChatStream(request, env, headers, requestId, ipHash);
  }
  if (url.pathname !== "/chat") return null;
  if (request.method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  const body = await readJson(request, 64_000);
  const message = validateMessage(body.message);
  const mode = resolveChatMode(body.mode);
  const suppliedToken = Boolean(request.headers.get("authorization"));
  const user = await sessionUser(request, env.DB);
  if (suppliedToken && !user) throw new HttpError(401, "UNAUTHORIZED", "Your session is invalid or has expired");

  const burstKey = user ? `chat-user:${user.id}` : `chat-guest:${ipHash}`;
  const burst = await consumeWindow(env.DB, burstKey, user ? 12 : 6, 60_000);
  if (!burst.allowed) throw new HttpError(429, "RATE_LIMITED", "Too many messages. Wait a moment and try again", { remaining: 0 });

  const subjectType = user ? "user" : "guest";
  const subjectId = user ? user.id : ipHash;
  const limit = user ? (user.role === "admin" ? ADMIN_DAILY_LIMIT : USER_DAILY_LIMIT) : GUEST_DAILY_LIMIT;
  const quota = await reserveDailyUsage(env.DB, subjectType, subjectId, limit);
  if (!quota.allowed) throw new HttpError(429, "DAILY_LIMIT_REACHED", "Daily message limit reached", { remaining: 0, limit });
  const globalQuota = await reserveDailyUsage(env.DB, "system", "workers-ai-free", FREE_TIER_GLOBAL_DAILY_LIMIT);
  if (!globalQuota.allowed) {
    await refundDailyUsage(env.DB, subjectType, subjectId, quota.date);
    throw new HttpError(429, "FREE_TIER_DAILY_LIMIT", "The free AI allowance has been reached for today", {
      remaining: 0,
      resetAt: `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z`,
    });
  }

  let conversation = null;
  let conversationId = null;
  try {
    const regenerate = body.regenerate === true;
    if (user) {
      const requestedConversationId = body.conversationId || body.conversation_id;
      if (regenerate && !requestedConversationId) {
        throw new HttpError(400, "REGENERATE_CONVERSATION_REQUIRED", "A saved conversation is required to regenerate a response");
      }
      conversationId = requestedConversationId ? String(requestedConversationId) : crypto.randomUUID();
      if (!/^[0-9a-f-]{36}$/i.test(conversationId)) throw new HttpError(400, "INVALID_CONVERSATION", "Invalid conversation ID");
      if (requestedConversationId) {
        conversation = await getOwnedConversation(env.DB, conversationId, user.id);
        if (!conversation) throw new HttpError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
      }
    }

    let history = [];
    let regeneratedTurn = null;
    if (user && conversation) {
      const stored = await storedChatHistory(env.DB, conversationId, message, regenerate);
      history = stored.history;
      regeneratedTurn = stored.regeneratedTurn;
    } else if (!user) {
      history = suppliedGuestHistory(body, message);
    }

    const systemPrompt = `${BASE_SYSTEM_PROMPT} ${mode.instruction}`;
    const modelStartedAt = Date.now();
    let modelRun;
    try {
      modelRun = await runModelWithFallback(env.AI, env, MODEL, {
        messages: [{ role: "system", content: systemPrompt }, ...history, { role: "user", content: modelUserMessage(message, mode) }],
        max_tokens: mode.maxTokens,
        temperature: mode.temperature,
      });
    } catch (error) {
      await recordModelEvent(env.DB, {
        userId: user?.id,
        conversationId,
        mode: mode.id,
        model: String(env.AI_MODEL_PRIMARY || MODEL),
        durationMs: Date.now() - modelStartedAt,
        success: false,
        errorCode: "MODEL_REQUEST_FAILED",
      });
      throw error;
    }
    const result = modelRun.result;
    const reply = streamedText(result).trim();
    if (!reply) throw new Error("Empty model response");
    const metadata = streamedMetadata(result);
    const incomplete = likelyIncompleteReply(reply, metadata.finishReason, metadata.usage, mode.maxTokens);

    let userMessageId = null;
    let assistantMessageId = null;
    if (user) {
      const saved = await persistChatTurn(env, user, conversation, conversationId, message, reply, regeneratedTurn);
      userMessageId = saved.userId;
      assistantMessageId = saved.assistantId;
    }
    await recordModelEvent(env.DB, {
      userId: user?.id,
      conversationId,
      mode: mode.id,
      model: modelRun.model,
      durationMs: Date.now() - modelStartedAt,
      success: true,
      retried: modelRun.retried,
      fallbackUsed: modelRun.fallbackUsed,
    });

    const reset = `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z`;
    return json({
      reply,
      conversationId,
      conversation_id: conversationId,
      messages: user ? { userId: userMessageId, assistantId: assistantMessageId } : null,
      remaining: quota.remaining,
      limit,
      mode: mode.id,
      finishReason: metadata.finishReason || (incomplete ? "suspected_length" : "stop"),
      incomplete,
      outputTokens: outputTokenCount(metadata.usage),
    }, 200, {
      ...headers,
      ...(conversationId ? { "x-conversation-id": conversationId } : {}),
      "x-ratelimit-limit": String(limit),
      "x-ratelimit-remaining": String(quota.remaining),
      "x-ratelimit-reset": reset,
    }, requestId);
  } catch (error) {
    await refundChatReservations(env.DB, subjectType, subjectId, quota.date);
    throw error;
  }
}

const worker = {
  async fetch(request, env, ctx) {
    const requestId = crypto.randomUUID();
    const url = new URL(request.url);
    const origin = request.headers.get("origin") || "";
    const configuredOrigins = String(env.ALLOWED_ORIGINS || "").split(",").map((item) => item.trim()).filter(Boolean);
    const originAllowed = !origin || ALLOWED_ORIGINS.has(origin) || configuredOrigins.includes(origin);
    const headers = securityHeaders(originAllowed ? origin : "");

    if (request.method === "OPTIONS") {
      if (!origin || !originAllowed) return new Response(null, { status: 403, headers: securityHeaders() });
      return new Response(null, { status: 204, headers });
    }
    if (!originAllowed) return errorResponse("Origin not allowed", "ORIGIN_NOT_ALLOWED", 403, securityHeaders(), requestId);
    if (url.pathname === "/health" && request.method === "GET") {
      return json({ ok: true, service: "our-ai-core", version: 4 }, 200, headers, requestId);
    }

    try {
      await initDb(env.DB);
      scheduleRateWindowCleanup(env.DB, ctx);
      const ip = request.headers.get("cf-connecting-ip") || "unknown";
      const ipHash = await hash(`${ip}:${env.RATE_LIMIT_SECRET || "our-ai-rate-v2"}`);

      if (url.pathname.startsWith("/shared/")) {
        const shareWindow = await consumeWindow(env.DB, `shared:${ipHash}`, 60, 60_000);
        if (!shareWindow.allowed) throw new HttpError(429, "RATE_LIMITED", "Too many requests. Wait a moment and try again");
        const sharedResponse = await handlePublicShare(request, env.DB, url, headers, requestId);
        if (sharedResponse) return sharedResponse;
      }
      const authResponse = await handleAuth(request, env, url, headers, requestId, ipHash);
      if (authResponse) return authResponse;
      const adminResponse = await handleAdmin(request, env, url, headers, requestId);
      if (adminResponse) return adminResponse;
      if (url.pathname === "/conversations" || url.pathname.startsWith("/conversations/")) {
        const conversationResponse = await handleConversations(request, env, url, headers, requestId);
        if (conversationResponse) return conversationResponse;
      }
      if (url.pathname === "/files" || url.pathname.startsWith("/files/")) {
        const fileUser = await requireUser(request, env.DB);
        const fileResponse = await handleFiles(request, env, url, headers, requestId, fileUser);
        if (fileResponse) return fileResponse;
      }
      const chatResponse = await handleChat(request, env, url, headers, requestId, ipHash);
      if (chatResponse) return chatResponse;
      return errorResponse("Not found", "NOT_FOUND", 404, headers, requestId);
    } catch (error) {
      if (error instanceof HttpError) {
        return errorResponse(error.message, error.code, error.status, headers, requestId, error.extra);
      }
      console.error(JSON.stringify({ requestId, message: String(error?.message || error) }));
      return errorResponse("Something went wrong. Try again later", "INTERNAL_ERROR", 500, headers, requestId);
    }
  },
  async scheduled(_controller, env, ctx) {
    const cleanup = (async () => {
      await initDb(env.DB);
      await cleanupExpiredData(env.DB);
    })().catch((error) => {
      console.error(JSON.stringify({ message: String(error?.message || error), phase: "scheduled_cleanup" }));
      throw error;
    });
    ctx.waitUntil(cleanup);
  },
};

export { cleanupExpiredData };
export default worker;
