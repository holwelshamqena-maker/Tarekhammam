// Vercel Serverless Function — يولّد 3 تصاميم بدقة عالية مجاناً عبر Cloudflare Workers AI
// النموذج الافتراضي: FLUX.2 [klein] 4B — التزام عالٍ جداً بالوصف، مقاسات حقيقية،
// ودعم مباشر لتعديل/مطابقة الصورة المرجعية (input_image_0).
// ويستخدم GEMINI_API_KEY (اختياري، باقة النصوص مجانية) لترجمة الطلب العربي حرفياً إلى إنجليزية دقيقة
// بدون اختراع عناصر عشوائية غير مطلوبة.

const CF_MODEL = (process.env.CF_IMAGE_MODEL || '@cf/black-forest-labs/flux-2-klein-4b').trim();
const CF_STEPS = Math.min(8, Math.max(1, Number.parseInt(process.env.CF_STEPS || '4', 10) || 4));
const IS_FLUX2 = /flux-2/i.test(CF_MODEL);

const GEMINI_TEXT_MODELS = [
  process.env.GEMINI_TEXT_MODEL,
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-2.5-flash',
].filter(Boolean);

const SIZE_DIMS = {
  '1080 × 1080': { width: 1024, height: 1024, ratio: '1:1' },
  '1080 × 1350': { width: 896, height: 1120, ratio: '4:5' },
  '1920 × 1080': { width: 1280, height: 720, ratio: '16:9' },
  '1080 × 1920': { width: 720, height: 1280, ratio: '9:16' },
};

const STYLES = {
  'احترافي ملوّن': 'professional crisp commercial photography, balanced vibrant natural colors, sharp focus',
  'فاخر وهادئ': 'refined luxury aesthetic, calm muted tones with subtle gold or deep navy accents, soft cinematic lighting',
  'جريء وحيوي': 'bold energetic composition, strong contrast and saturated colors, crisp commercial look',
  'بسيط وحديث': 'clean minimal modern style, uncluttered background, soft even lighting, simple shapes',
};

const VARIATIONS = [
  'Direct literal depiction matching the user request faithfully.',
  'Same exact requested subject and elements, framed from a slightly different clean camera angle.',
  'Same exact requested subject and elements, with refined alternate lighting and subtle depth.',
];

function parseDataUrl(s) {
  if (typeof s !== 'string' || s.length > 6_000_000) return null;
  const m = /^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i.exec(s);
  return m
    ? {
        mime: m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase(),
        data: m[2],
      }
    : null;
}

function detectImageMime(base64) {
  if (base64.startsWith('iVBOR')) return 'image/png';
  if (base64.startsWith('UklGR')) return 'image/webp';
  return 'image/jpeg';
}

function buildFallbackPrompt({ prompt, style }, variation) {
  const styleDesc = STYLES[style] || STYLES['احترافي ملوّن'];
  return [
    prompt,
    styleDesc + '.',
    variation,
    'Sharp high-resolution image, realistic details, no watermarks.',
  ].filter(Boolean).join(' ').slice(0, 1900);
}

async function enhancePromptsWithGemini(apiKey, input, ref) {
  if (!apiKey) return null;

  const instruction = [
    'You are a literal, faithful prompt translator and art director for FLUX.2 image generation.',
    'Your #1 rule is STRICT OBEDIENCE to the user request.',
    'Translate EVERY concrete detail from the user\'s Arabic request into clear, accurate English:',
    '- exact subjects, objects, products, people, counts, actions, colors, clothing, materials, setting, background, and composition.',
    '- DO NOT invent unrelated objects, workshops, printing shops, logos, people, or scenes that the user did NOT ask for.',
    '- DO NOT replace or reinterpret what the user asked for.',
    '',
    `User request (Arabic): ${input.prompt}`,
    `Requested style hint: ${STYLES[input.style] || STYLES['احترافي ملوّن']}`,
    input.platform ? `Intended platform: ${input.platform}` : '',
    `Frame aspect ratio: ${input.ratio}`,
    ref
      ? 'A reference image IS ATTACHED and will also be sent directly to FLUX.2 for image-to-image editing/generation. Write prompts that explicitly instruct keeping the exact key subject/product/colors/logo from the reference image while applying ONLY the changes requested by the user.'
      : '',
    '',
    'Produce 3 slightly varied English prompts that ALL depict the EXACT SAME requested subject faithfully:',
    `1) ${VARIATIONS[0]}`,
    `2) ${VARIATIONS[1]}`,
    `3) ${VARIATIONS[2]}`,
    '',
    'STRICT OUTPUT RULES:',
    '- Return ONLY valid JSON: {"prompts": ["prompt1", "prompt2", "prompt3"]}',
    '- Write each prompt purely in English, concrete and descriptive, under 500 characters.',
    '- Avoid gibberish text or watermarks. Only include written words inside the image if the user explicitly asked for specific words.',
    '- Never invent phone numbers, brand names, or extra random decorations.',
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
              temperature: 0.25,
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

async function generateOne(accountId, token, promptText, dims, ref) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${CF_MODEL}`;
  let res;

  if (IS_FLUX2) {
    const fd = new FormData();
    fd.append('prompt', promptText.slice(0, 2000));
    fd.append('width', String(dims.width));
    fd.append('height', String(dims.height));
    if (ref) {
      const refBuf = Buffer.from(ref.data, 'base64');
      const ext = ref.mime === 'image/png' ? 'png' : ref.mime === 'image/webp' ? 'webp' : 'jpg';
      fd.append('input_image_0', new Blob([refBuf], { type: ref.mime }), `reference.${ext}`);
    }
    res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
      signal: AbortSignal.timeout(45000),
    });
  } else {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt: promptText.slice(0, 2000),
        steps: CF_STEPS,
      }),
      signal: AbortSignal.timeout(45000),
    });
  }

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

  const size = SIZE_DIMS[body.size] ? body.size : '1080 × 1080';
  const dims = SIZE_DIMS[size];
  const ref = parseDataUrl(body.reference);
  const input = {
    prompt,
    style: body.style,
    platform: String(body.platform || '').slice(0, 100),
    ratio: dims.ratio,
  };

  const enhancedPrompts = await enhancePromptsWithGemini(
    (process.env.GEMINI_API_KEY || '').trim(),
    input,
    ref
  );

  const prompts = enhancedPrompts || VARIATIONS.map((v) => buildFallbackPrompt(input, v));

  const results = await Promise.allSettled(
    prompts.map((p) => generateOne(accountId, apiToken, p, dims, ref))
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
    usedReference: Boolean(ref && IS_FLUX2),
  });
};
