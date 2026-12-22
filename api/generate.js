// Vercel Serverless Function — Banrify Print AI Director + Cloudflare Fallback
// 1. وضع printBanner / enhanceOnly: يحوّل الوصف العربي (أو طلب التعديل) إلى توجيه فني احترافي
//    لتوليد بنرات طباعة إبداعية متكاملة مثل ChatGPT عبر GPT Image 2.6 / Gemini 2K / FLUX.2.
// 2. وضع التوليد المباشر عبر Cloudflare Workers AI مع تحويل احتياطي متعدد المراحل (4B → schnell).

const crypto = require('crypto');

const ALLOWED_MODELS = new Map([
  ['klein-4b', '@cf/black-forest-labs/flux-2-klein-4b'],
  ['@cf/black-forest-labs/flux-2-klein-4b', '@cf/black-forest-labs/flux-2-klein-4b'],
  ['schnell', '@cf/black-forest-labs/flux-1-schnell'],
  ['flux-1-schnell', '@cf/black-forest-labs/flux-1-schnell'],
  ['@cf/black-forest-labs/flux-1-schnell', '@cf/black-forest-labs/flux-1-schnell'],
  ['klein-9b', '@cf/black-forest-labs/flux-2-klein-9b'],
  ['@cf/black-forest-labs/flux-2-klein-9b', '@cf/black-forest-labs/flux-2-klein-9b'],
  ['dev', '@cf/black-forest-labs/flux-2-dev'],
  ['@cf/black-forest-labs/flux-2-dev', '@cf/black-forest-labs/flux-2-dev'],
]);

const DEFAULT_MODEL = (
  process.env.CF_IMAGE_MODEL || '@cf/black-forest-labs/flux-2-klein-4b'
).trim();
const FALLBACK_CHAIN = [
  '@cf/black-forest-labs/flux-2-klein-4b',
  '@cf/black-forest-labs/flux-1-schnell',
];

const CF_DEV_STEPS = Math.min(25, Math.max(6, Number.parseInt(process.env.CF_STEPS || '12', 10) || 12));
const CF_SCHNELL_STEPS = Math.min(8, Math.max(2, Number.parseInt(process.env.CF_SCHNELL_STEPS || '4', 10) || 4));
const CF_GUIDANCE = Number.parseFloat(process.env.CF_GUIDANCE || '');

const GEMINI_TEXT_MODELS = [
  process.env.GEMINI_TEXT_MODEL,
  'gemini-2.5-flash',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
].filter(Boolean);

const RATIO_DIMS = {
  '16:9': { width: 1280, height: 720, ratio: '16:9', label: 'بنر عريض للواجهات والإعلانات (16:9)' },
  '3:1':  { width: 1536, height: 512, ratio: '3:1',  label: 'يافطة محل عرضية طويلة 3×1 (3:1)' },
  '9:16': { width: 720,  height: 1280, ratio: '9:16', label: 'رول أب / ستاند طباعة طولي (9:16)' },
  '3:4':  { width: 896,  height: 1184, ratio: '3:4',  label: 'بوستر / فلاير طباعة A4/A3 (3:4)' },
  '1:1':  { width: 1024, height: 1024, ratio: '1:1',  label: 'تصميم مربع عالي الدقة (1:1)' },
};

function resolveModel(requested) {
  const key = String(requested || '').trim();
  if (key && ALLOWED_MODELS.has(key)) return ALLOWED_MODELS.get(key);
  if (ALLOWED_MODELS.has(DEFAULT_MODEL)) return ALLOWED_MODELS.get(DEFAULT_MODEL);
  return ALLOWED_MODELS.get('@cf/black-forest-labs/flux-2-klein-4b');
}

function isFlux2(modelId) {
  return /flux-2/i.test(modelId);
}

function isFlux2Dev(modelId) {
  return /flux-2-dev/i.test(modelId);
}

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

