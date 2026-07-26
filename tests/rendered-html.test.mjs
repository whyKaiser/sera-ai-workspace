import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

const developmentPreviewMeta =
  /<meta(?=[^>]*\bname=["']codex-preview["'])(?=[^>]*\bcontent=["']development["'])[^>]*>/i;
const root = new URL("../", import.meta.url);

async function render() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  return worker.fetch(
    new Request("https://sera.test/", {
      headers: { accept: "text/html" },
    }),
    {
      ASSETS: {
        fetch: async () => new Response("Not found", { status: 404 }),
      },
    },
    {
      waitUntil() {},
      passThroughOnException() {},
    },
  );
}

test("server-renders the bilingual SERA application shell", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /<html(?=[^>]*\blang="ar")(?=[^>]*\bdir="rtl")[^>]*>/i);
  assert.match(html, /<title>سيرا — مساحتك الأذكى للفكر والعمل<\/title>/i);
  assert.match(html, /aria-label="SERA AI"/i);
  assert.match(html, /SERA One/);
  assert.match(html, /وش نقدر ننجز اليوم؟/);
  assert.match(html, /فكّر، اكتب، وأنجز/);
  assert.match(html, /اسأل سيرا أي شيء/);
  assert.match(html, /وضع الزائر/);
  assert.match(html, /محادثة جديدة/);

  assert.doesNotMatch(html, developmentPreviewMeta);
  assert.doesNotMatch(html, /Your site is taking shape|Codex is working|react-loading-skeleton/i);
});

test("adds security headers to rendered responses", async () => {
  const response = await render();

  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(
    response.headers.get("referrer-policy"),
    "strict-origin-when-cross-origin",
  );
  assert.match(
    response.headers.get("permissions-policy") ?? "",
    /camera=\(\).*microphone=\(\)/,
  );

  const csp = response.headers.get("content-security-policy") ?? "";
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
});

