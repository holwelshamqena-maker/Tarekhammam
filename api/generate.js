// Vercel Serverless Function — Banrify Print-Shop AI Director + Cloudflare Fallback
// يدعم التوجيه الفني المخصص لمطبوعات المطابع:
//   - sign     : يافطة / بنر واجهة / رول أب
//   - card     : كارت شخصي (9×5 سم أو مقاس مخصص)
//   - rx       : روشتة طبيب (A5 / مقاس مخصص بمساحة كتابة بيضاء نظيفة)
//   - folder   : فولدر شركات ومراكز (مغلق أو مفتوح)
//   - brochure : بروشور / فلاير إعلاني (A4 / A5 / ثلاثي الطي)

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

const PRODUCT_DIRECTIONS = {
  sign: {
    name: 'يافطة / بنر واجهة للطباعة',
    guide: 'Wide-format commercial shopfront sign / flex banner artwork (flat print-ready graphic design, NOT a 3D wall mockup photo). High-visibility bold Arabic commercial display typography readable from a distance, sculpted lighting accents, vibrant high-contrast agency layout, crisp product/service imagery, generous safe outer mounting margins so nothing is cropped when printed.',
  },
  card: {
    name: 'كارت شخصي للطباعة',
    guide: 'Flat print-ready luxury commercial business card graphic design (NOT a 3D perspective mockup on a desk — full-bleed flat 2D print file ready to send straight to press). Executive grid layout, refined geometric/metallic graphic accents, prominent brand/person name and title, crisp structured contact block (phone, WhatsApp, address icons), generous safe inner trim margins away from all four cut edges.',
  },
  rx: {
    name: 'روشتة طبيب للطباعة',
    guide: 'Flat 2D print-ready professional Egyptian/Arab medical doctor prescription pad (روشتة طبيب) layout — NOT a 3D mockup. Refined medical header banner at the top with doctor name, specialty, qualifications, and clean modern medical emblem; a LARGE, CLEAN, BRIGHT WHITE unobstructed writable center area (~65% of page height) with a crisp "R/" or "Rx" symbol at the upper-left/right and only an ultra-faint subtle medical watermark in the center so the doctor can write prescriptions clearly; and a neat structured clinic footer bar at the very bottom with address, working hours, and booking phone numbers.',
  },
  folder: {
    name: 'فولدر شركات للطباعة',
    guide: 'Flat 2D print-ready corporate presentation folder graphic design (NOT a 3D angled photo mockup — full-bleed flat print artwork). Authoritative modern agency cover identity with sleek diagonal architectural shapes, subtle brand color accents, balanced focal visual or abstract geometric luxury pattern, prominent company name and logo zone, clean contact footer, and safe trim/fold margins.',
  },
  brochure: {
    name: 'بروشور إعلاني للطباعة',
    guide: 'Flat 2D print-ready commercial advertising brochure / promotional flyer graphic design (NOT a 3D folded paper mockup — full-bleed flat press artwork). High-converting agency layout with bold Arabic hero headline, visually organized service/product feature blocks, appetizing or realistic product visuals integrated cleanly with modern graphic shapes, eye-catching offer/discount callout badge, and crisp bottom contact strip with safe print margins.',
  },
};