function parseReferences(body) {
  const rawList = [];
  if (Array.isArray(body.references)) rawList.push(...body.references);
  else if (body.reference) rawList.push(body.reference);
  const parsed = [];
  for (const item of rawList.slice(0, 4)) {
    const p = parseDataUrl(item);
    if (p) parsed.push(p);
  }
  return parsed;
}

function detectImageMime(base64) {
  if (base64.startsWith('iVBOR')) return 'image/png';
  if (base64.startsWith('UklGR')) return 'image/webp';
  return 'image/jpeg';
}

function randomSeed() {
  return crypto.randomInt(1, 2147483647);
}

function buildPrintBannerFallback(input) {
  const formatDesc = RATIO_DIMS[input.ratio]?.label || 'commercial print banner';
  if (input.isEdit) {
    return Array.from({ length: input.count }, (_, i) => [
      `Edit the attached commercial Arabic print banner design according to the client's exact instruction: ${input.prompt}.`,
      'Preserve the professional agency-grade layout, sharp print-ready clarity, and any parts not requested to change.',
      'Render any Arabic text, business names, prices, or phone numbers with 100% accurate, properly connected right-to-left Arabic commercial display typography.',
      i > 0 ? 'Explore a slightly bolder refined graphic variation while fulfilling the exact edit.' : '',
    ].filter(Boolean).join(' '));
  }

  const variations = [
    'Flagship modern Arab agency graphic design layout (Cairo/Dubai commercial print standard): bold 3D-lit Arabic commercial display typography integrated seamlessly into the composition, dynamic sculpted lighting, rich realistic visuals, sleek geometric ribbons/accents, clean print-safe margins, ultra-crisp print-ready detail.',
    'Fresh alternate agency creative direction: editorial asymmetrical commercial banner layout, dramatic high-contrast color palette, refined luxury graphic framing, prominent legible modern Arabic typography, tactile realistic textures, zero generic clipart.',
  ];

  return Array.from({ length: input.count }, (_, i) => [
    `Design a complete, ready-to-print commercial Arabic graphic banner (${formatDesc}, aspect ratio ${input.ratio}) for: ${input.prompt}.`,
    'Render all requested Arabic business names, slogans, offers, addresses, and phone numbers verbatim in bold, crystal-clear, properly connected right-to-left Arabic display typography directly integrated into the artwork.',
    variations[i % variations.length],
  ].join(' '));
}

async function enhancePrintPromptsWithGemini(apiKey, input, refs) {
  if (!apiKey) return null;

  const formatMeta = RATIO_DIMS[input.ratio] || RATIO_DIMS['16:9'];
  const historyNote = input.historySummary
    ? `Recent conversation context:\n${input.historySummary}\n`
    : '';

  const instruction = [
    'You are an elite Arab commercial graphic designer & creative director for a professional print shop (wide-format banners, shopfront signs, roll-up stands, A4/A3 posters).',
    'Your job is to craft ChatGPT-grade, creative, non-traditional, print-ready graphic design prompts for GPT Image 2.6 / Gemini Pro Image.',
    historyNote,
    input.isEdit
      ? `EDIT MODE: The user wants to modify the attached banner design image. User edit request: ${input.prompt}`
      : `NEW PRINT BANNER REQUEST: ${input.prompt}`,
    `Print format & aspect ratio: ${formatMeta.ratio} (${formatMeta.label})`,
    refs.length > 0
      ? `${refs.length} image(s) are attached (${input.isEdit ? 'first image is the existing banner to edit' : 'client logo/product reference'}). Instruct the image generator to integrate/preserve them cleanly with professional graphic cohesion.`
      : '',
    '',
    'DESIGN EXCELLENCE RULES:',
    '- NEVER produce a boring template or plain stock photo. Design a COMPLETE, eye-catching, agency-grade commercial graphic layout (like top ChatGPT/Behance Arab advertising banners): bold creative composition, integrated realistic product photography + sleek 3D/vector graphic elements, sculpted studio lighting, strong contrast, and print-safe margins.',
    '- ARABIC TYPOGRAPHY FIDELITY: Keep EVERY Arabic business name, slogan, service list, discount, address, and phone number requested by the user VERBATIM in Arabic inside double quotes (do NOT translate Arabic brand names or copy to English!). Explicitly specify bold, modern, cleanly connected right-to-left Arabic commercial display typography integrated naturally into the banner design.',
    '- Understand Egyptian & Gulf print-shop terminology accurately (يافطة = commercial shopfront sign, رول أب = vertical roll-up banner stand, كلادينج = aluminum cladding facade, مطبعة = print studio, بنر فليكس = wide-format backlit flex banner, كارت/فلاير = print flyer).',
    '- Write the art direction in vivid, concrete English (700–950 chars max per prompt), with the exact Arabic text to be printed kept verbatim in Arabic quotes.',
    `- Produce EXACTLY ${input.count} distinct prompt(s) in "prompts" and a short friendly 1-sentence Arabic confirmation in "reply".`,
    '- Return ONLY valid JSON: {"reply": "...", "prompts": ["..."]}',
  ].filter(Boolean).join('\n');

  const parts = [{ text: instruction }];
  for (const ref of refs) {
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
              temperature: input.isEdit ? 0.35 : 0.7,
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
      if (Array.isArray(parsed?.prompts) && parsed.prompts.length >= input.count) {
        const list = parsed.prompts.slice(0, input.count).map((p) => String(p || '').trim()).filter(Boolean);
        if (list.length === input.count) {
          return {
            prompts: list,
            reply: typeof parsed.reply === 'string' && parsed.reply.trim()
              ? parsed.reply.trim()
              : '',
          };
        }
      }
    } catch {
      // جرّب النموذج التالي بصمت
    }
  }
  return null;
}

