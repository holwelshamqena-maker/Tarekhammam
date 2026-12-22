// Vercel Serverless Function — محرك Banrify Studio Pro لتوليد التصميمات العربية
// يدعم موديلات Cloudflare Workers AI مع تحويل احتياطي متعدد المراحل:
//   - @cf/black-forest-labs/flux-2-klein-4b (الافتراضي: سريع وأوفر ~95 صورة/يوم مجاناً)
//   - @cf/black-forest-labs/flux-1-schnell  (الأوفر ~170+ صورة/يوم مجاناً)
//   - @cf/black-forest-labs/flux-2-klein-9b (جودة وتفاصيل عالية + صور مرجعية)
//   - @cf/black-forest-labs/flux-2-dev      (الأقوى 32B، يدعم steps وتعدد اللغات)
// مع وضع enhanceOnly لتحسين الأوصاف العربية عبر Gemini حتى عند التوليد غير المحدود عبر Puter AI.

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

const SIZE_DIMS = {
  '1080 × 1080': { width: 1024, height: 1024, ratio: '1:1' },
  '1080 × 1350': { width: 896, height: 1120, ratio: '4:5' },
  '1920 × 1080': { width: 1280, height: 720, ratio: '16:9' },
  '1080 × 1920': { width: 720, height: 1280, ratio: '9:16' },
  '1200 × 628': { width: 1280, height: 672, ratio: '16:9' },
  '2480 × 3508': { width: 896, height: 1280, ratio: '3:4' },
};

const STYLES = {
  'هوية عربية عصرية': 'contemporary Arab luxury advertising campaign aesthetic (Cairo/Dubai/Riyadh agency standard), refined modern geometric architectural textures subtly woven into the backdrop, warm sculptural studio lighting, tactile luxury finishes, calm executive elegance',
  'احترافي ملوّن': 'high-end commercial studio photography, crisp editorial lighting, rich balanced colors, tactile realistic materials, sharp depth of field',
  'فاخر وهادئ': 'bespoke luxury editorial campaign aesthetic, refined calm palette with subtle brushed gold or deep charcoal accents, dramatic softbox lighting, generous breathing room',
  'جريء وحيوي': 'bold contemporary advertising campaign, punchy geometric energy, crisp directional lighting, high-contrast clean composition, modern agency art direction',
  'بسيط وحديث': 'ultra-clean minimalist modern brand design, architectural negative space, soft diffused daylight, refined matte surfaces, quiet elegance',
  'سينمائي درامي': 'cinematic commercial key visual, moody rim lighting, atmospheric depth, rich filmic contrast, ultra-sharp focal subject',
  'ثلاثي الأبعاد عصري': 'ultra-clean 3D commercial product visualization, studio softbox reflections, sculptural matte and glossy materials, octane render polish, crisp shadows',
};

const EXCLUSIVE_DIRECTIONS = [
  'Concept A (Hero Campaign): Flagship centerpiece commercial key visual crafted to top Cairo/Dubai agency standards, sculpted studio lighting, authentic premium materials, crisp hierarchy, and a clean unobstructed studio backdrop.',
  'Concept B (Editorial Asymmetry): Refined asymmetrical editorial angle with layered foreground/background depth, subtle modern geometric architectural accents matching the brand color, and crisp visual sophistication.',
  'Concept C (Luxury Craft & Atmosphere): Close-to-medium atmospheric visual spotlighting real craftsmanship, tactile textures, rich moody-warm lighting gradients, and exclusive campaign polish free of stock-photo clichés.',
  'Concept D (Architectural Minimal Impact): High-impact modern agency showcase with bold sculpted shadows, clean architectural planes, and dramatic hero subject separation.',
];

const LITERAL_DIRECTIONS = [
  'Direct faithful depiction matching every single concrete detail requested by the user.',
  'Same exact requested subject and elements, framed from a slightly different clean camera angle.',
  'Same exact requested subject and elements, with refined alternate lighting and subtle depth.',
  'Same exact requested subject and elements, photographed with crisp editorial studio framing.',
];

