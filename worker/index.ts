/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";

const API_ORIGIN = "https://our-ai-core.songokualshareef.workers.dev";
const SESSION_COOKIE = "__Host-sera_session";
const DEFAULT_SESSION_SECONDS = 30 * 24 * 60 * 60;

const hopByHopHeaders = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

interface Env {
  ASSETS: Fetcher;
  CORE?: Fetcher;
  DB: D1Database;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

const securityHeaders = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "base-uri 'self'",
    "connect-src 'self' https://api.open-meteo.com",
    "font-src 'self' data:",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "img-src 'self' data: blob:",
    "media-src 'none'",
    "object-src 'none'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "worker-src 'self' blob:",
  ].join("; "),
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-Permitted-Cross-Domain-Policies": "none",
  "Permissions-Policy":
    "camera=(), microphone=(), geolocation=(self), payment=(), usb=()",
} as const;

function withSecurityHeaders(response: Response, request?: Request): Response {
  const secured = new Response(response.body, response);

  for (const [name, value] of Object.entries(securityHeaders)) {
    secured.headers.set(name, value);
  }

  if (request) {
    const pathname = new URL(request.url).pathname;
    if (pathname.startsWith("/assets/") || pathname.startsWith("/_next/static/")) {
      secured.headers.set("Cache-Control", "public, max-age=31536000, immutable");
    } else if (pathname.startsWith("/icons/") || pathname === "/favicon.svg") {
      secured.headers.set("Cache-Control", "public, max-age=604800, stale-while-revalidate=86400");
    }
  }

  return secured;
}

function readCookie(request: Request, name: string): string | null {
  const cookie = request.headers.get("cookie") || "";
  for (const part of cookie.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

function upstreamRequestHeaders(request: Request): Headers {
  const headers = new Headers();
  for (const [name, value] of request.headers) {
    const lowerName = name.toLowerCase();
    if (
      hopByHopHeaders.has(lowerName) ||
      lowerName === "host" ||
      lowerName === "cookie" ||
      lowerName === "authorization" ||
      lowerName === "content-length" ||
      lowerName === "origin" ||
      lowerName === "referer"
    ) {
      continue;
    }
    headers.append(name, value);
  }

  const token = readCookie(request, SESSION_COOKIE);
  if (token && /^[A-Za-z0-9_-]{32,200}$/.test(token)) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  return headers;
}

function downstreamResponseHeaders(response: Response): Headers {
  const headers = new Headers();
  for (const [name, value] of response.headers) {
    const lowerName = name.toLowerCase();
    if (hopByHopHeaders.has(lowerName) || lowerName === "content-length" || lowerName === "set-cookie") continue;
    headers.append(name, value);
  }
  headers.set("Cache-Control", "no-store");
  headers.set("CDN-Cache-Control", "no-store");
  return headers;
}

function sessionMaxAge(expiresAt: unknown): number {
  if (typeof expiresAt !== "string") return DEFAULT_SESSION_SECONDS;
  const expires = Date.parse(expiresAt);
  if (!Number.isFinite(expires)) return DEFAULT_SESSION_SECONDS;
  return Math.min(DEFAULT_SESSION_SECONDS, Math.max(0, Math.floor((expires - Date.now()) / 1000)));
}

function sessionCookie(token: string, maxAge: number): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

async function proxyApiRequest(request: Request, env: Env): Promise<Response> {
  const requestUrl = new URL(request.url);
  const browserOrigin = request.headers.get("origin");
  const fetchSite = request.headers.get("sec-fetch-site")?.toLowerCase();
  if ((browserOrigin && browserOrigin !== requestUrl.origin) || fetchSite === "cross-site") {
    return new Response(JSON.stringify({ error: "Cross-site API requests are not allowed", code: "CROSS_SITE_REQUEST" }), {
      status: 403,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "CDN-Cache-Control": "no-store",
      },
    });
  }

  const upstreamUrl = new URL(API_ORIGIN);
  const upstreamPath = requestUrl.pathname.slice("/api".length) || "/";
  upstreamUrl.pathname = upstreamPath;
  upstreamUrl.search = requestUrl.search;

  const method = request.method.toUpperCase();
  const isLogout = upstreamPath === "/auth/logout" && method === "POST";
  const forwardsBody = method !== "GET" && method !== "HEAD";
  const upstreamInit: RequestInit & { duplex?: "half" } = {
    method,
    headers: upstreamRequestHeaders(request),
    body: forwardsBody ? request.body : undefined,
    redirect: "manual",
    signal: request.signal,
  };
  if (forwardsBody) upstreamInit.duplex = "half";
  const upstreamRequest = new Request(upstreamUrl, upstreamInit);

  let upstreamResponse: Response;
  try {
    upstreamResponse = env.CORE
      ? await env.CORE.fetch(upstreamRequest)
      : await fetch(upstreamRequest);
  } catch {
    const headers = new Headers({
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "CDN-Cache-Control": "no-store",
    });
    if (isLogout) headers.append("Set-Cookie", clearSessionCookie());
    return new Response(JSON.stringify({ error: "The AI service is temporarily unavailable", code: "UPSTREAM_UNAVAILABLE" }), {
      status: 502,
      headers,
    });
  }

  const headers = downstreamResponseHeaders(upstreamResponse);
  const createsSession = upstreamPath === "/auth/login" || upstreamPath === "/auth/change-password";

  if (createsSession && upstreamResponse.ok) {
    let payload: Record<string, unknown>;
    try {
      payload = await upstreamResponse.json() as Record<string, unknown>;
    } catch {
      headers.delete("Content-Encoding");
      headers.set("Content-Type", "application/json; charset=utf-8");
      return new Response(JSON.stringify({ error: "Invalid authentication response", code: "INVALID_UPSTREAM_RESPONSE" }), {
        status: 502,
        headers,
      });
    }

    const token = typeof payload.token === "string" ? payload.token : "";
    delete payload.token;
    if (!/^[A-Za-z0-9_-]{32,200}$/.test(token)) {
      headers.delete("Content-Encoding");
      headers.set("Content-Type", "application/json; charset=utf-8");
      return new Response(JSON.stringify({ error: "Invalid authentication response", code: "INVALID_UPSTREAM_RESPONSE" }), {
        status: 502,
        headers,
      });
    }

    headers.delete("Content-Encoding");
    headers.set("Content-Type", "application/json; charset=utf-8");
    headers.append("Set-Cookie", sessionCookie(token, sessionMaxAge(payload.expiresAt)));
    return new Response(JSON.stringify(payload), {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers,
    });
  }

  if (isLogout) headers.append("Set-Cookie", clearSessionCookie());
  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers,
  });
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      const response = await proxyApiRequest(request, env);
      return withSecurityHeaders(response, request);
    }

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      const response = await handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);

      return withSecurityHeaders(response, request);
    }

    const response = await handler.fetch(request, env, ctx);
    return withSecurityHeaders(response, request);
  },
};

export default worker;
