# SERA AI

SERA is an independent bilingual AI workspace deployed on Cloudflare. It uses
Cloudflare Workers AI for inference, Workers for the application and API, and
D1 for accounts, sessions, conversations, messages, quotas, and administration.

## Live services

- App: <https://our-ai-app.songokualshareef.workers.dev>
- API health: <https://our-ai-core.songokualshareef.workers.dev/health>

The product does not require the owner's laptop to stay online and does not use
ChatGPT accounts or the OpenAI API.

## Product capabilities

- Arabic and English interface with RTL/LTR support
- Guest access plus approved member accounts
- Administrator approval, blocking, deletion, and usage overview
- Saved conversation history with rename, delete, and safe regeneration
- True token-by-token SSE responses with stop support
- Secure password rotation and revocable server-side sessions
- Host-only `HttpOnly` session cookies behind a same-origin API gateway
- Daily usage quotas and burst protection
- Live weather lookup
- Small text, Markdown, CSV, and JSON file context
- Installable PWA with an offline fallback
- Responsive dark and light themes

## Local development

Requires Node.js 22.13 or newer.

```bash
npm install
npm run dev
```

## Quality checks

```bash
npm test
npm run typecheck
npm run lint
npm run test:live
```

`npm run test:live` is non-destructive. It validates the public API contract
without invoking the model, consuming the guest allowance, or creating records.

## Deployment layout

- `app/`, `public/`, and `worker/`: web interface and PWA worker
- `worker/`: same-origin security gateway and installable web application
- `ai-worker/`: independent streaming AI, authentication, conversations, and admin API
- `tests/`: rendered application and live API contract checks
- `wrangler.app.jsonc`: application Worker configuration
- `ai-worker/wrangler.jsonc`: API Worker and D1/AI bindings

Cloudflare API tokens are intentionally excluded from the repository. Never
commit deployment tokens or account credentials.
