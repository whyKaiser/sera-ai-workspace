import { hash, randomToken } from "./auth-crypto.js";
import { HttpError, boundedInteger, json, readJson } from "./http.js";

const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,200}$/;

export async function handlePublicShare(request, db, url, headers, requestId) {
  const match = url.pathname.match(/^\/shared\/([A-Za-z0-9_-]{32,200})$/);
  if (!match) return null;
  if (request.method !== "GET") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");

  const tokenHash = await hash(match[1]);
  const share = await db.prepare(`
    SELECT s.id, s.conversation_id, s.expires_at, c.title
    FROM conversation_shares s
    JOIN conversations c ON c.id = s.conversation_id
    WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ?
  `).bind(tokenHash, new Date().toISOString()).first();
  if (!share) throw new HttpError(404, "SHARE_NOT_FOUND", "This shared conversation is unavailable or expired");

  const rows = await db.prepare(
    "SELECT id, role, content, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at ASC LIMIT 300",
  ).bind(share.conversation_id).all();
  return json({
    conversation: { title: share.title },
    messages: rows.results || [],
    expiresAt: share.expires_at,
  }, 200, {
    ...headers,
    "cache-control": "private, no-store",
  }, requestId);
}

export async function handleConversationShare(request, db, url, headers, requestId, user, conversation) {
  if (!url.pathname.endsWith("/share")) return null;

  if (request.method === "POST") {
    const body = await readJson(request, 4_000);
    const days = boundedInteger(body.expiresDays, 7, 1, 30);
    const token = randomToken(32);
    if (!SHARE_TOKEN_PATTERN.test(token)) throw new Error("Could not generate a share token");
    const tokenHash = await hash(token);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + days * 86_400_000).toISOString();

    await db.batch([
      db.prepare(
        "UPDATE conversation_shares SET revoked_at = ? WHERE conversation_id = ? AND user_id = ? AND revoked_at IS NULL",
      ).bind(now.toISOString(), conversation.id, user.id),
      db.prepare(`
        INSERT INTO conversation_shares(id, conversation_id, user_id, token_hash, expires_at, created_at, revoked_at)
        VALUES(?, ?, ?, ?, ?, ?, NULL)
      `).bind(crypto.randomUUID(), conversation.id, user.id, tokenHash, expiresAt, now.toISOString()),
    ]);

    return json({
      share: { token, path: `/shared/${token}`, expiresAt },
    }, 201, headers, requestId);
  }

  if (request.method === "DELETE") {
    const result = await db.prepare(
      "UPDATE conversation_shares SET revoked_at = ? WHERE conversation_id = ? AND user_id = ? AND revoked_at IS NULL",
    ).bind(new Date().toISOString(), conversation.id, user.id).run();
    return json({ ok: true, revoked: Number(result.meta?.changes || 0) }, 200, headers, requestId);
  }

  throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
}
