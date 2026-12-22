// Vercel Serverless Function — يولّد 3 تصاميم مجاناً عبر Cloudflare Workers AI (FLUX.1 schnell)
// ويستخدم GEMINI_API_KEY (اختياري، باقة النصوص المجانية) لتحويل الوصف العربي والصورة المرجعية
// إلى أوصاف إنجليزية احترافية تعطي جودة أعلى بدون نصوص مشوّهة.
// المفاتيح تُقرأ من متغيرات البيئة في Vercel ولا تظهر للمتصفح أبداً.

const CF_MODEL = (process.env.CF_IMAGE_MODEL || '@cf/black-forest-labs/flux-1-schnell').trim();
const CF_STEPS = Math.min(8, Math.max(1, Number.parseInt(process.env.CF_STEPS || '4', 10) || 4));

const GEMINI_TEXT_MODELS = [
  process.env.GEMINI_TEXT_MODEL,
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
].filter(Boolean);

const RATIOS = {
  '1080 × 1080': '1:1',
  '1080 × 1350': '4:5',
  '1920 × 1080': '16:9',
  '1080 × 1920': '9:16',
};

const STYLES = {
  'احترافي ملوّن': 'professional commercial advertising visual, rich vibrant color palette, crisp studio lighting, clean balanced layout',
  'فاخر وهادئ': 'premium luxury aesthetic, calm muted palette with gold and deep navy accents, generous negative space, soft cinematic lighting',
  'جريء وحيوي': 'bold energetic poster aesthetic, high-contrast saturated colors, dynamic diagonal composition, strong visual impact',
  'بسيط وحديث': 'minimal modern design aesthetic, clean geometric shapes, refined limited color palette, generous breathing room',
};

const DIRECTIONS = [
  'Hero composition: the main printed product or service centered prominently as the focal point with clean uncluttered negative space near the top and bottom.',
  'Split editorial composition: realistic close-up scene of the service on one side and a smooth clean solid/gradient background area on the other side.',
  'Lifestyle commercial scene: authentic modern workshop or business environment with finished printed materials, soft depth of field, and clear space for branding.',
];

function parseDataUrl(s) {
  if (typeof s !== 'string' || s.length > 6_000_000) return null;
  const m = /^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i.exec(s);
  return m ? { mime: m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase(), data: m[2] } : null;
}

function detectImageMime(base64) {
  if (base64.startsWith('iVBOR')) return 'image/png';
  if (base64.startsWith('UklGR')) return 'image/webp';
  return 'image/jpeg';
}

function buildFallbackPrompt({ prompt, style, platform, ratio }, direction) {
  return [
    'High-resolution commercial advertising photograph for a marketing banner.',
    `Subject: ${prompt}`,
    `Visual style: ${STYLES[style] || STYLES['احترافي ملوّن']}.`,
    platform ? `Intended platform: ${platform}.` : '',
    `Composition framed nicely for aspect ratio ${ratio}.`,
    direction,
    'Sharp focus, studio-quality lighting, realistic textures, absolutely no text, no letters, no words, no watermarks, no distorted hands or faces.',
  ].filter(Boolean).join(' ').slice(0, 1900);
}