const STYLE_DIRECTIONS = {
  'agency-3d': 'Flagship Egyptian & Gulf advertising agency commercial style: sculpted glossy 3D beveled metallic/gold Arabic headline typography with crisp outer glow and dark drop shadow, dramatic cinematic rim lighting, subtle neon/energy circuit or bokeh trails, photorealistic commercial product photography blended cleanly into a rich deep gradient backdrop, high-contrast pill badges for services and phone numbers.',
  'luxury-gold': 'Ultra-luxury VIP executive print style: deep matte obsidian, royal emerald, or rich burgundy velvet background, embossed brushed 24k gold foil Arabic calligraphy/typography, fine geometric gold hairline frame accents, refined studio spotlighting, timeless prestige branding.',
  'medical-clean': 'Clean authoritative medical & clinical print style: crisp bright white, serene turquoise, and deep navy accents, modern hygienic visual hierarchy, refined medical emblem and subtle light watermark, high-readability Arabic typography built for patient trust.',
  'promo-bold': 'High-converting retail offer & discount campaign style: punchy energetic red, amber gold, and royal blue contrast, dynamic starburst or ribbon discount badges, bold ultra-legible Arabic headline and price callouts, irresistible commercial retail impact.',
  'minimal-modern': 'Sleek modern corporate flat-vector style: clean architectural grids, refined dual-tone gradients, contemporary bold sans-serif Arabic typography, balanced negative space, crisp agency precision.',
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

function computeCfDims(aspectW, aspectH) {
  const w = Math.max(1, Number(aspectW) || 16);
  const h = Math.max(1, Number(aspectH) || 9);
  const ratio = Math.min(3, Math.max(1 / 3, w / h));
  const area = 1024 * 1024;
  let pxW = Math.round(Math.sqrt(area * ratio) / 32) * 32;
  let pxH = Math.round(Math.sqrt(area / ratio) / 32) * 32;
  pxW = Math.min(1536, Math.max(512, pxW));
  pxH = Math.min(1536, Math.max(512, pxH));
  return { width: pxW, height: pxH, ratio: `${w}:${h}` };
}

function buildPrintBannerFallback(input) {
  const prod = PRODUCT_DIRECTIONS[input.productType] || PRODUCT_DIRECTIONS.sign;
  const sizeNote = input.sizeLabel || `${input.aspectW}:${input.aspectH}`;

  if (input.isEdit) {
    const strict = input.preserveMode !== 'balanced';
    const regionLine = input.regionHint
      ? `TARGET EDIT AREA ON THE DESIGN: Apply the modification specifically inside ${input.regionHint}, keeping everything outside that region intact.`
      : '';
    const preserveLine = strict
      ? 'STRICT IN-DESIGN PRESERVATION: Keep 95%+ of the attached original design identical (exact same background, lighting, colors, product photos, logo, layout, and all other untouched Arabic text). Integrate the requested change natively into the existing design style (matching its typography, glow, stroke, metallic gradient, and layout harmony — NEVER paste an ugly plain black rectangle bar over the artwork!).'
      : 'BALANCED IN-DESIGN EDIT: Keep the core brand identity, color palette, visuals, and existing text of the attached design while cleanly adjusting layout spacing to integrate the requested edit naturally inside the artwork.';
    return Array.from({ length: input.count }, (_, i) => [
      `Seamlessly edit the attached flat 2D print-ready Arabic ${prod.name} (${sizeNote}) directly inside the existing design according to this exact client instruction: "${input.prompt}".`,
      regionLine,
      preserveLine,
      'Keep it strictly a flat full-bleed print-ready graphic file (NO 3D mockup angle, NO table/background scene).',
      'Render every Arabic word, name, specialty, price, or phone number VERBATIM with 100% accurate, bold, cleanly connected right-to-left Arabic commercial typography matching the design.',
      i > 0 ? 'Offer a slightly cleaner typographic placement while preserving the exact same original design.' : '',
    ].filter(Boolean).join(' '));
  }

  const styleGuide = STYLE_DIRECTIONS[input.styleKey] || STYLE_DIRECTIONS['agency-3d'];
  const altTone = [
    'Flagship modern Arab design-agency print quality (Cairo/Dubai commercial press standard), crisp print-ready edges, zero mockup perspective.',
    'Distinct alternative agency graphic direction with refined color contrast, sharp commercial hierarchy, flat full-bleed press layout.',
  ];

  return Array.from({ length: input.count }, (_, i) => [
    `Create a flat, full-bleed, ready-to-print Arabic ${prod.name} (exact dimensions ${sizeNote}) for: ${input.prompt}.`,
    prod.guide,
    `VISUAL STYLE DIRECTION: ${styleGuide}`,
    'Render all requested Arabic names, slogans, services, addresses, and phone numbers VERBATIM in Arabic with crystal-clear, properly connected right-to-left commercial Arabic typography.',
    altTone[i % altTone.length],
  ].join(' '));
}

async function enhancePrintPromptsWithGemini(apiKey, input, refs) {
  if (!apiKey) return null;

  const prod = PRODUCT_DIRECTIONS[input.productType] || PRODUCT_DIRECTIONS.sign;
  const styleGuide = STYLE_DIRECTIONS[input.styleKey] || STYLE_DIRECTIONS['agency-3d'];
  const sizeNote = input.sizeLabel || `${input.aspectW}:${input.aspectH}`;
  const historyNote = input.historySummary
    ? `Recent conversation context:\n${input.historySummary}\n`
    : '';
  const regionNote = input.regionHint
    ? `USER-MARKED TARGET REGION ON THE DESIGN: ${input.regionHint} (apply the edit specifically there and keep everything else untouched).`
    : '';
  const strictNote = input.isEdit
    ? (input.preserveMode === 'balanced'
        ? 'EDIT FIDELITY: Balanced — keep the same design identity/colors/elements and adjust spacing cleanly to fit the edit naturally inside the artwork.'
        : 'EDIT FIDELITY: STRICT — preserve 95%+ of the attached design identically (same background, graphics, products, colors, lighting, and untouched Arabic texts). Blend any new/edited text directly into the existing design style (matching font weight, color, outline/glow, and alignment — NEVER add a crude plain black overlay box).')
    : '';

  const instruction = [
    'You are an elite Arab commercial print graphic designer & creative director for a professional print shop in Egypt/Middle East.',
    'You design FLAT 2D PRESS-READY ARTWORK (full-bleed edge-to-edge print files — NEVER 3D mockups sitting on a desk, wall, or table!).',
    historyNote,
    `PRINT PRODUCT TYPE: ${prod.name}`,
    `EXACT TARGET PRINT DIMENSIONS: ${sizeNote} (aspect ratio ${input.aspectW}:${input.aspectH})`,
    `PRODUCT DESIGN SPECIFICATION: ${prod.guide}`,
    !input.isEdit ? `CHOSEN AGENCY VISUAL STYLE: ${styleGuide}` : '',
    input.isEdit
      ? `IN-DESIGN EDIT MODE: Modify the attached flat print design directly inside the artwork according to: ${input.prompt}`
      : `NEW PRINT DESIGN REQUEST: ${input.prompt}`,
    regionNote,
    strictNote,
    refs.length > 0
      ? `${refs.length} image(s) attached (${input.isEdit ? 'first image is the exact existing print artwork to edit in-place' : 'client logo/product photo to incorporate cleanly'}).`
      : '',
    '',
    'CRITICAL RULES:',
    '- OUTPUT MUST BE A FLAT 2D FULL-BLEED PRINT FILE filling 100% of the canvas edge-to-edge — NEVER render paper shadows, tilted perspective, hands holding the card, wooden desks, or storefront buildings!',
    '- Keep safe breathing margins around outer edges so text/logos are never clipped when trimmed or mounted.',
    '- ARABIC TYPOGRAPHY FIDELITY: Keep EVERY Arabic business name, doctor name, specialty, slogan, offer, address, and phone number requested by the user VERBATIM in Arabic inside double quotes (do NOT translate Arabic names/copy to English). Specify crisp, properly connected right-to-left modern Arabic typography.',
    '- For روشتة طبيب (doctor prescription): MUST keep the large center body clean, bright white and writable (at least 60% clear white space with only a very subtle faint watermark), with medical header on top and clinic contact bar on bottom.',
    '- Write vivid, concrete English art direction (under 900 chars per prompt), keeping the exact Arabic text verbatim inside quotes.',
    `- Return ONLY valid JSON: {"reply": "1 short friendly Arabic sentence confirming the print design", "prompts": [${input.count} prompt string(s)]}`,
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
              temperature: input.isEdit ? 0.35 : 0.65,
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
            reply: typeof parsed.reply === 'string' ? parsed.reply.trim() : '',
          };
        }
      }
    } catch {
      // جرّب النموذج التالي بصمت
    }
  }
  return null;
}

