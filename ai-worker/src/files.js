import { HttpError, json } from "./http.js";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "application/json",
  "application/pdf",
  "text/csv",
  "text/markdown",
  "text/plain",
]);
const EXTENSION_TYPES = new Map([
  [".csv", "text/csv"],
  [".json", "application/json"],
  [".md", "text/markdown"],
  [".pdf", "application/pdf"],
  [".txt", "text/plain"],
]);

function safeFilename(value) {
  return String(value || "file")
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f/\\]/g, "_")
    .trim()
    .slice(0, 160) || "file";
}

function fileLike(value) {
  return value && typeof value === "object"
    && typeof value.arrayBuffer === "function"
    && typeof value.name === "string";
}

export async function handleFiles(request, env, url, headers, requestId, user) {
  if (url.pathname === "/files" && request.method === "GET") {
    const conversationId = String(url.searchParams.get("conversationId") || "");
    const rows = await env.DB.prepare(`
      SELECT id, conversation_id, filename, content_type, size_bytes, created_at
      FROM file_uploads
      WHERE user_id = ? AND (? = '' OR conversation_id = ?)
      ORDER BY created_at DESC LIMIT 100
    `).bind(user.id, conversationId, conversationId).all();
    return json({ files: rows.results || [] }, 200, headers, requestId);
  }

  if (url.pathname === "/files" && request.method === "POST") {
    if (String(env.ENABLE_R2_UPLOADS || "").toLowerCase() !== "true"
      || !env.FILES || typeof env.FILES.put !== "function") {
      throw new HttpError(503, "FILE_STORAGE_UNAVAILABLE", "File storage is not configured");
    }
    const contentLength = Number(request.headers.get("content-length") || 0);
    if (contentLength > MAX_FILE_BYTES + 100_000) {
      throw new HttpError(413, "FILE_TOO_LARGE", "File must be 5 MB or smaller");
    }
    const form = await request.formData();
    const file = form.get("file");
    if (!fileLike(file)) throw new HttpError(400, "FILE_REQUIRED", "Choose a file to upload");
    if (file.size < 1 || file.size > MAX_FILE_BYTES) {
      throw new HttpError(413, "FILE_TOO_LARGE", "File must be between 1 byte and 5 MB");
    }
    const extension = file.name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] || "";
    const contentType = String(file.type || EXTENSION_TYPES.get(extension) || "application/octet-stream").toLowerCase();
    if (!ALLOWED_TYPES.has(contentType)) {
      throw new HttpError(415, "FILE_TYPE_UNSUPPORTED", "Supported files are TXT, Markdown, CSV, JSON and PDF");
    }

    const conversationId = String(form.get("conversationId") || "");
    if (conversationId) {
      if (!/^[0-9a-f-]{36}$/i.test(conversationId)) {
        throw new HttpError(400, "INVALID_CONVERSATION", "Invalid conversation ID");
      }
      const owned = await env.DB.prepare("SELECT id FROM conversations WHERE id = ? AND user_id = ?")
        .bind(conversationId, user.id).first();
      if (!owned) throw new HttpError(404, "CONVERSATION_NOT_FOUND", "Conversation not found");
    }

    const id = crypto.randomUUID();
    const filename = safeFilename(file.name);
    const key = `users/${user.id}/${id}`;
    const createdAt = new Date().toISOString();
    await env.FILES.put(key, file.stream(), {
      httpMetadata: { contentType },
      customMetadata: { filename },
    });
    try {
      await env.DB.prepare(`
        INSERT INTO file_uploads(id, user_id, conversation_id, r2_key, filename, content_type, size_bytes, created_at)
        VALUES(?, ?, ?, ?, ?, ?, ?, ?)
      `).bind(id, user.id, conversationId || null, key, filename, contentType, file.size, createdAt).run();
    } catch (error) {
      await env.FILES.delete(key).catch(() => {});
      throw error;
    }

    return json({
      file: { id, conversation_id: conversationId || null, filename, content_type: contentType, size_bytes: file.size, created_at: createdAt },
    }, 201, headers, requestId);
  }

  const match = url.pathname.match(/^\/files\/([0-9a-f-]{36})$/i);
  if (!match) return null;
  if (request.method !== "DELETE") throw new HttpError(405, "METHOD_NOT_ALLOWED", "Method not allowed");
  const stored = await env.DB.prepare("SELECT id, r2_key FROM file_uploads WHERE id = ? AND user_id = ?")
    .bind(match[1], user.id).first();
  if (!stored) throw new HttpError(404, "FILE_NOT_FOUND", "File not found");
  if (env.FILES && typeof env.FILES.delete === "function") await env.FILES.delete(stored.r2_key);
  await env.DB.prepare("DELETE FROM file_uploads WHERE id = ? AND user_id = ?").bind(stored.id, user.id).run();
  return json({ ok: true }, 200, headers, requestId);
}