test("ships the product experience instead of starter artifacts", async () => {
  const [page, apiClient, config, authModal, adminDashboard, modePicker, conversationExport, sharedConversation, layout, css, markdown, packageJson, manifest, serviceWorker, publicHeaders, workerSource, coreWorkerSource] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/sera-api.ts", root), "utf8"),
    readFile(new URL("app/sera-config.ts", root), "utf8"),
    readFile(new URL("app/auth-modal.tsx", root), "utf8"),
    readFile(new URL("app/admin-dashboard.tsx", root), "utf8"),
    readFile(new URL("app/mode-picker.tsx", root), "utf8"),
    readFile(new URL("app/conversation-export.ts", root), "utf8"),
    readFile(new URL("app/shared/shared-conversation.tsx", root), "utf8"),
    readFile(new URL("app/layout.tsx", root), "utf8"),
    readFile(new URL("app/globals.css", root), "utf8"),
    readFile(new URL("app/assistant-markdown.tsx", root), "utf8"),
    readFile(new URL("package.json", root), "utf8"),
    readFile(new URL("public/manifest.webmanifest", root), "utf8"),
    readFile(new URL("public/sw.js", root), "utf8"),
    readFile(new URL("public/_headers", root), "utf8"),
    readFile(new URL("worker/index.ts", root), "utf8"),
    readFile(new URL("ai-worker/src/index.js", root), "utf8"),
  ]);

  assert.match(config, /name:\s*"SERA"/);
  assert.match(page, /request\("\/auth\/login"/);
  assert.match(page, /request\("\/auth\/register"/);
  assert.match(page, /request\("\/chat"/);
  assert.match(page, /request\("\/conversations"/);
  assert.match(config, /API_BASE\s*=\s*"\/api"/);
  assert.match(page, /\/chat\/stream/);
  assert.match(apiClient, /credentials:\s*"same-origin"/);
  assert.match(page, /renameConversation/);
  assert.match(page, /deleteConversation/);
  assert.match(page, /new AbortController\(\)/);
  assert.match(page, /اكتب باحتراف/);
  assert.doesNotMatch(page, /api\.open-meteo\.com/);
  assert.match(page, /accept="\.txt,\.md,\.csv,\.json"/);
  assert.match(page, /removeItem\("sera_auth_token"\)/);
  assert.match(config, /type ChatMode = "fast" \| "think" \| "code"/);
  assert.match(page, /<AssistantMarkdown/);
  assert.match(page, /generationRef/);
  assert.match(config, /class StreamIncompleteError/);
  assert.match(page, /if \(!receivedDone\)/);
  assert.match(page, /continueResponse/);
  assert.match(page, /exportCurrentConversation/);
  assert.match(authModal, /role="dialog"/);
  assert.match(adminDashboard, /role="tablist"/);
  assert.match(modePicker, /menuitemradio/);
  assert.match(conversationExport, /text\/markdown/);
  assert.match(page, /shareCurrentConversation/);
  assert.match(sharedConversation, /محادثة مشتركة للقراءة فقط/);
  assert.match(coreWorkerSource, /handlePublicShare/);
  assert.match(coreWorkerSource, /runModelWithFallback/);
  assert.match(coreWorkerSource, /handleFiles/);
  assert.doesNotMatch(page, /(?:getItem|setItem)\("sera_auth_token"\)|Bearer\s+\$\{token\}/);

  assert.match(layout, /manifest:\s*"\/manifest\.webmanifest"/);
  assert.match(layout, /title:\s*`\$\{SITE_NAME_AR\}/);
  assert.match(layout, /@fontsource-variable\/alexandria/);
  assert.match(layout, /@fontsource-variable\/inter/);
  assert.doesNotMatch(layout, /codex-preview|Starter Project|_sites-preview/);
  assert.doesNotMatch(page, /SkeletonPreview|react-loading-skeleton|codex-preview/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton|site-creator-vinext-starter/);

  assert.match(css, /@media \(max-width:\s*860px\)/);
  assert.match(css, /@media \(max-width:\s*620px\)/);
  assert.match(css, /@media \(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /\.conversation-menu/);
  assert.match(css, /"Alexandria Variable"/);
  assert.match(css, /\[dir="rtl"\] \.welcome h1[\s\S]*letter-spacing:\s*normal/);
  assert.match(css, /\.markdown-body/);
  assert.match(css, /\.code-block/);
  assert.match(css, /\.incomplete-notice/);

  assert.match(markdown, /ReactMarkdown/);
  assert.match(markdown, /remarkGfm/);
  assert.match(markdown, /noopener noreferrer/);
  assert.doesNotMatch(markdown, /dangerouslySetInnerHTML|rehypeRaw/);
  assert.match(packageJson, /react-markdown/);
  assert.match(packageJson, /@fontsource-variable\/alexandria/);

  assert.match(workerSource, /__Host-sera_session/);
  assert.match(workerSource, /HttpOnly; Secure; SameSite=Lax/);
  assert.match(workerSource, /pathname\.startsWith\("\/api\/"\)/);
  assert.match(serviceWorker, /pathname\.startsWith\("\/assets\/"\)/);
  assert.match(serviceWorker, /OFFLINE_URL\s*=\s*"\/offline"/);
  assert.match(publicHeaders, /\/assets\/\*/);
  assert.match(publicHeaders, /max-age=31536000, immutable/);

  const appManifest = JSON.parse(manifest);
  assert.equal(appManifest.name, "سيرا — مساحة الذكاء الخاصة بك");
  assert.equal(appManifest.short_name, "سيرا");
  assert.match(appManifest.start_url, /^\//);
  assert.equal(appManifest.display, "standalone");
  assert.equal(appManifest.lang, "ar");
  assert.equal(appManifest.dir, "rtl");

  await assert.rejects(
    access(new URL("app/_sites-preview/SkeletonPreview.tsx", root)),
  );
  await assert.rejects(access(new URL("app/_sites-preview/preview.css", root)));
});