function friendlyCloudflareError(status, msg, modelId) {
  const m = String(msg || '');
  if (status === 401 || status === 403 || /Authentication error|Invalid|Unauthorized|permission/i.test(m)) {
    return 'بيانات Cloudflare غير صحيحة أو الـ Token لا يملك صلاحية Workers AI.';
  }
  if (status === 429 || /quota|rate limit|neurons|capacity/i.test(m)) {
    return 'تم استهلاك الحد المجاني اليومي لـ Cloudflare Workers AI — استخدم المحرك غير المحدود (GPT Image / Gemini).';
  }
  if (status === 404 || /No route|not found|does not exist/i.test(m)) {
    return `تعذر الوصول لموديل Cloudflare (${modelId}).`;
  }
  if (/NSFW|8007/i.test(m)) {
    return 'رفض فلتر الأمان وصف الصورة. جرّب إعادة الصياغة.';
  }
  return `خطأ من Cloudflare (${status}): ${m.slice(0, 220) || 'تعذر توليد الصورة'}`;
}

function isQuotaOrModelError(errMsg) {
  return /الرصيد المجاني|الحد المجاني|ضغط مؤقت|تعذر الوصول لموديل|quota|rate limit|neurons|capacity|429|404/i.test(
    String(errMsg || '')
  );
}

