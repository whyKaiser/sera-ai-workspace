const MODEL = "@cf/qwen/qwen3-30b-a3b-fp8";
const GUEST_DAILY_LIMIT = 5;
const USER_DAILY_LIMIT = 40;
const ADMIN_DAILY_LIMIT = 200;
const MAX_MESSAGE_CHARS = 6000;
const SESSION_DAYS = 30;

const ALLOWED_ORIGINS = new Set([
  "https://our-ai-app.songokualshareef.workers.dev",
  "https://nabd-ai-chat.kaiser-12k.chatgpt.site",
  "http://localhost:3000",
  "http://localhost:5173",
]);

let schemaPromise;

function securityHeaders(origin = "") {
  const headers = {
    "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-expose-headers": "x-conversation-id, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-request-id",
    "access-control-max-age": "86400",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "vary": "Origin",
  };
  if (origin) headers["access-control-allow-origin"] = origin;
  return headers;
}

function json(data, status, headers, requestId) {
  return Response.json(data, {
    status,
    headers: {
      ...headers,
      "content-type": "application/json; charset=utf-8",
      "x-request-id": requestId,
    },
  });
}

function errorResponse(message, code, status, headers, requestId, extra = {}) {
  return json({ error: message, code, ...extra }, status, headers, requestId);
}

async function readJson(request, maxBytes = 32_000) {
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    throw new HttpError(415, "CONTENT_TYPE_REQUIRED", "Content-Type must be application/json");
  }
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > maxBytes) throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
  const raw = await request.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) {
    throw new HttpError(413, "PAYLOAD_TOO_LARGE", "Request body is too large");
  }
  try {
    const value = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("object required");
    return value;
  } catch {
    throw new HttpError(400, "INVALID_JSON", "Invalid JSON body");
  }
}

class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