const GEMINI_IMAGE_MODELS = [
  process.env.GEMINI_IMAGE_MODEL,
  'gemini-2.5-flash-image',
  'gemini-3.1-flash-image',
  'gemini-2.0-flash-exp-image-generation',
  'gemini-nano-banana-3',
].filter(Boolean);

function friendlyCloudflareError(status, msg, modelId) {
  const m = String(msg || '').trim();
  const detail = m ? ` [${m.slice(0, 140)}]` : '';
  if (status === 401 || status === 403 || /Authentication error|Invalid|Unauthorized|permission/i.test(m)) {
    return `بيانات Cloudflare غير صحيحة أو الـ Token لا يملك صلاحية Workers AI.${detail}`;
  }
  if (/capacity|temporarily|overloaded|3040/i.test(m)) {
    return `يوجد ضغط مؤقت على سيرفرات Cloudflare المجانية حالياً — أعد المحاولة بعد قليل.${detail}`;
  }
  if (status === 429 || /daily|allocation|quota|rate limit|neurons|4006/i.test(m)) {
    return `تم استهلاك الحصة المجانية اليومية لـ Cloudflare Workers AI (تتجدد 2:00 ص بتوقيت مصر).${detail}`;
  }
  if (status === 404 || /No route|not found|does not exist/i.test(m)) {
    return `تعذر الوصول لموديل Cloudflare (${modelId}).${detail}`;
  }
  if (/NSFW|8007/i.test(m)) {
    return 'رفض فلتر الأمان وصف الصورة. جرّب إعادة الصياغة.';
  }
  return `خطأ من Cloudflare (${status}): ${m.slice(0, 220) || 'تعذر توليد الصورة'}`;
}