async function generateOne(accountId, token, modelId, promptText, dims, refs) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${modelId}`;
  const seed = randomSeed();
  let res;

  if (isFlux2(modelId)) {
    const fd = new FormData();
    fd.append('prompt', promptText.slice(0, 2000));
    fd.append('width', String(dims.width));
    fd.append('height', String(dims.height));
    fd.append('seed', String(seed));

    if (isFlux2Dev(modelId)) {
      fd.append('steps', String(CF_DEV_STEPS));
      fd.append('guidance', String(Number.isFinite(CF_GUIDANCE) ? CF_GUIDANCE : 3.5));
    } else if (Number.isFinite(CF_GUIDANCE)) {
      fd.append('guidance', String(CF_GUIDANCE));
    }

    refs.slice(0, 4).forEach((ref, idx) => {
      const refBuf = Buffer.from(ref.data, 'base64');
      const ext = ref.mime === 'image/png' ? 'png' : ref.mime === 'image/webp' ? 'webp' : 'jpg';
      fd.append(`input_image_${idx}`, new Blob([refBuf], { type: ref.mime }), `reference-${idx}.${ext}`);
    });

    res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
      signal: AbortSignal.timeout(48000),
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
        steps: CF_SCHNELL_STEPS,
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
    throw new Error(friendlyCloudflareError(res.status, errMsg, modelId));
  }

  if (contentType.startsWith('image/')) {
    const ab = await res.arrayBuffer();
    const base64 = Buffer.from(ab).toString('base64');
    return `data:${contentType.split(';')[0]};base64,${base64}`;
  }

  const json = await res.json().catch(() => null);
  if (json && json.success === false) {
    const errMsg = json?.errors?.[0]?.message || 'Cloudflare returned success=false';
    throw new Error(friendlyCloudflareError(502, errMsg, modelId));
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
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const startedAt = Date.now();
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const prompt = String(body.prompt || '').trim().slice(0, 2000);
  if (!prompt) return res.status(400).json({ error: 'اكتب وصف التصميم أولاً.' });

  const ratio = RATIO_DIMS[body.ratio] ? body.ratio : '16:9';
  const dims = RATIO_DIMS[ratio];
  const count = Math.min(2, Math.max(1, Number.parseInt(body.count || '1', 10) || 1));
  const refs = parseReferences(body);
  const isEdit = Boolean(body.isEdit);
  const historySummary = String(body.historySummary || '').trim().slice(0, 1200);

  const input = { prompt, ratio, count, isEdit, historySummary };

  const enhancedResult = await enhancePrintPromptsWithGemini(
    (process.env.GEMINI_API_KEY || '').trim(),
    input,
    refs
  );

  const prompts = enhancedResult?.prompts || buildPrintBannerFallback(input);
  const reply = enhancedResult?.reply || '';

  if (body.enhanceOnly) {
    return res.status(200).json({
      prompts,
      reply,
      enhanced: Boolean(enhancedResult),
      ratio,
      dims,
      durationMs: Date.now() - startedAt,
    });
  }

  const accountId = (process.env.CF_ACCOUNT_ID || '').trim();
  const apiToken = (process.env.CF_API_TOKEN || '').trim();
  if (!accountId || !apiToken) {
    return res.status(503).json({
      error: 'خادم Cloudflare غير مهيأ — استخدم المحرك غير المحدود مباشرة.',
      quotaExhausted: true,
      prompts,
      reply,
      enhanced: Boolean(enhancedResult),
    });
  }

  let activeModel = resolveModel(body.model);
  let fallbackUsed = false;

  let results = await Promise.allSettled(
    prompts.map((p) => generateOne(accountId, apiToken, activeModel, p, dims, refs))
  );

  for (const candidate of FALLBACK_CHAIN) {
    const failedIndexes = results
      .map((result, index) => ({ result, index }))
      .filter(({ result }) => result.status === 'rejected')
      .filter(({ result }) => isQuotaOrModelError(result.reason?.message || ''))
      .map(({ index }) => index);

    if (!failedIndexes.length) break;
    if (candidate === activeModel) continue;

    activeModel = candidate;
    fallbackUsed = true;
    const retryResults = await Promise.allSettled(
      failedIndexes.map((index) => generateOne(accountId, apiToken, activeModel, prompts[index], dims, refs))
    );
    retryResults.forEach((retry, retryIndex) => {
      results[failedIndexes[retryIndex]] = retry;
    });
  }

  const images = results.filter((x) => x.status === 'fulfilled').map((x) => x.value);
  if (!images.length) {
    const msg = results.find((x) => x.status === 'rejected')?.reason?.message || 'تعذر توليد الصور';
    return res.status(isQuotaOrModelError(msg) ? 429 : 502).json({
      error: msg,
      quotaExhausted: isQuotaOrModelError(msg),
      prompts,
      reply,
      enhanced: Boolean(enhancedResult),
    });
  }

  return res.status(200).json({
    images,
    prompts,
    reply,
    ratio,
    provider: 'cloudflare',
    model: activeModel,
    fallbackUsed,
    enhanced: Boolean(enhancedResult),
    durationMs: Date.now() - startedAt,
  });
};
