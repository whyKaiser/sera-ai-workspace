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
- Full-text search across conversation titles and saved messages
- One-click Markdown export for the active conversation
- Expiring, revocable read-only conversation sharing
- True token-by-token SSE responses with stop support
- Automatic model retry and configurable model fallback
- Secure password rotation and revocable server-side sessions
- Host-only `HttpOnly` session cookies behind a same-origin API gateway
- Daily usage quotas and burst protection
- Professional writing starter for messages and content
- Small text, Markdown, CSV, and JSON file context
- Optional R2-backed storage for signed-in file attachments
- Model latency, retry, fallback, and error metrics in the admin dashboard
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
- `app/sera-config.ts`, `app/sera-api.ts`, and focused UI components: shared client contracts and reusable interface modules
- `worker/`: same-origin security gateway and installable web application
- `ai-worker/`: independent streaming AI, authentication, conversations, and admin API with separated HTTP, cryptography, and stream protocol modules
- `db/schema.ts` and `migrations/`: additive D1 schema for shares, files, and model events
- `tests/`: rendered application and live API contract checks
- `wrangler.app.jsonc`: application Worker configuration
- `ai-worker/wrangler.jsonc`: API Worker and D1/AI bindings

Cloudflare API tokens are intentionally excluded from the repository. Never
commit deployment tokens or account credentials.

Before deploying phase three, review and apply `migrations/0002_phase_three.sql`.
The default free-only configuration keeps R2 uploads disabled and analyzes small
text files in the browser. R2 requires both a `FILES` binding and
`ENABLE_R2_UPLOADS=true`, so it cannot begin storing billable data accidentally.
`AI_MODEL_PRIMARY` and `AI_MODEL_FALLBACK` are optional.

The API also enforces a conservative global limit of 20 AI requests per UTC day.
This is designed for the Workers Free plan: once reached, SERA pauses AI replies
until the next reset instead of attempting paid overage.

The API runs one free scheduled cleanup each day. It removes expired sessions
and shares, old rate-limit windows, usage counters older than 35 days, and
system events older than 30 days. D1 Time Travel supplies automatic recovery
for the retention period included with the Cloudflare Free plan, so SERA does
not create a paid R2 backup bucket or any billable backup service.
