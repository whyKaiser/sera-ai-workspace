<div align="center">

# سيرا — SERA

**مساحة ذكاء اصطناعي عربية/إنجليزية للتفكير والكتابة والبرمجة — مبنية بالكامل على Cloudflare**

[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20AI-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![PWA](https://img.shields.io/badge/PWA-iOS%20%7C%20Android-5A0FC8?logo=pwa&logoColor=white)](https://web.dev/explore/progressive-web-apps)
[![CI](https://github.com/whyKaiser/sera-ai-workspace/actions/workflows/ci.yml/badge.svg)](https://github.com/whyKaiser/sera-ai-workspace/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

[تجربة سيرا](https://our-ai-app.songokualshareef.workers.dev/) · [نسخة Sites](https://nabd-ai-chat.kaiser-12k.chatgpt.site) · [حالة API](https://our-ai-core.songokualshareef.workers.dev/health)

</div>

---

## الفكرة

سيرا مساعد ذكاء اصطناعي ثنائي اللغة يعمل كتطبيق ويب مستقل. يجمع المحادثات المتدفقة، الحسابات المعتمدة، إدارة المستخدمين، حفظ السجل، مشاركة المحادثات، وأنماط عمل متخصصة داخل تجربة عربية سريعة ومتجاوبة.

المشروع لا يعتمد على حساب ChatGPT أو OpenAI API. الاستدلال يتم عبر Cloudflare Workers AI باستخدام نموذج `@cf/qwen/qwen3-30b-a3b-fp8`.

## المزايا

- واجهة عربية/إنجليزية مع دعم كامل لـ RTL وLTR.
- وضع زائر وحدود استخدام يومية.
- تسجيل حسابات مع انتظار موافقة المدير.
- جلسات آمنة عبر Cookie من نوع `HttpOnly` و`SameSite=Lax`.
- حفظ المحادثات، البحث داخلها، إعادة التسمية والحذف.
- بث الردود لحظيًا عبر SSE مع الإيقاف وإعادة المحاولة.
- أنماط `fast` و`think` و`code`.
- مشاركة محادثة برابط مؤقت قابل للإلغاء.
- تصدير المحادثة بصيغة Markdown.
- رفع ملفات TXT وMarkdown وCSV وJSON كسياق محلي.
- لوحة إدارة للمستخدمين والاستخدام وأداء النموذج.
- ثيم داكن وفاتح وتجربة جوال متجاوبة.
- تطبيق PWA قابل للتثبيت على iPhone وAndroid.
- شاشة Offline، تحديثات تلقائية، وإشعار عند اكتمال الرد بالخلفية.
- تنظيف يومي تلقائي للجلسات والروابط والسجلات المنتهية.

## البنية

```text
SERA
├── app/                واجهة React / vinext ومكونات المنتج
├── worker/             بوابة API من نفس النطاق وإدارة Cookie
├── ai-worker/          المصادقة والمحادثات وWorkers AI وD1
├── public/             Manifest وService Worker وأيقونات PWA
├── migrations/         ترقيات قاعدة Cloudflare D1
├── db/                 تعريف مخطط البيانات
└── tests/              اختبارات الواجهة والعقود والأمان والبث
```

## التقنية

React 19، TypeScript، vinext، Vite، Cloudflare Workers، Workers AI، D1، SSE، PWA وCSS مخصص.

## التشغيل محليًا

المتطلبات: Node.js `22.13` أو أحدث.

```bash
git clone https://github.com/whyKaiser/sera-ai-workspace.git
cd sera-ai-workspace
npm ci
npm run dev
```

ثم افتح `http://localhost:3000`.

## الفحص

```bash
npm run typecheck
npm run lint
npm test
npm run test:live
```

`npm run test:live` فحص غير هدّام للعقد المنشور. لا يستدعي النموذج، ولا يستهلك رصيد الزائر، ولا ينشئ حسابات أو محادثات.

## النشر على Cloudflare

إعدادات التطبيق موجودة في `wrangler.app.jsonc`، وإعدادات API في `ai-worker/wrangler.jsonc`.

```bash
# ترقية D1 عند الحاجة
npx wrangler d1 migrations apply our-ai-db --remote --config ai-worker/wrangler.jsonc

# نشر API
npx wrangler deploy --config ai-worker/wrangler.jsonc

# بناء ونشر التطبيق
npm run build
npx wrangler deploy --config wrangler.app.jsonc
```

يجب تسجيل الدخول إلى Wrangler محليًا أو توفير رمز Cloudflare عبر بيئة آمنة. لا يحتوي المستودع على رموز نشر أو كلمات مرور.

## الخطة المجانية

- التخزين الاختياري في R2 معطّل افتراضيًا.
- تفعيل R2 يتطلب `FILES` و`ENABLE_R2_UPLOADS=true`.
- حد عالمي محافظ: 20 طلب AI يوميًا بتوقيت UTC.
- عند انتهاء الرصيد يتوقف الاستدلال حتى اليوم التالي بدل إنشاء تكلفة.
- تنظيف مجدول يوميًا للبيانات التشغيلية القديمة.
- استعادة D1 تعتمد على Time Travel ضمن مدة الاحتفاظ المتاحة للخطة.

## الأمان

- كلمات المرور مشتقة عبر PBKDF2 ولا تُحفظ كنص.
- الجلسات محفوظة في D1 كـ hashes قابلة للإلغاء.
- Cookie الجلسة لا يصل إليه JavaScript.
- حماية CORS وCSP وHSTS وحدود معدل الاستخدام.
- الروابط المشتركة تستخدم رموزًا عشوائية مخزنة كـ hashes وتنتهي تلقائيًا.
- الأسرار وملفات البيئة مستبعدة من Git.

للإبلاغ عن مشكلة أمنية، استخدم [GitHub Security Advisories](https://github.com/whyKaiser/sera-ai-workspace/security/advisories/new) بدل فتح Issue عام.

## الرخصة

MIT
