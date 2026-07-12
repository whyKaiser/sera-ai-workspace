const ALLOWED_ORIGINS = new Set([
  "https://nabd-ai-chat.kaiser-12k.chatgpt.site",
  "http://localhost:3000",
  "http://localhost:5173",
]);
const DAILY_GUEST_LIMIT = 5;

function corsHeaders(origin) {
  return {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "vary": "Origin",
    "x-content-type-options": "nosniff",
  };
}

async function hash(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return Response.json({ ok: true, service: "our-ai-core" });

    const origin = request.headers.get("origin") || "";
    if (!ALLOWED_ORIGINS.has(origin)) {
      return Response.json({ error: "Origin not allowed" }, { status: 403 });
    }
    const headers = corsHeaders(origin);
    if (request.method === "OPTIONS") return new Response(null, { headers });
    if (url.pathname !== "/chat" || request.method !== "POST") {
      return Response.json({ error: "Not found" }, { status: 404, headers });
    }

    try {
      const body = await request.json();
      const message = String(body.message || "").trim().slice(0, 2000);
      if (!message) return Response.json({ error: "Message is required" }, { status: 400, headers });

      await env.DB.prepare("CREATE TABLE IF NOT EXISTS daily_usage (visitor_hash TEXT NOT NULL, usage_date TEXT NOT NULL, message_count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (visitor_hash, usage_date))").run();
      const ip = request.headers.get("cf-connecting-ip") || "unknown";
      const visitorHash = await hash(ip);
      const usageDate = new Date().toISOString().slice(0, 10);
      const current = await env.DB.prepare("SELECT message_count FROM daily_usage WHERE visitor_hash = ? AND usage_date = ?").bind(visitorHash, usageDate).first();
      const used = Number(current?.message_count || 0);
      if (used >= DAILY_GUEST_LIMIT) {
        return Response.json({ error: "Daily guest limit reached", remaining: 0 }, { status: 429, headers });
      }

      const result = await env.AI.run("@cf/qwen/qwen3-30b-a3b-fp8", {
        messages: [
          { role: "system", content: "You are a helpful bilingual Arabic and English assistant. Reply in the user's language. Be concise, honest, and do not invent facts." },
          { role: "user", content: message },
        ],
        max_tokens: 350,
        temperature: 0.5,
      });
      await env.DB.prepare("INSERT INTO daily_usage (visitor_hash, usage_date, message_count) VALUES (?, ?, 1) ON CONFLICT(visitor_hash, usage_date) DO UPDATE SET message_count = message_count + 1").bind(visitorHash, usageDate).run();
      return Response.json({ reply: result.response || "", remaining: DAILY_GUEST_LIMIT - used - 1 }, { headers });
    } catch (error) {
      return Response.json({ error: "AI request failed", detail: String(error?.message || error) }, { status: 500, headers });
    }
  },
};
