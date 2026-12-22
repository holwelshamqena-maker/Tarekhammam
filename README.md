# Banrify Studio — FLUX.2 (Cloudflare Workers AI + Vercel)

استوديو مجاني لتوليد **تصميمات وبنرات عربية حصرية** عبر **Cloudflare Workers AI** مع دعم كامل لموديلات **FLUX.2** الجديدة:

| الموديل | المعرّف على Cloudflare | المميزات | الاستخدام المجاني التقريبي |
| --- | --- | --- | --- |
| **FLUX.2 [klein] 9B** *(الافتراضي)* | `@cf/black-forest-labs/flux-2-klein-9b` | جودة عالية وتفاصيل حادة + دعم صور مرجعية متعددة | ~7 صور / يوم مجاناً |
| **FLUX.2 [klein] 4B** *(احتياطي تلقائي)* | `@cf/black-forest-labs/flux-2-klein-4b` | الأسرع وأعلى رصيد يومي للتجارب | ~95 صورة / يوم مجاناً |
| **FLUX.2 [dev] 32B** | `@cf/black-forest-labs/flux-2-dev` | أعلى واقعية + دعم نصوص متعددة اللغات و`steps` | ~3–5 صور / يوم مجاناً |

> يعتمد Cloudflare Workers AI على رصيد مجاني يومي **10,000 Neurons/يوم** (يتجدد يومياً الساعة 00:00 UTC بدون بطاقة بنكية).

## أبرز المميزات الجديدة

- **فهم اللغة العربية والعامية المصرية** عبر موجّه فني ذكي (`Gemini`) إن وُجد `GEMINI_API_KEY`.
- **تصميمات حصرية مبتكرة** أو **مطابقة حرفية للوصف** مع قيم `seed` فريدة لكل تصميم.
- **إخراج عربي احترافي بدقة كاملة (JPG / PNG)**:
  - 4 خطوط عربية: `Cairo`، `Tajawal`، `Changa`، `Amiri`.
  - 4 قوالب إخراج حصرية: تدرج سفلي فاخر، بطاقة جانبية RTL، بوستر تركيز وسطي، شريط علوي أنيق (أو صورة فقط).
  - زر / شارة تواصل (CTA) متزامنة مع **لون الهوية (HEX)** المرسل أيضاً إلى FLUX.2.
- **دعم حتى 4 صور مرجعية** (`input_image_0..3`) مع ضبط تلقائي للمقاس لأقل من `512×512` حسب متطلبات Cloudflare FLUX.2.
- **تحويل احتياطي تلقائي** إلى `FLUX.2 [klein] 4B` عند انتهاء رصيد الموديل الأعلى أو وجود ضغط مؤقت.

## بنية المشروع

```text
api/generate.js   # توليد الصور عبر FLUX.2 + تحسين الأوصاف العربية عبر Gemini
api/health.js     # فحص جاهزية المفاتيح وإرجاع قائمة موديلات FLUX.2
vercel.json       # إعدادات Vercel Serverless (maxDuration: 60s)
package.json
index.html        # واجهة Banrify Studio العربية RTL + محرك الإخراج والمعاينة
```

## متغيرات البيئة في Vercel

من `Settings → Environment Variables`:

| Key | الوصف | مطلوب؟ |
| --- | --- | --- |
| `CF_ACCOUNT_ID` | Account ID من Cloudflare Workers AI | نعم |
| `CF_API_TOKEN` | API Token بصلاحية Workers AI | نعم |
| `GEMINI_API_KEY` | لتحسين وترجمة الوصف العربي وقراءة الصور المرجعية | اختياري (موصى به) |
| `CF_IMAGE_MODEL` | تغيير الموديل الافتراضي (`@cf/black-forest-labs/flux-2-klein-9b`) | اختياري |
| `CF_STEPS` | عدد الخطوات لموديل `flux-2-dev` فقط (الافتراضي `12`) | اختياري |

> لا تضع أي مفاتيح أو Tokens داخل GitHub أو داخل `index.html`.

## فحص الجاهزية

افتح:

```text
https://tarekhammam.vercel.app/api/health
```

ويجب أن يُرجع:

```json
{"ok":true,"ready":true,"provider":"cloudflare","model":"@cf/black-forest-labs/flux-2-klein-9b",...}
```
