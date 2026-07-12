const headers = {
  "content-type": "application/json; charset=utf-8",
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers });
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "our-ai-core" }, { headers });
    }
    if (url.pathname !== "/chat" || request.method !== "POST") {
      return Response.json({ error: "Not found" }, { status: 404, headers });
    }
    try {
      const body = await request.json();
      const message = String(body.message || "").trim().slice(0, 2000);
      if (!message) return Response.json({ error: "Message is required" }, { status: 400, headers });
      const result = await env.AI.run("@cf/qwen/qwen3-30b-a3b-fp8", {
        messages: [
          { role: "system", content: "You are a helpful bilingual Arabic and English assistant. Reply in the user's language. Be concise, honest, and do not invent facts." },
          { role: "user", content: message },
        ],
        max_tokens: 350,
        temperature: 0.5,
      });
      return Response.json({ reply: result.response || "" }, { headers });
    } catch (error) {
      return Response.json({ error: "AI request failed", detail: String(error?.message || error) }, { status: 500, headers });
    }
  },
};