async function enhancePromptsWithGemini(apiKey, input, ref) {
  if (!apiKey) return null;

  const instruction = [
    'You are an art director writing image-generation prompts for FLUX.1 schnell.',
    'Convert the Arabic marketing banner brief (and attached reference image if provided) into 3 DISTINCT English prompts matching these 3 directions:',
    `1) ${DIRECTIONS[0]}`,
    `2) ${DIRECTIONS[1]}`,
    `3) ${DIRECTIONS[2]}`,
    `Arabic brief: ${input.prompt}`,
    `Visual style: ${STYLES[input.style] || STYLES['احترافي ملوّن']}`,
    input.platform ? `Platform: ${input.platform}` : '',
    `Aspect ratio framing: ${input.ratio}`,
    ref ? 'Study the attached reference image carefully and incorporate its colors, products, materials, and visual vibe into all 3 prompts.' : '',
    'STRICT RULES:',
    '- Output ONLY valid JSON: {"prompts": ["prompt1", "prompt2", "prompt3"]}',
    '- Each prompt must be purely in English, vivid, specific, photographic, under 450 characters.',
    '- Explicitly keep all scenes completely free of text, letters, logos, signs with words, or watermarks (so clean Arabic typography can be overlaid afterward).',
    '- Leave clean uncluttered negative space suitable for an Arabic headline.',
  ].filter(Boolean).join('\n');

  const parts = [{ text: instruction }];
  if (ref) {
    parts.push({ inline_data: { mime_type: ref.mime, data: ref.data } });
  }

  for (const model of GEMINI_TEXT_MODELS) {
    try {
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: {
              temperature: 0.7,
              responseMimeType: 'application/json',
            },
          }),
          signal: AbortSignal.timeout(12000),
        }
      );
      if (!r.ok) continue;
      const json = await r.json().catch(() => null);
      const rawText = (json?.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('')
        .trim();
      if (!rawText) continue;

      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/\s*```$/i, '');
      const parsed = JSON.parse(cleaned);
      if (Array.isArray(parsed?.prompts) && parsed.prompts.length >= 3) {
        const list = parsed.prompts.slice(0, 3).map((p) => String(p || '').trim()).filter(Boolean);
        if (list.length === 3) return list;
      }
    } catch {
      // جرّب النموذج التالي أو ارجع للوصف المباشر بصمت
    }
  }
  return null;
}

function friendlyCloudflareError(status, msg) {
  const m = String(msg || '');
  if (status === 401 || status === 403 || /Authentication error|Invalid|Unauthorized|permission/i.test(m)) {
    return 'بيانات Cloudflare غير صحيحة أو الـ Token لا يملك صلاحية Workers AI. تأكد من CF_ACCOUNT_ID و CF_API_TOKEN في إعدادات Vercel ثم اعمل Redeploy.';
  }
  if (status === 429 || /quota|rate limit|neurons|capacity/i.test(m)) {
    return 'تم استهلاك الحد المجاني اليومي لـ Cloudflare Workers AI أو يوجد ضغط مؤقت. جرّب مرة أخرى بعد قليل.';
  }
  if (status === 404 || /No route|not found|does not exist/i.test(m)) {
    return `تعذر الوصول لموديل Cloudflare (${CF_MODEL}). تأكد من CF_ACCOUNT_ID وصحة اسم الموديل.`;
  }
  if (/NSFW|8007/i.test(m)) {
    return 'رفض فلتر الأمان وصف الصورة. جرّب صياغة وصف أوضح وأكثر تفصيلاً ثم أعد المحاولة.';
  }
  return `خطأ من Cloudflare (${status}): ${m.slice(0, 220) || 'تعذر توليد الصورة'}`;
}

async function generateOne(accountId, token, promptText) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${CF_MODEL}`;
  const payload = {
    prompt: promptText.slice(0, 2000),
    steps: CF_STEPS,
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(45000),
  });

  const contentType = (res.headers.get('content-type') || '').toLowerCase();

  if (!res.ok) {
    let errMsg = '';
    if (contentType.includes('application/json')) {
      const errJson = await res.json().catch(() => null);
      errMsg = errJson?.errors?.[0]?.message || errJson?.error || JSON.stringify(errJson || '');
    } else {
      errMsg = await res.text().catch(() => '');
    }
    throw new Error(friendlyCloudflareError(res.status, errMsg));
  }

  if (contentType.startsWith('image/')) {
    const ab = await res.arrayBuffer();
    const base64 = Buffer.from(ab).toString('base64');
    return `data:${contentType.split(';')[0]};base64,${base64}`;
  }

  const json = await res.json().catch(() => null);
  if (json && json.success === false) {
    const errMsg = json?.errors?.[0]?.message || 'Cloudflare returned success=false';
    throw new Error(friendlyCloudflareError(502, errMsg));
  }

  const b64 = json?.result?.image;
  if (typeof b64 !== 'string' || !b64) {
    throw new Error('لم يُرجع Cloudflare بيانات الصورة المتوقعة.');
  }

  return `data:${detectImageMime(b64)};base64,${b64}`;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const accountId = (process.env.CF_ACCOUNT_ID || '').trim();
  const apiToken = (process.env.CF_API_TOKEN || '').trim();
  if (!accountId || !apiToken) {
    const missing = [
      !accountId ? 'CF_ACCOUNT_ID' : '',
      !apiToken ? 'CF_API_TOKEN' : '',
    ].filter(Boolean).join(' و ');
    return res.status(500).json({
      error: `متغير ${missing} غير مضاف في إعدادات Vercel. أضفه من Settings → Environment Variables ثم اعمل Redeploy.`,
    });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const prompt = String(body.prompt || '').trim().slice(0, 1500);
  if (!prompt) return res.status(400).json({ error: 'اكتب وصف التصميم أولاً.' });

  const size = RATIOS[body.size] ? body.size : '1080 × 1080';
  const ratio = RATIOS[size];
  const ref = parseDataUrl(body.reference);
  const input = {
    prompt,
    style: body.style,
    platform: String(body.platform || '').slice(0, 100),
    ratio,
  };

  const enhancedPrompts = await enhancePromptsWithGemini(
    (process.env.GEMINI_API_KEY || '').trim(),
    input,
    ref
  );

  const prompts = enhancedPrompts || DIRECTIONS.map((d) => buildFallbackPrompt(input, d));

  const results = await Promise.allSettled(
    prompts.map((p) => generateOne(accountId, apiToken, p))
  );

  const images = results.filter((x) => x.status === 'fulfilled').map((x) => x.value);
  if (!images.length) {
    const msg = results.find((x) => x.status === 'rejected')?.reason?.message || 'تعذر توليد الصور';
    return res.status(502).json({ error: msg });
  }

  return res.status(200).json({
    images,
    ratio: size,
    provider: 'cloudflare',
    model: CF_MODEL,
    enhanced: Boolean(enhancedPrompts),
  });
};