function isQuotaOrModelError(errMsg) {
  return /الحصة المجانية|الرصيد المجاني|الحد المجاني|ضغط مؤقت|تعذر الوصول لموديل|quota|rate limit|neurons|capacity|429|404/i.test(
    String(errMsg || '')
  );
}

async function generateViaGeminiImageServer(apiKey, promptText, dims, refs) {
  if (!apiKey) throw new Error('GEMINI_API_KEY غير مهيأ على الخادم');
  let lastErr = 'تعذر توليد الصورة عبر Gemini Image';
  for (const model of GEMINI_IMAGE_MODELS) {
    try {
      const parts = [{ text: promptText.slice(0, 3500) }];
      for (const ref of (refs || []).slice(0, 3)) {
        parts.push({ inline_data: { mime_type: ref.mime, data: ref.data } });
      }
      const r = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ parts }],
            generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
          }),
          signal: AbortSignal.timeout(45000),
        }
      );
      const j = await r.json().catch(() => null);
      if (!r.ok) {
        lastErr = j?.error?.message || `Gemini HTTP ${r.status} (${model})`;
        continue;
      }
      const respParts = j?.candidates?.[0]?.content?.parts || [];
      const imgPart = respParts.find((pt) => pt.inlineData?.data || pt.inline_data?.data);
      const b64 = imgPart?.inlineData?.data || imgPart?.inline_data?.data;
      const mime = imgPart?.inlineData?.mimeType || imgPart?.inline_data?.mime_type || 'image/png';
      if (b64) {
        return { dataUrl: `data:${mime};base64,${b64}`, model };
      }
      lastErr = `لم يُرجع موديل ${model} بيانات صورة`;
    } catch (e) {
      lastErr = e.message || String(e);
    }
  }
  throw new Error(lastErr);
}