function bytesToHex(bytes) {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hash(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}

function randomToken(byteLength = 32) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function passwordHash(password, salt, iterations = 100_000) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: new TextEncoder().encode(salt), iterations, hash: "SHA-256" },
    key,
    256,
  );
  return bytesToHex(new Uint8Array(bits));
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) return false;
  let different = 0;
  for (let index = 0; index < left.length; index += 1) different |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return different === 0;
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
      db.prepare("CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_conversations_user_updated ON conversations(user_id, updated_at DESC)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON messages(conversation_id, created_at)"),
      db.prepare("CREATE INDEX IF NOT EXISTS idx_users_status_created ON users(status, created_at DESC)"),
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
  const windowStart = Math.floor(Date.now() / windowMs);
  const row = await db.prepare(`
    INSERT INTO rate_windows(rate_key, window_start, request_count) VALUES(?, ?, 1)
    ON CONFLICT(rate_key, window_start) DO UPDATE SET request_count = request_count + 1
    WHERE rate_windows.request_count < ?
    RETURNING request_count
  `).bind(key, windowStart, limit).first();
  return { allowed: Boolean(row), remaining: row ? Math.max(0, limit - Number(row.request_count)) : 0 };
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
      const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 50)));
      const rows = await env.DB.prepare(`
        SELECT c.id, c.title, c.created_at, c.updated_at,
          COUNT(m.id) AS message_count,
          COALESCE((SELECT content FROM messages lm WHERE lm.conversation_id = c.id ORDER BY lm.created_at DESC LIMIT 1), '') AS preview
        FROM conversations c LEFT JOIN messages m ON m.conversation_id = c.id
        WHERE c.user_id = ? GROUP BY c.id ORDER BY c.updated_at DESC LIMIT ?
      `).bind(user.id, limit).all();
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

  const match = url.pathname.match(/^\/conversations\/([0-9a-f-]{36})(?:\/(messages))?$/i);
  if (!match) return null;
  const user = await requireUser(request, env.DB);
  const conversation = await getOwnedConversation(env.DB, match[1], user.id);
  if (!conversation) throw new HttpError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");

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
    ]);
    const first = (index) => results[index]?.results?.[0] || {};
    return json({
      users: first(0),
      conversations: Number(first(1).total || 0),
      messages: Number(first(2).total || 0),
      requestsToday: Number(first(3).total || 0),
      activeUsersToday: Number(first(4).total || 0),
    }, 200, headers, requestId);
  }

  if (url.pathname === "/admin/users" && request.method === "GET") {
    const status = url.searchParams.get("status");
    const query = String(url.searchParams.get("q") || "").trim().slice(0, 100);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") || 50)));
    const today = new Date().toISOString().slice(0, 10);
    const rows = await env.DB.prepare(`
      SELECT u.id, u.email, u.name, u.status, u.role, u.created_at, COALESCE(uc.message_count, 0) AS messages_today
      FROM users u LEFT JOIN usage_counters uc ON uc.subject_type = 'user' AND uc.subject_id = u.id AND uc.usage_date = ?
      WHERE (? = '' OR u.status = ?) AND (? = '' OR u.email LIKE ? OR u.name LIKE ?)
      ORDER BY u.created_at DESC LIMIT ?
    `).bind(today, status || "", status || "", query, `%${query}%`, `%${query}%`, limit).all();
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
    await env.DB.batch([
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

async function handleChat(request, env, url, headers, requestId, ipHash) {
  if (url.pathname !== "/chat") return null;
  if (request.method !== "POST") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  const body = await readJson(request, 24_000);
  const message = validateMessage(body.message);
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

  let conversation = null;
  let conversationId = null;
  try {
    if (user) {
      const requestedConversationId = body.conversationId || body.conversation_id;
      conversationId = requestedConversationId ? String(requestedConversationId) : crypto.randomUUID();
      if (!/^[0-9a-f-]{36}$/i.test(conversationId)) throw new HttpError(400, "INVALID_CONVERSATION", "Invalid conversation ID");
      if (requestedConversationId) {
        conversation = await getOwnedConversation(env.DB, conversationId, user.id);
        if (!conversation) throw new HttpError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
      }
    }

    let history = [];
    if (user && conversation) {
      const rows = await env.DB.prepare(`
        SELECT role, content FROM (
          SELECT role, content, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at DESC LIMIT 16
        ) ORDER BY created_at ASC
      `).bind(conversationId).all();
      history = (rows.results || []).filter((item) => item.role === "user" || item.role === "assistant");
    } else if (!user && Array.isArray(body.history)) {
      history = body.history.slice(-8).map((item) => ({
        role: item?.role === "assistant" ? "assistant" : "user",
        content: String(item?.content || "").trim().slice(0, 2000),
      })).filter((item) => item.content);
    }

    const systemPrompt = "You are a polished, helpful bilingual Arabic and English assistant. Reply naturally in the user's language. Be accurate, concise, honest about uncertainty, and never invent current facts or sources.";
    const result = await env.AI.run(MODEL, {
      messages: [{ role: "system", content: systemPrompt }, ...history, { role: "user", content: message }],
      max_tokens: 650,
      temperature: 0.5,
    });
    const reply = String(result?.response || "").trim();
    if (!reply) throw new Error("Empty model response");

    let userMessageId = null;
    let assistantMessageId = null;
    if (user) {
      const now = new Date();
      const userCreatedAt = now.toISOString();
      const assistantCreatedAt = new Date(now.getTime() + 1).toISOString();
      userMessageId = crypto.randomUUID();
      assistantMessageId = crypto.randomUUID();
      const statements = [];
      if (!conversation) {
        const title = titleFromMessage(message);
        statements.push(env.DB.prepare("INSERT INTO conversations(id, user_id, title, created_at, updated_at) VALUES(?, ?, ?, ?, ?)")
          .bind(conversationId, user.id, title, userCreatedAt, assistantCreatedAt));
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
    }

    const reset = `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T00:00:00.000Z`;
    return json({
      reply,
      conversationId,
      conversation_id: conversationId,
      messages: user ? { userId: userMessageId, assistantId: assistantMessageId } : null,
      remaining: quota.remaining,
      limit,
    }, 200, {
      ...headers,
      ...(conversationId ? { "x-conversation-id": conversationId } : {}),
      "x-ratelimit-limit": String(limit),
      "x-ratelimit-remaining": String(quota.remaining),
      "x-ratelimit-reset": reset,
    }, requestId);
  } catch (error) {
    await refundDailyUsage(env.DB, subjectType, subjectId, quota.date);
    throw error;
  }
}

const worker = {
  async fetch(request, env) {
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
      return json({ ok: true, service: "our-ai-core", version: 2 }, 200, headers, requestId);
    }

    try {
      await initDb(env.DB);
      const ip = request.headers.get("cf-connecting-ip") || "unknown";
      const ipHash = await hash(`${ip}:${env.RATE_LIMIT_SECRET || "our-ai-rate-v2"}`);

      const authResponse = await handleAuth(request, env, url, headers, requestId, ipHash);
      if (authResponse) return authResponse;
      const adminResponse = await handleAdmin(request, env, url, headers, requestId);
      if (adminResponse) return adminResponse;
      if (url.pathname === "/conversations" || url.pathname.startsWith("/conversations/")) {
        const conversationResponse = await handleConversations(request, env, url, headers, requestId);
        if (conversationResponse) return conversationResponse;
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
};

export default worker;