// IMPORTANT: Never mention "Arabic", "text", "headline", "typography", "overlay", or "words"
// inside image prompts when overlaying text separately — otherwise diffusion models hallucinate fake letters.
const NEGATIVE_SPACE_HINTS = {
  bottom: 'Frame the main subject slightly above center inside one seamless continuous studio photograph, with calm natural depth extending smoothly down to the bottom edge.',
  top: 'Frame the main subject slightly below center inside one seamless continuous studio photograph, with calm natural depth extending smoothly up to the top edge.',
  side: 'Position the main subject on the left half inside one seamless continuous studio photograph, with calm, smooth, softly lit empty space extending naturally across the right half.',
  center: 'Compose one seamless continuous photograph with balanced architectural details near the outer edges and a calm, softly shaded center.',
  frame: 'Compose one seamless continuous studio photograph with the main subject cleanly visible in the upper-left area and soft uncluttered tonal depth in the lower-right area.',
  none: 'Compose one seamless continuous full-frame photograph with rich natural depth throughout.',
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

function sanitizeHexColor(raw) {
  const s = String(raw || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toUpperCase() : '';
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
  if (Array.isArray(body.references)) {
    rawList.push(...body.references);
  } else if (body.reference) {
    rawList.push(body.reference);
  }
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

function buildFallbackPrompt(input, direction) {
  const styleDesc = STYLES[input.style] || STYLES['هوية عربية عصرية'];
  const colorHint = input.brandColor
    ? `Use ${input.brandColor} as a refined brand accent color harmoniously integrated into the scene lighting and props.`
    : '';
  const spaceHint = input.reserveSpace ? (NEGATIVE_SPACE_HINTS[input.layout] || '') : '';
  const textHint = input.embedText && input.headline
    ? `Include the exact Arabic text "${input.headline}" rendered cleanly and prominently in modern bold Arabic typography.`
    : 'Pure photography only, blank uncluttered backdrop surface.';

  return [
    input.prompt,
    styleDesc + '.',
    colorHint,
    direction,
    spaceHint,
    textHint,
    'Ultra-sharp high-resolution commercial studio photograph.',
  ].filter(Boolean).join(' ').slice(0, 1900);
}

async function enhancePromptsWithGemini(apiKey, input, refs) {
  if (!apiKey) return null;

  const isExclusive = input.mode !== 'literal';
  const directions = isExclusive ? EXCLUSIVE_DIRECTIONS : LITERAL_DIRECTIONS;
  const count = input.count;
  const chosenDirections = Array.from({ length: count }, (_, i) => directions[i % directions.length]);

  const instruction = [
    'You are an award-winning Arab creative director (Cairo / Dubai / Riyadh agency level) engineering prompts for commercial AI image generation.',
    isExclusive
      ? 'GOAL: Turn the user\'s Arabic request into bespoke, exclusive, culturally resonant, agency-grade commercial visual prompts (zero generic stock-photo clichés, zero tacky clipart).'
      : 'GOAL: STRICT LITERAL OBEDIENCE to every detail in the user\'s Arabic request without inventing unrequested objects or scenes.',
    '',
    `User request (may be Arabic, Egyptian dialect, or English): ${input.prompt}`,
    `Art style: ${STYLES[input.style] || STYLES['هوية عربية عصرية']}`,
    input.platform ? `Target platform: ${input.platform}` : '',
    `Frame aspect ratio: ${input.ratio}`,
    input.brandColor
      ? `Brand accent color (HEX): ${input.brandColor} — weave this exact hex code naturally into lighting, background accents, or props.`
      : '',
    input.reserveSpace && NEGATIVE_SPACE_HINTS[input.layout]
      ? `Framing & empty backdrop requirement: ${NEGATIVE_SPACE_HINTS[input.layout]}`
      : '',
    input.embedText && input.headline
      ? `IN-IMAGE ARABIC TEXT REQUESTED: The user explicitly wants the exact Arabic text "${input.headline}" rendered inside the artwork${input.subline ? ` and smaller line "${input.subline}"` : ''}. Keep the Arabic words inside quotes verbatim (do NOT translate those quoted words to English), while writing the rest of the visual description in vivid English.`
      : 'PURE VISUAL ONLY (NO WRITTEN ELEMENTS): Every output prompt MUST describe pure photography/artwork with blank empty surfaces ONLY. NEVER include the words "text", "headline", "subline", "title", "typography", "font", "letters", "words", "Arabic", "calligraphy", "logo", "overlay", "banner text", "caption", or "watermark" inside ANY prompt string — because image models literally hallucinate gibberish letters whenever those words appear! Even blank walls, storefronts, t-shirts, and bottles must be described as completely plain and blank.',
    refs.length > 0
      ? `${refs.length} reference image(s) are attached. Explicitly instruct the generator to preserve the exact key subject/product/identity from the first reference image${refs.length > 1 ? ' and harmonize relevant style/elements from the additional attached image(s)' : ''} while fulfilling the user request.`
      : '',
    '',
    `Produce EXACTLY ${count} prompt(s) following these creative directions:`,
    ...chosenDirections.map((d, idx) => `${idx + 1}) ${d}`),
    '',
    'CRITICAL RULES:',
    '- Return ONLY valid JSON: {"prompts": ["..."]}',
    `- The "prompts" array must contain exactly ${count} non-empty string(s).`,
    '- Understand Arabic dialects (including Egyptian Arabic) accurately — never misinterpret idioms or trade terms (e.g., مطبعة = print studio, تيشيرتات = plain cotton t-shirts, واجهات = modern architectural aluminum cladding storefronts, كلادينج = sleek brushed metal cladding facade, استيكر = glossy vinyl rolls/samples, بنر = wide-format print materials, يفط = sleek blank illuminated lightboxes, دعاية وإعلان = commercial production studio).',
    '- Make the visual direction genuinely elevated, modern, and tailored for Middle Eastern commercial brands (editorial camera optics like 50mm or 85mm lens, shallow depth of field, rich sculptural lighting, tactile realistic surfaces).',
    '- Describe concrete visual details, lighting, lens, materials, and color harmony (under 620 chars each).',
    '- Describe ONLY what is visually present — never write negative commands like "no text", "no words", or "no blur".',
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
              temperature: isExclusive ? 0.65 : 0.25,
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
      if (Array.isArray(parsed?.prompts) && parsed.prompts.length >= count) {
        const list = parsed.prompts
          .slice(0, count)
          .map((p) => {
            let text = String(p || '').trim();
            if (!input.embedText) {
              text = text
                .replace(/\b(?:reserved |clean |empty |blank )?(?:for|suited for|suitable for)\s+(?:an?\s+|right-to-left\s+|rtl\s+|centered\s+)?(?:arabic\s+)?(?:headline|subline|text|typography|title|caption|overlay|calligraphy|words?|letters?)\b[^.,;]*/gi, '')
                .replace(/\b(?:no|without|free of)\s+(?:text|words?|letters?|typography|watermarks?|logos?|arabic|calligraphy|writing|captions?)\b[^.,;]*/gi, '')
                .replace(/\s{2,}/g, ' ')
                .replace(/\s+([.,;])/g, '$1')
                .trim();
            }
            return text;
          })
          .filter(Boolean);
        if (list.length === count) return list;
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
    return 'بيانات Cloudflare غير صحيحة أو الـ Token لا يملك صلاحية Workers AI. تأكد من CF_ACCOUNT_ID و CF_API_TOKEN في إعدادات Vercel ثم اعمل Redeploy.';
  }
  if (status === 429 || /quota|rate limit|neurons|capacity/i.test(m)) {
    return 'تم استهلاك الرصيد المجاني اليومي لخادم Cloudflare Workers AI (10,000 Neurons). يمكنك التحويل فوراً إلى «المحرك غير المحدود (Puter AI)» للتصميم بدون حد أقصى.';
  }
  if (status === 404 || /No route|not found|does not exist/i.test(m)) {
    return `تعذر الوصول لموديل Cloudflare (${modelId}). تأكد من CF_ACCOUNT_ID وصحة اسم الموديل.`;
  }
  if (/NSFW|8007/i.test(m)) {
    return 'رفض فلتر الأمان وصف الصورة. جرّب صياغة وصف أوضح وأكثر تحديداً ثم أعد المحاولة.';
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
    // FLUX.1 schnell وغيره من موديلات JSON على Cloudflare (لا يقبل seed)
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

  const prompt = String(body.prompt || '').trim().slice(0, 1500);
  if (!prompt) return res.status(400).json({ error: 'اكتب وصف التصميم أولاً.' });

  const size = SIZE_DIMS[body.size] ? body.size : '1080 × 1080';
  const dims = SIZE_DIMS[size];
  const requestedModel = resolveModel(body.model);
  const count = Math.min(4, Math.max(1, Number.parseInt(body.count || '2', 10) || 2));
  const refs = parseReferences(body);
  const layout = ['bottom', 'top', 'side', 'center', 'frame', 'none'].includes(body.layout)
    ? body.layout
    : 'bottom';
  const headline = String(body.headline || '').trim().slice(0, 80);
  const subline = String(body.subline || '').trim().slice(0, 120);
  const mode = body.mode === 'literal' ? 'literal' : 'exclusive';
  const embedText = Boolean(body.embedText);
  const brandColor = sanitizeHexColor(body.brandColor);
  const reserveSpace = !embedText && layout !== 'none' && Boolean(headline || subline);

  const input = {
    prompt,
    style: STYLES[body.style] ? body.style : 'هوية عربية عصرية',
    platform: String(body.platform || '').slice(0, 100),
    ratio: dims.ratio,
    count,
    mode,
    layout,
    headline,
    subline,
    embedText,
    brandColor,
    reserveSpace,
  };

  const enhancedPrompts = await enhancePromptsWithGemini(
    (process.env.GEMINI_API_KEY || '').trim(),
    input,
    refs
  );

  const directions = mode === 'literal' ? LITERAL_DIRECTIONS : EXCLUSIVE_DIRECTIONS;
  const prompts = enhancedPrompts || Array.from(
    { length: count },
    (_, i) => buildFallbackPrompt(input, directions[i % directions.length])
  );

  // وضع تحسين الأوصاف فقط (يستخدمه المحرك غير المحدود Puter AI للاستفادة من Gemini إن وُجد)
  if (body.enhanceOnly) {
    return res.status(200).json({
      prompts,
      enhanced: Boolean(enhancedPrompts),
      ratio: size,
      dims,
      durationMs: Date.now() - startedAt,
    });
  }

  const accountId = (process.env.CF_ACCOUNT_ID || '').trim();
  const apiToken = (process.env.CF_API_TOKEN || '').trim();
  if (!accountId || !apiToken) {
    const missing = [
      !accountId ? 'CF_ACCOUNT_ID' : '',
      !apiToken ? 'CF_API_TOKEN' : '',
    ].filter(Boolean).join(' و ');
    return res.status(503).json({
      error: `متغير ${missing} غير مضاف في إعدادات Vercel. يمكنك استخدام «المحرك غير المحدود (Puter AI)» مباشرة بدون أي مفاتيح.`,
      quotaExhausted: true,
      prompts,
      enhanced: Boolean(enhancedPrompts),
    });
  }

  let activeModel = requestedModel;
  let fallbackUsed = false;

  let results = await Promise.allSettled(
    prompts.map((p) => generateOne(accountId, apiToken, activeModel, p, dims, refs))
  );

  // تحويل احتياطي متعدد المراحل للصور التي فشلت فقط (9B/Dev → 4B → FLUX.1 schnell)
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
    const quotaExhausted = isQuotaOrModelError(msg);
    return res.status(quotaExhausted ? 429 : 502).json({
      error: msg,
      quotaExhausted,
      prompts,
      enhanced: Boolean(enhancedPrompts),
    });
  }

  return res.status(200).json({
    images,
    prompts,
    ratio: size,
    provider: 'cloudflare',
    model: activeModel,
    requestedModel,
    fallbackUsed,
    enhanced: Boolean(enhancedPrompts),
    usedReference: Boolean(refs.length && isFlux2(activeModel)),
    referenceCount: refs.length,
    mode,
    embedText,
    durationMs: Date.now() - startedAt,
  });
};
