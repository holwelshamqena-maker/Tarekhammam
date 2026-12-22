# Banrify AI — مجاني بدون فيزا (Cloudflare Workers AI + Vercel)

هذا المشروع يولّد **3 تصاميم بنرات حقيقية مجاناً** باستخدام **Cloudflare Workers AI** بموديل `FLUX.1 [schnell]` (رصيد مجاني يتجدد يومياً: `10,000 Neurons/يوم` بدون بطاقة بنكية).

كما يستخدم مفتاح `GEMINI_API_KEY` (إن كان مضافاً — باقة النصوص مجانية) لتحويل الوصف العربي والصورة المرجعية إلى أوصاف إنجليزية احترافية تعطي نتائج أدق.

## بنية المشروع

```text
api/generate.js
api/health.js
vercel.json
package.json
index.html
```

## خطوات التشغيل (مرة واحدة فقط — مجاناً بدون فيزا)

### 1) اجلب مفتاحين من Cloudflare
1. اعمل حساب مجاني على: https://dash.cloudflare.com/sign-up (بدون فيزا).
2. من القائمة الجانبية ادخل على **AI → Workers AI**.
3. اضغط **Use REST API**:
   - انسخ **`Account ID`** (ده قيمة `CF_ACCOUNT_ID`).
   - اضغط **Create a Workers AI API Token** وانسخ الـ Token (ده قيمة `CF_API_TOKEN`).

### 2) أضف المفتاحين في Vercel
في لوحة تحكم Vercel افتح المشروع ثم:

`Settings → Environment Variables`

أضف المتغيرين التاليين:

| Key | Value |
| --- | --- |
| `CF_ACCOUNT_ID` | الـ Account ID من Cloudflare |
| `CF_API_TOKEN` | الـ API Token من Cloudflare |

*(اختياري)* لو مفتاح `GEMINI_API_KEY` مضاف بالفعل، سيُستخدم تلقائياً لتحسين الوصف العربي وقراءة الصورة المرجعية.

*(اختياري)* لتغيير عدد الخطوات أو الموديل:
- `CF_STEPS`: من `1` إلى `8` (الافتراضي `4` — أسرع ويوفّر الرصيد اليومي).
- `CF_IMAGE_MODEL`: الافتراضي `@cf/black-forest-labs/flux-1-schnell`.

بعد الحفظ اذهب إلى **Deployments** واضغط **Redeploy** على آخر نشر.

### 3) تأكد إن كل حاجة جاهزة
افتح:

```text
https://اسم-مشروعك.vercel.app/api/health
```

لازم يظهر لك:

```json
{"ok":true,"ready":true,"provider":"cloudflare",...}
```

> لا تضع أي مفاتيح أو Tokens داخل GitHub أو داخل `index.html`.