async function generateViaOpenAiServer(apiKey, promptText, dims, refs, isEdit, preserveMode) {
  const baseUrl = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
  const model = (process.env.OPENAI_IMAGE_MODEL || 'gpt-image-2.5-flare').trim();
  const quality = (process.env.OPENAI_IMAGE_QUALITY || 'medium').trim();
  const sizeStr = dims.width > dims.height * 1.15 ? '1536x1024' : dims.height > dims.width * 1.15 ? '1024x1536' : '1024x1024';

  let r, j;
  if (refs && refs.length > 0) {
    const sendEdit = async (withFidelity) => {
      const fd = new FormData();
      fd.append('model', model);
      fd.append('prompt', promptText.slice(0, 3800));
      fd.append('n', '1');
      fd.append('size', sizeStr);
      if (quality) fd.append('quality', quality);
      if (withFidelity) fd.append('input_fidelity', preserveMode === 'balanced' ? 'low' : 'high');
      const ref0 = refs[0];
      const buf = Buffer.from(ref0.data, 'base64');
      const ext = ref0.mime === 'image/png' ? 'png' : 'jpg';
      fd.append('image', new Blob([buf], { type: ref0.mime }), `design.${ext}`);
      return await fetch(`${baseUrl}/images/edits`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: fd,
        signal: AbortSignal.timeout(55000),
      });
    };
    const tryFid = /gpt-image/i.test(model);
    r = await sendEdit(tryFid);
    j = await r.json().catch(() => null);
    if (!r.ok && tryFid && r.status === 400 && /input_fidelity|unknown/i.test(String(j?.error?.message || ''))) {
      r = await sendEdit(false);
      j = await r.json().catch(() => null);
    }
  } else {
    const payload = {
      model,
      prompt: promptText.slice(0, 3800),
      n: 1,
      size: sizeStr,
    };
    if (quality) payload.quality = quality;
    r = await fetch(`${baseUrl}/images/generations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(55000),
    });
    j = await r.json().catch(() => null);
  }

  if (!r.ok) {
    throw new Error(j?.error?.message || `OpenAI HTTP ${r.status}`);
  }
  const item = j?.data?.[0];
  if (item?.b64_json) {
    return { dataUrl: `data:image/png;base64,${item.b64_json}`, model };
  }
  if (item?.url) {
    const imgResp = await fetch(item.url, { signal: AbortSignal.timeout(25000) });
    if (imgResp.ok) {
      const ab = await imgResp.arrayBuffer();
      const ct = (imgResp.headers.get('content-type') || 'image/png').split(';')[0];
      return { dataUrl: `data:${ct};base64,${Buffer.from(ab).toString('base64')}`, model };
    }
  }
  throw new Error('لم يُرجع OpenAI بيانات صورة صالحة');
}

function mapToOpenRouterAspectRatio(w, h) {
  const target = Math.max(1, Number(w) || 1) / Math.max(1, Number(h) || 1);
  const candidates = [
    ['1:1', 1],
    ['4:3', 4 / 3],
    ['3:4', 3 / 4],
    ['3:2', 3 / 2],
    ['2:3', 2 / 3],
    ['16:9', 16 / 9],
    ['9:16', 9 / 16],
    ['2:1', 2],
    ['1:2', 0.5],
    ['21:9', 21 / 9],
    ['9:21', 9 / 21],
  ];
  let best = '1:1';
  let bestDiff = Infinity;
  for (const [label, ratio] of candidates) {
    const diff = Math.abs(Math.log(target / ratio));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = label;
    }
  }
  return best;
}

function friendlyOpenRouterError(status, msg) {
  const m = String(msg || '').trim();
  const detail = m ? ` [${m.slice(0, 140)}]` : '';
  if (status === 401 || status === 403 || /invalid.*key|unauthorized|authentication/i.test(m)) {
    return `مفتاح OpenRouter غير صحيح أو غير مفعّل — تأكد من OPENROUTER_API_KEY في Vercel.${detail}`;
  }
  if (status === 402 || /insufficient|credit|balance|afford|payment/i.test(m)) {
    return `نفد رصيد OpenRouter — اشحن رصيدك من openrouter.ai/settings/credits للاستمرار.${detail}`;
  }
  if (status === 429 || /rate limit|too many|overloaded|capacity/i.test(m)) {
    return `يوجد ضغط مؤقت على خادم OpenRouter — أعد المحاولة بعد ثوانٍ.${detail}`;
  }
  return `خطأ من OpenRouter (${status}): ${m.slice(0, 220) || 'تعذر توليد التصميم'}`;
}

async function generateViaOpenRouterServer(apiKey, promptText, dims, refs, opts = {}) {
  const baseUrl = (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').trim().replace(/\/+$/, '');
  const tier = opts.tier === 'pro' ? 'pro' : 'standard';
  const primaryModel = tier === 'pro'
    ? (process.env.OPENROUTER_PRO_MODEL || 'openai/gpt-image-2.6-sunburst').trim()
    : (process.env.OPENROUTER_IMAGE_MODEL || 'openai/gpt-image-2.5-flare').trim();
  const fallbackModel = (process.env.OPENROUTER_FALLBACK_MODEL || 'google/gemini-2.5-flash-image').trim();
  const quality = tier === 'pro'
    ? (process.env.OPENROUTER_PRO_QUALITY || 'high').trim()
    : (process.env.OPENROUTER_IMAGE_QUALITY || 'medium').trim();

  const modelsToTry = [primaryModel];
  if (fallbackModel && fallbackModel !== primaryModel) {
    modelsToTry.push(fallbackModel);
  }

  let lastErr = null;
  for (const model of modelsToTry) {
    const isGptImage = /^openai\/gpt-image/i.test(model);
    const buildPayload = (includeMarkup) => {
      const payload = {
        model,
        prompt: promptText.slice(0, 3800),
        n: 1,
      };
      if (isGptImage) {
        payload.size = `${dims.width}x${dims.height}`;
        if (quality) payload.quality = quality;
      } else {
        payload.aspect_ratio = mapToOpenRouterAspectRatio(dims.width, dims.height);
      }
      if (refs && refs.length > 0) {
        payload.input_references = refs.slice(0, 4).map((ref) => ({
          type: 'image_url',
          image_url: { url: `data:${ref.mime};base64,${ref.data}` },
        }));
        if (includeMarkup && opts.markupDataUrl && /gpt-image-2\.6/i.test(model)) {
          payload.markup = {
            type: 'image_url',
            image_url: { url: opts.markupDataUrl },
          };
        }
      }
      return payload;
    };

    const sendReq = async (includeMarkup) => fetch(`${baseUrl}/images`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': 'https://holwelshamqena-maker.github.io/Tarekhammam/',
        'X-Title': 'Matbaa Tarek Abohammam AI Studio',
      },
      body: JSON.stringify(buildPayload(includeMarkup)),
      signal: AbortSignal.timeout(52000),
    });

    try {
      const wantMarkup = Boolean(opts.markupDataUrl && refs && refs.length > 0 && /gpt-image-2\.6/i.test(model));
      let r = await sendReq(wantMarkup);
      let j = await r.json().catch(() => null);
      if (!r.ok && wantMarkup && r.status === 400) {
        r = await sendReq(false);
        j = await r.json().catch(() => null);
      }
      if (!r.ok) {
        const rawMsg = j?.error?.message || j?.message || `HTTP ${r.status}`;
        const err = new Error(friendlyOpenRouterError(r.status, rawMsg));
        err.httpStatus = r.status;
        if (r.status === 401 || r.status === 402 || r.status === 403) {
          err.terminal = true;
          throw err;
        }
        lastErr = err;
        continue;
      }

      const item = j?.data?.[0];
      if (item?.b64_json) {
        const mime = item.media_type || detectImageMime(item.b64_json);
        return {
          dataUrl: `data:${mime};base64,${item.b64_json}`,
          model,
          cost: typeof j?.usage?.cost === 'number' ? j.usage.cost : undefined,
        };
      }
      if (item?.url) {
        const imgResp = await fetch(item.url, { signal: AbortSignal.timeout(25000) });
        if (imgResp.ok) {
          const ab = await imgResp.arrayBuffer();
          const ct = (imgResp.headers.get('content-type') || item.media_type || 'image/png').split(';')[0];
          return {
            dataUrl: `data:${ct};base64,${Buffer.from(ab).toString('base64')}`,
            model,
            cost: typeof j?.usage?.cost === 'number' ? j.usage.cost : undefined,
          };
        }
      }
      lastErr = new Error('لم يُرجع OpenRouter بيانات صورة صالحة');
    } catch (e) {
      if (e && e.terminal) throw e;
      lastErr = e instanceof Error ? e : new Error(String(e));
    }
  }

  throw lastErr || new Error('تعذر توليد التصميم عبر OpenRouter');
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

  const productType = PRODUCT_DIRECTIONS[body.productType] ? body.productType : 'sign';
  const aspectW = Math.max(1, Number(body.aspectW) || 16);
  const aspectH = Math.max(1, Number(body.aspectH) || 9);
  const sizeLabel = String(body.sizeLabel || '').trim().slice(0, 120);
  const dims = computeCfDims(aspectW, aspectH);
  const count = Math.min(2, Math.max(1, Number.parseInt(body.count || '1', 10) || 1));
  const refs = parseReferences(body);
  const isEdit = Boolean(body.isEdit);
  const preserveMode = body.preserveMode === 'balanced' ? 'balanced' : 'strict';
  const regionHint = String(body.regionHint || '').trim().slice(0, 300);
  const styleKey = STYLE_DIRECTIONS[body.styleKey] ? body.styleKey : 'agency-3d';
  const historySummary = String(body.historySummary || '').trim().slice(0, 1200);

  const input = { prompt, productType, aspectW, aspectH, sizeLabel, count, isEdit, preserveMode, regionHint, styleKey, historySummary };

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
      productType,
      dims,
      durationMs: Date.now() - startedAt,
    });
  }

  const geminiApiKey = (process.env.GEMINI_API_KEY || '').trim();
  const openrouterApiKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const openaiApiKey = (process.env.OPENAI_API_KEY || '').trim();
  const accountId = (process.env.CF_ACCOUNT_ID || '').trim();
  const apiToken = (process.env.CF_API_TOKEN || '').trim();
  const primaryPref = (process.env.PRIMARY_PROVIDER || '').trim().toLowerCase();
  const requestedModel = String(body.model || '').trim().toLowerCase();
  const isExplicitCf = requestedModel.startsWith('cf:') || ALLOWED_MODELS.has(requestedModel);
  const requestedTier = (
    String(body.tier || '').trim().toLowerCase() === 'pro' ||
    requestedModel === 'openrouter:pro' ||
    requestedModel === 'server:pro'
  ) ? 'pro' : 'standard';
  const parsedMarkup = parseDataUrl(body.markup);
  const markupDataUrl = parsedMarkup ? `data:${parsedMarkup.mime};base64,${parsedMarkup.data}` : '';
  const openrouterOpts = { tier: requestedTier, isEdit, preserveMode, markupDataUrl };

  let openrouterAttempted = false;
  let openrouterErr = '';

  // Priority 1: OpenRouter Unified Flagship Engine (GPT-Image 2.5 Flare / 2.6 Sunburst + Gemini fallback)
  // Activates automatically as primary whenever OPENROUTER_API_KEY is set on Vercel!
  const shouldUseOpenRouterPrimary = Boolean(openrouterApiKey) && (
    requestedModel.startsWith('openrouter') ||
    requestedModel.startsWith('server:') ||
    requestedModel === 'auto' ||
    (!isExplicitCf && primaryPref !== 'cloudflare' && primaryPref !== 'openai')
  );

  if (shouldUseOpenRouterPrimary) {
    openrouterAttempted = true;
    const orRes = await Promise.allSettled(
      prompts.map((p) => generateViaOpenRouterServer(openrouterApiKey, p, dims, refs, openrouterOpts))
    );
    const orFulfilled = orRes.filter((x) => x.status === 'fulfilled');
    const orImages = orFulfilled.map((x) => x.value.dataUrl);
    if (orImages.length) {
      const firstOk = orFulfilled[0].value;
      const totalCost = orFulfilled.reduce((sum, x) => sum + (typeof x.value.cost === 'number' ? x.value.cost : 0), 0);
      return res.status(200).json({
        images: orImages,
        prompts,
        reply,
        productType,
        provider: 'openrouter',
        model: firstOk.model || 'openai/gpt-image-2.5-flare',
        tier: requestedTier,
        costUsd: totalCost > 0 ? Number(totalCost.toFixed(4)) : undefined,
        fallbackUsed: false,
        enhanced: Boolean(enhancedResult),
        durationMs: Date.now() - startedAt,
      });
    }
    const firstRej = orRes.find((x) => x.status === 'rejected')?.reason;
    openrouterErr = firstRej?.message || 'تعذر التوليد عبر OpenRouter';
    // Surface invalid key / insufficient balance immediately instead of masking with free-tier errors
    if (firstRej?.terminal) {
      return res.status(firstRej.httpStatus === 402 ? 402 : 401).json({
        error: openrouterErr,
        provider: 'openrouter',
        prompts,
        reply,
        enhanced: Boolean(enhancedResult),
      });
    }
  }

  // Priority 2: Direct OpenAI server-side mode (when OPENAI_API_KEY is configured and chosen as primary or requested)
  if (openaiApiKey && (requestedModel === 'openai' || primaryPref === 'openai')) {
    const oaRes = await Promise.allSettled(
      prompts.map((p) => generateViaOpenAiServer(openaiApiKey, p, dims, refs, isEdit, preserveMode))
    );
    const oaImages = oaRes.filter((x) => x.status === 'fulfilled').map((x) => x.value.dataUrl);
    if (oaImages.length) {
      const oaModel = oaRes.find((x) => x.status === 'fulfilled')?.value?.model || 'gpt-image-2.5-flare';
      return res.status(200).json({
        images: oaImages,
        prompts,
        reply,
        productType,
        provider: 'openai',
        model: oaModel,
        fallbackUsed: false,
        enhanced: Boolean(enhancedResult),
        durationMs: Date.now() - startedAt,
      });
    }
  }

  let activeModel = resolveModel(requestedModel.replace(/^cf:/, ''));
  let fallbackUsed = false;
  let results = [];

  if (accountId && apiToken) {
    results = await Promise.allSettled(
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
  }

  const images = results.filter((x) => x.status === 'fulfilled').map((x) => x.value);
  if (images.length) {
    return res.status(200).json({
      images,
      prompts,
      reply,
      productType,
      provider: 'cloudflare',
      model: activeModel,
      fallbackUsed: fallbackUsed || openrouterAttempted,
      enhanced: Boolean(enhancedResult),
      durationMs: Date.now() - startedAt,
    });
  }

  const cfErrMsg = results.find((x) => x.status === 'rejected')?.reason?.message || openrouterErr || 'خادم التصميم غير مهيأ حالياً.';
  let fallbackErr = openrouterErr || '';

  // Automatic Fallback 1: OpenRouter (if configured and not already attempted above)
  if (openrouterApiKey && !openrouterAttempted) {
    const orRes = await Promise.allSettled(
      prompts.map((p) => generateViaOpenRouterServer(openrouterApiKey, p, dims, refs, openrouterOpts))
    );
    const orFulfilled = orRes.filter((x) => x.status === 'fulfilled');
    const orImages = orFulfilled.map((x) => x.value.dataUrl);
    if (orImages.length) {
      const firstOk = orFulfilled[0].value;
      return res.status(200).json({
        images: orImages,
        prompts,
        reply,
        productType,
        provider: 'openrouter',
        model: firstOk.model || 'openai/gpt-image-2.5-flare',
        tier: requestedTier,
        fallbackUsed: true,
        enhanced: Boolean(enhancedResult),
        durationMs: Date.now() - startedAt,
      });
    }
    fallbackErr = orRes.find((x) => x.status === 'rejected')?.reason?.message || fallbackErr;
  }

  // Automatic Fallback 2: Server-side OpenAI GPT-Image (when OPENAI_API_KEY is configured on Vercel)
  if (openaiApiKey) {
    const oaRes = await Promise.allSettled(
      prompts.map((p) => generateViaOpenAiServer(openaiApiKey, p, dims, refs, isEdit, preserveMode))
    );
    const oaImages = oaRes.filter((x) => x.status === 'fulfilled').map((x) => x.value.dataUrl);
    if (oaImages.length) {
      const oaModel = oaRes.find((x) => x.status === 'fulfilled')?.value?.model || 'gpt-image-2.5-flare';
      return res.status(200).json({
        images: oaImages,
        prompts,
        reply,
        productType,
        provider: 'openai',
        model: oaModel,
        fallbackUsed: true,
        enhanced: Boolean(enhancedResult),
        durationMs: Date.now() - startedAt,
      });
    }
    fallbackErr = oaRes.find((x) => x.status === 'rejected')?.reason?.message || fallbackErr;
  }

  // Automatic Fallback 3: Server-side Google Gemini Image (using existing GEMINI_API_KEY on Vercel!)
  if (geminiApiKey) {
    const gmRes = await Promise.allSettled(
      prompts.map((p) => generateViaGeminiImageServer(geminiApiKey, p, dims, refs))
    );
    const gmImages = gmRes.filter((x) => x.status === 'fulfilled').map((x) => x.value.dataUrl);
    if (gmImages.length) {
      const gmModel = gmRes.find((x) => x.status === 'fulfilled')?.value?.model || 'gemini-2.5-flash-image';
      return res.status(200).json({
        images: gmImages,
        prompts,
        reply,
        productType,
        provider: 'gemini',
        model: gmModel,
        fallbackUsed: true,
        enhanced: Boolean(enhancedResult),
        durationMs: Date.now() - startedAt,
      });
    }
    fallbackErr = gmRes.find((x) => x.status === 'rejected')?.reason?.message || fallbackErr;
  }

  return res.status(isQuotaOrModelError(cfErrMsg) ? 429 : 502).json({
    error: openrouterErr || cfErrMsg,
    fallbackError: fallbackErr && fallbackErr !== (openrouterErr || cfErrMsg) ? String(fallbackErr).slice(0, 180) : undefined,
    quotaExhausted: isQuotaOrModelError(cfErrMsg),
    prompts,
    reply,
    enhanced: Boolean(enhancedResult),
  });
};
