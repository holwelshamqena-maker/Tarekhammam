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

const FONT_STYLE_DIRECTIONS = {
  'mateen-hacen': 'EXACT ARABIC PHOTOSHOP FONT STYLE — AL-MATEEN (الخط المتين) & HACEN FAMILY (خطوط الهاكن: Hacen Promoter / Hacen Tunisia / Hacen Liner): Ultra-thick, heavy, chunky Egyptian Photoshop flex-banner & street-sign Arabic display lettering with super-bold uniform heavy strokes, sharp crisp geometric corners, solid bold letterforms, and maximum billboard legibility, styled with authentic Photoshop 3D Bevel & Emboss, metallic/glossy gradient fill, thick contrasting dark outer stroke, and deep drop shadow.',
  'noto-kufi': 'EXACT ARABIC PHOTOSHOP FONT STYLE — NOTO KUFI ARABIC BLACK / BOLD (خط نوتو كوفي عربي): Ultra-clean, thick modern geometric Kufi Arabic display typography with crisp straight rectangular strokes, strong horizontal baseline alignment, balanced square dots, razor-sharp modern terminals, and heavy ExtraBold/Black weight (800-900) — sleek Cairo/Dubai executive Photoshop branding with crisp emboss & shadow.',
  'sultan-bold': 'EXACT ARABIC PHOTOSHOP FONT STYLE — SULTAN BOLD (خط سلطان بولد): Authoritative, thick, bold commercial Arabic print & corporate headline typography with strong confident heavy stroke weight, smooth graceful curves, refined modern-classic terminals, and commanding executive clarity — styled in Adobe Photoshop with crisp glossy highlights, subtle 3D bevel, and high-contrast stroke.',
  'thuluth-ornate': 'EXACT ARABIC PHOTOSHOP FONT STYLE — ORNATE ROYAL ARABIC THULUTH CALLIGRAPHY (خط الثلث المزخرف بالتشكيل): Masterpiece interlocking royal Arabic Thuluth calligraphy with thick majestic calligraphic strokes, graceful sweeping curves, authentic decorative Arabic tashkeel/diacritics & refined calligraphic ornaments (تشكيل وزخارف خط الثلث), sculpted in 3D 24K brushed gold-foil Adobe Photoshop Layer Styles with dramatic specular shine, thick dark contour rim, and deep drop shadow.',
  'dg-3asomy': 'EXACT ARABIC PHOTOSHOP FONT STYLE — DG 3ASOMY (خط عصومي DG 3asomy): Trendy, super-chunky, thick rounded-modern Egyptian commercial & shopfront Photoshop display lettering with plump heavy letterforms, smooth curved playful terminals, bold contemporary character, and punchy 3D glossy Photoshop sticker/bevel effects with thick double outline stroke and vibrant drop shadow.',
  'hanimation': 'EXACT ARABIC PHOTOSHOP FONT STYLE — HANIMATION ARABIC (خط هانيميشن عربي Hanimation Arabic): Bold, dynamic, ultra-modern stylized Egyptian advertising & brochure Photoshop display lettering with thick expressive strokes, crisp angular-curved contemporary flair, energetic commercial rhythm, and glossy 3D Photoshop gradient + heavy outer stroke + luminous glow.',
};

const PHOTOSHOP_TYPOGRAPHY_LOCK_COMMERCIAL = [
  'ADOBE PHOTOSHOP MODERN ARABIC TYPOGRAPHY MANDATE:',
  'STRICTLY FORBIDDEN: NEVER use thin, skinny, fragile, spindly, outdated traditional Naskh, or plain unstyled computer Arial/Times Arabic fonts!',
  'Apply authentic high-end Adobe Photoshop PSD Layer Styles to the main Arabic headline: sculpted 3D bevel & emboss depth, glossy metallic gold/chrome or luminous gradient fill, thick contrasting outer stroke/outline, crisp specular shine, and rich grounded drop shadow so the headline commands instant billboard attention.',
  'Organize secondary services, taglines, addresses, and phone numbers in sleek modern rounded glass/metallic pill badges or structured agency ribbon bars with clean vector icons (WhatsApp/phone/location) — never raw plain thin text floating on an empty background.',
  'MANDATORY PRINT SAFE ZONE (ZERO EDGE CROPPING): Keep ALL Arabic headlines, words, letters, icons, badges, and phone numbers strictly INSIDE the central 76%–80% inner safe frame — leave a generous clear 10–12% empty breathing margin from ALL FOUR outer borders (left, right, top, and bottom)! NEVER let any first/last Arabic letter, badge edge, or phone digit touch or get clipped by the canvas border; only the background gradient/ribbons extend edge-to-edge.',
  'Maintain elite Cairo/Dubai advertising agency Photoshop compositing: volumetric studio spotlights, dramatic depth separation, subtle lens flares/bokeh, dynamic sweeping graphic curves, and ultra-sharp photorealistic commercial imagery. Strictly flat 2D full-bleed press-ready artwork filling 100% edge-to-edge (ZERO 3D wall/desk/table mockup perspective).',
].join(' ');

const PHOTOSHOP_TYPOGRAPHY_LOCK_RX = [
  'ADOBE PHOTOSHOP MODERN MEDICAL TYPOGRAPHY MANDATE:',
  'Render the doctor name in thick, authoritative MODERN ARABIC DISPLAY TYPOGRAPHY (NEVER thin outdated computer Naskh fonts), with crisp clean hierarchy in the top header and neat structured clinic footer bar, keeping at least 10% safe inner padding from all four outer borders so zero letters are ever clipped, while keeping the central ~65% prescription area pure bright unobstructed white with a crisp "Rx" mark and ultra-faint medical watermark.',
].join(' ');

function enforcePhotoshopTypography(promptStr, input) {
  const base = String(promptStr || '').trim();
  if (!base) return base;
  const fontDirective = FONT_STYLE_DIRECTIONS[input.fontStyle] || FONT_STYLE_DIRECTIONS['mateen-hacen'];
  if (input.isEdit) {
    return `${base} ${fontDirective} Match or elevate any added/edited Arabic text to thick, bold modern Adobe Photoshop commercial Arabic display lettering (NEVER thin plain system Arabic fonts).`;
  }
  const lock = input.productType === 'rx' ? PHOTOSHOP_TYPOGRAPHY_LOCK_RX : PHOTOSHOP_TYPOGRAPHY_LOCK_COMMERCIAL;
  return `${base} ${fontDirective} ${lock}`;
}

const PRODUCT_DIRECTIONS = {
  sign: {
    name: 'يافطة / بنر واجهة للطباعة',
    guide: 'Flagship wide-format Egyptian/Gulf Adobe Photoshop commercial shopfront sign & flex banner artwork (flat 2D full-bleed print file, NOT a 3D wall mockup). Massive, ultra-thick glossy 3D beveled modern Arabic display headline taking commanding center-right/center prominence, rich multi-layered Photoshop background with volumetric studio lighting, dynamic sweeping ribbons, photorealistic rim-lit commercial hero visuals seamlessly blended, sleek high-contrast service pill badges and bold phone/WhatsApp strip, with generous safe outer mounting margins.',
  },
  card: {
    name: 'كارت شخصي للطباعة',
    guide: 'Flat 2D full-bleed press-ready luxury Adobe Photoshop executive business card graphic design (NOT a 3D perspective desk mockup). Bold heavy modern geometric Arabic brand/person name (Cairo Black / metallic embossed Photoshop foil style), sleek architectural diagonal curves or luxury gold-line framing, rich textured matte/gradient backdrop, crisp icon-paired contact block (phone, WhatsApp, address), generous safe inner trim margins.',
  },
  rx: {
    name: 'روشتة طبيب للطباعة',
    guide: 'Flat 2D print-ready professional Egyptian/Arab medical doctor prescription pad (روشتة طبيب) designed in Adobe Photoshop — NOT a 3D mockup. Sleek sculpted medical wave header banner at the top featuring thick modern bold Arabic typography (Cairo Black/ExtraBold) for the doctor name, specialty, qualifications, and crisp modern medical emblem; a LARGE, CLEAN, BRIGHT PURE WHITE unobstructed writable center area (~65% of page height) with a sharp "Rx" mark and ultra-faint medical watermark; and a polished structured clinic footer strip at the bottom with address, hours, and booking phones.',
  },
  folder: {
    name: 'فولدر شركات للطباعة',
    guide: 'Flat 2D full-bleed press-ready corporate presentation folder cover crafted in Adobe Photoshop (NOT a 3D angled mockup). Authoritative modern agency geometry with layered diagonal glass/metallic sweeping panels, ultra-bold modern Arabic company typography with subtle 3D emboss/foil sheen, striking hero focal visual or luxury abstract architectural lighting, structured bottom contact bar, and safe trim/fold margins.',
  },
  brochure: {
    name: 'بروشور إعلاني للطباعة',
    guide: 'Flat 2D full-bleed press-ready high-converting Adobe Photoshop advertising brochure / promotional flyer (NOT a 3D folded paper mockup). Explosive agency hierarchy: massive thick glossy 3D modern Arabic hero headline, sleek framed showcase cards with appetizing/photorealistic studio-lit products, eye-catching 3D ribbon/starburst discount offer badge, dynamic light accents, and bold bottom delivery/contact bar with safe print margins.',
  },
};

const STYLE_DIRECTIONS = {
  'agency-3d': 'Flagship Cairo & Dubai advertising agency Adobe Photoshop 3D commercial style: massive chunky 3D beveled metallic gold/chrome & luminous white Arabic display lettering with thick dark outer stroke, specular gloss highlights, and deep drop shadow (Cairo Black / Changa ExtraBold / modern heavy advertising calligraphy — ZERO thin fonts), dramatic volumetric rim lighting, glowing sweeping ribbons, subtle bokeh sparks, photorealistic commercial photography composited cleanly over a rich deep luxury gradient backdrop, sleek pill badges for services and phone numbers.',
  'luxury-gold': 'Ultra-luxury VIP executive Adobe Photoshop foil print style: rich matte obsidian, royal emerald, or deep burgundy velvet/marble texture backdrop, thick heavy embossed brushed 24K gold-foil modern Arabic display lettering with realistic bevel sheen and soft shadow (NEVER skinny thin fonts), fine geometric metallic gold hairline accents, dramatic studio spotlighting, unmistakable prestige.',
  'medical-clean': 'Modern authoritative clinical Adobe Photoshop print style: crisp bright white, serene teal/turquoise, and deep royal navy sweeping waves, thick heavy modern geometric Arabic sans-serif typography (Cairo Black 900 — bold, crisp, zero thin spindly letters), sleek glassy medical emblems, hygienic trustworthy hierarchy.',
  'promo-bold': 'Explosive high-converting retail campaign Adobe Photoshop style: ultra-thick chunky 3D impact Arabic lettering (Lalezar / Cairo Black heavy commercial display style) with bold double outline stroke & 3D extrusion, vibrant punchy crimson red, golden amber, and royal navy contrast, glossy 3D starburst/ribbon price & discount callout badges, dynamic energy lighting, maximum retail stopping power.',
  'minimal-modern': 'Contemporary high-end corporate Adobe Photoshop flat-agency style: ultra-bold modern geometric Kufi & Cairo Black 900 Arabic display typography (thick confident weight, NEVER thin weak letters), sleek Swiss architectural grid blocks, refined smooth dual-tone luxury gradients, clean vector icons, balanced negative space.',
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
      ? 'STRICT IN-DESIGN PRESERVATION: Keep 95%+ of the attached original design identical (exact same background, lighting, colors, product photos, logo, layout, and all other untouched Arabic text). Integrate the requested change natively into the existing design style (matching its heavy Photoshop typography, bevel, glow, stroke, metallic gradient, and layout harmony — NEVER paste an ugly plain black rectangle bar over the artwork!).'
      : 'BALANCED IN-DESIGN EDIT: Keep the core brand identity, color palette, visuals, and existing text of the attached design while cleanly adjusting layout spacing to integrate the requested edit naturally inside the artwork.';
    return Array.from({ length: input.count }, (_, i) => enforcePhotoshopTypography([
      `Seamlessly edit the attached flat 2D print-ready Arabic ${prod.name} (${sizeNote}) directly inside the existing design according to this exact client instruction: "${input.prompt}".`,
      regionLine,
      preserveLine,
      'Keep it strictly a flat full-bleed print-ready graphic file (NO 3D mockup angle, NO table/background scene).',
      'Render every Arabic word, name, specialty, price, or phone number VERBATIM with 100% accurate, ultra-bold, cleanly connected right-to-left modern Photoshop Arabic commercial typography matching the design.',
      i > 0 ? 'Offer a slightly cleaner typographic placement while preserving the exact same original design.' : '',
    ].filter(Boolean).join(' '), input));
  }

  const styleGuide = STYLE_DIRECTIONS[input.styleKey] || STYLE_DIRECTIONS['agency-3d'];
  const altTone = [
    'Master Adobe Photoshop PSD commercial agency print quality (Cairo/Dubai top press standard), dramatic depth, crisp print-ready edges, zero mockup perspective.',
    'Distinct alternative flagship Photoshop agency direction with rich color contrast, ultra-heavy display hierarchy, flat full-bleed press layout.',
  ];

  return Array.from({ length: input.count }, (_, i) => enforcePhotoshopTypography([
    `Create a flat, full-bleed, ready-to-print Adobe Photoshop master commercial Arabic ${prod.name} (exact dimensions ${sizeNote}) for: ${input.prompt}.`,
    prod.guide,
    `VISUAL STYLE DIRECTION: ${styleGuide}`,
    'Render all requested Arabic names, slogans, services, addresses, and phone numbers VERBATIM in Arabic with crystal-clear, properly connected right-to-left ULTRA-BOLD modern commercial Arabic typography.',
    altTone[i % altTone.length],
  ].join(' '), input));
}

async function enhancePrintPromptsWithGemini(apiKey, input, refs) {
  if (!apiKey) return null;

  const prod = PRODUCT_DIRECTIONS[input.productType] || PRODUCT_DIRECTIONS.sign;
  const styleGuide = STYLE_DIRECTIONS[input.styleKey] || STYLE_DIRECTIONS['agency-3d'];
  const fontGuide = FONT_STYLE_DIRECTIONS[input.fontStyle] || FONT_STYLE_DIRECTIONS['mateen-hacen'];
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
        : 'EDIT FIDELITY: STRICT — preserve 95%+ of the attached design identically (same background, graphics, products, colors, lighting, and untouched Arabic texts). Blend any new/edited text directly into the existing design style (matching heavy Photoshop font weight, bevel, color, outline/glow, and alignment — NEVER add a crude plain black overlay box).')
    : '';

  const instruction = [
    'You are an award-winning Senior Adobe Photoshop Commercial Print Graphic Designer & Art Director at a top Cairo / Dubai advertising & printing agency.',
    'Clients expect jaw-dropping, ultra-modern Photoshop PSD print artwork — NEVER plain Canva/PowerPoint templates and NEVER thin, outdated traditional Arabic fonts!',
    'You design FLAT 2D PRESS-READY ARTWORK (full-bleed edge-to-edge print files — NEVER 3D mockups sitting on a desk, wall, or table!).',
    historyNote,
    `PRINT PRODUCT TYPE: ${prod.name}`,
    `EXACT TARGET PRINT DIMENSIONS: ${sizeNote} (aspect ratio ${input.aspectW}:${input.aspectH})`,
    `PRODUCT DESIGN SPECIFICATION: ${prod.guide}`,
    !input.isEdit ? `CHOSEN AGENCY VISUAL STYLE: ${styleGuide}` : '',
    `CHOSEN ARABIC PHOTOSHOP FONT STYLE: ${fontGuide}`,
    input.isEdit
      ? `IN-DESIGN EDIT MODE: Modify the attached flat print design directly inside the artwork according to: ${input.prompt}`
      : `NEW PRINT DESIGN REQUEST: ${input.prompt}`,
    regionNote,
    strictNote,
    refs.length > 0
      ? `${refs.length} image(s) attached (${input.isEdit ? 'first image is the exact existing print artwork to edit in-place' : 'client logo/product photo to incorporate cleanly'}).`
      : '',
    '',
    'CRITICAL PHOTOSHOP CRAFT RULES:',
    '- OUTPUT MUST BE A FLAT 2D FULL-BLEED PRINT FILE filling 100% of the canvas edge-to-edge — NEVER render paper shadows, tilted perspective, hands holding the card, wooden desks, or storefront buildings!',
    '- MODERN PHOTOSHOP ARABIC TYPOGRAPHY (TOP PRIORITY): Explicitly follow the CHOSEN ARABIC PHOTOSHOP FONT STYLE above for the main Arabic headline (e.g. Al-Mateen / Hacen / Noto Kufi Arabic Black / Sultan Bold / Ornate Royal Thuluth with tashkeel / DG 3asomy / Hanimation Arabic) styled with authentic Adobe Photoshop Layer Styles (3D Bevel & Emboss, glossy gold/metallic or luminous fill, bold dark contrasting outer stroke, specular sheen, deep drop shadow). Explicitly FORBID thin, skinny, traditional Naskh or plain computer fonts!',
    '- ARABIC TEXT FIDELITY: Keep EVERY Arabic business name, doctor name, specialty, slogan, offer, address, and phone number requested by the user VERBATIM in Arabic inside double quotes (do NOT translate Arabic names/copy to English). Put services & phone numbers in sleek rounded pill badges or stylish agency strips with crisp icons.',
    '- RICH COMPOSITING: Describe specific volumetric lighting, smooth luxury multi-stop gradients, dynamic curved graphic ribbons/sweeps, subtle bokeh/light flares, and ultra-sharp studio-lit product/business imagery blended seamlessly.',
    '- For روشتة طبيب (doctor prescription): MUST keep the large center body clean, bright white and writable (at least 60% clear white space with only a very subtle faint watermark), with modern thick-typography medical header on top and clinic contact bar on bottom.',
    '- Write vivid, concrete English art direction (900–1300 chars per prompt), keeping the exact Arabic text verbatim inside quotes.',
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
        const list = parsed.prompts
          .slice(0, input.count)
          .map((p) => enforcePhotoshopTypography(String(p || '').trim(), input))
          .filter(Boolean);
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

function mapToOpenRouterAspectRatio(w, h, model = '') {
  const target = Math.max(1, Number(w) || 1) / Math.max(1, Number(h) || 1);
  const isNanoBanana3 = /nano-banana-3/i.test(model);
  const candidates = isNanoBanana3
    ? [
        ['1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['3:2', 3 / 2], ['2:3', 2 / 3],
        ['4:5', 4 / 5], ['5:4', 5 / 4], ['16:9', 16 / 9], ['9:16', 9 / 16],
        ['21:9', 21 / 9], ['4:1', 4], ['1:4', 0.25],
      ]
    : [
        ['1:1', 1], ['4:3', 4 / 3], ['3:4', 3 / 4], ['3:2', 3 / 2], ['2:3', 2 / 3],
        ['4:5', 4 / 5], ['5:4', 5 / 4], ['16:9', 16 / 9], ['9:16', 9 / 16],
        ['2:1', 2], ['1:2', 0.5], ['21:9', 21 / 9], ['3:1', 3], ['1:3', 1 / 3],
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

function computeExactOpenRouterSize(aspectW, aspectH) {
  const w = Math.max(1, Number(aspectW) || 1);
  const h = Math.max(1, Number(aspectH) || 1);
  const ratio = Math.min(3, Math.max(1 / 3, w / h));
  const maxLong = 1536;
  let pxW, pxH;
  if (ratio >= 1) {
    pxW = maxLong;
    pxH = Math.max(512, Math.round((maxLong / ratio) / 16) * 16);
  } else {
    pxH = maxLong;
    pxW = Math.max(512, Math.round((maxLong * ratio) / 16) * 16);
  }
  return `${pxW}x${pxH}`;
}

async function generateViaOpenRouterServer(apiKey, promptText, dims, refs, opts = {}) {
  const baseUrl = (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').trim().replace(/\/+$/, '');
  const tier = opts.tier === 'pro' ? 'pro' : 'standard';
  const primaryModel = tier === 'pro'
    ? (process.env.OPENROUTER_PRO_MODEL || 'openai/gpt-image-2.6-sunburst').trim()
    : (process.env.OPENROUTER_IMAGE_MODEL || 'openai/gpt-image-2.6-sunburst').trim();
  const fallbackModel = (process.env.OPENROUTER_FALLBACK_MODEL || 'google/gemini-nano-banana-3').trim();
  const quality = tier === 'pro'
    ? (process.env.OPENROUTER_PRO_QUALITY || 'high').trim()
    : (process.env.OPENROUTER_IMAGE_QUALITY || 'high').trim();

  const exactW = Number(opts.aspectW) || dims.width;
  const exactH = Number(opts.aspectH) || dims.height;

  const modelsToTry = [primaryModel];
  if (fallbackModel && fallbackModel !== primaryModel) {
    modelsToTry.push(fallbackModel);
  }

  let lastErr = null;
  for (const model of modelsToTry) {
    const isGptImage = /^openai\/gpt-image/i.test(model);
    const isGeminiModel = /^google\/gemini/i.test(model);
    const buildPayload = (includeMarkup, useExplicitSize) => {
      const payload = {
        model,
        prompt: promptText.slice(0, 3800),
        n: 1,
      };
      if (isGptImage && useExplicitSize) {
        payload.size = computeExactOpenRouterSize(exactW, exactH);
      } else {
        payload.aspect_ratio = mapToOpenRouterAspectRatio(exactW, exactH, model);
      }
      if (isGptImage && quality) {
        payload.quality = quality;
      } else if (isGeminiModel) {
        payload.resolution = (process.env.OPENROUTER_GEMINI_RES || '2K').trim();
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

    const sendReq = async (includeMarkup, useExplicitSize) => fetch(`${baseUrl}/images`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': 'https://holwelshamqena-maker.github.io/Tarekhammam/',
        'X-Title': 'Matbaa Tarek Abohammam AI Studio',
      },
      body: JSON.stringify(buildPayload(includeMarkup, useExplicitSize)),
      signal: AbortSignal.timeout(54000),
    });

    try {
      const wantMarkup = Boolean(opts.markupDataUrl && refs && refs.length > 0 && /gpt-image-2\.6/i.test(model));
      let useSize = isGptImage;
      let useMarkup = wantMarkup;
      let r = await sendReq(useMarkup, useSize);
      let j = await r.json().catch(() => null);
      if (!r.ok && r.status === 400 && (useMarkup || useSize)) {
        if (useMarkup) {
          useMarkup = false;
          r = await sendReq(useMarkup, useSize);
          j = await r.json().catch(() => null);
        }
        if (!r.ok && r.status === 400 && useSize) {
          useSize = false;
          r = await sendReq(useMarkup, useSize);
          j = await r.json().catch(() => null);
        }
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
  const fontStyle = FONT_STYLE_DIRECTIONS[body.fontStyle] ? body.fontStyle : 'mateen-hacen';
  const historySummary = String(body.historySummary || '').trim().slice(0, 1200);

  const input = { prompt, productType, aspectW, aspectH, sizeLabel, count, isEdit, preserveMode, regionHint, styleKey, fontStyle, historySummary };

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
  const freeOnly = Boolean(body.freeEditOnly) || requestedModel === 'free-edit';
  const isExplicitCf = freeOnly || requestedModel.startsWith('cf:') || ALLOWED_MODELS.has(requestedModel);
  const requestedTier = (
    String(body.tier || '').trim().toLowerCase() === 'pro' ||
    requestedModel === 'openrouter:pro' ||
    requestedModel === 'server:pro'
  ) ? 'pro' : 'standard';
  const parsedMarkup = parseDataUrl(body.markup);
  const markupDataUrl = parsedMarkup ? `data:${parsedMarkup.mime};base64,${parsedMarkup.data}` : '';
  const openrouterOpts = { tier: requestedTier, isEdit, preserveMode, markupDataUrl, aspectW, aspectH };

  let openrouterAttempted = false;
  let openrouterErr = '';

  // Priority 1: OpenRouter Unified Flagship Engine (GPT-Image 2.6 Sunburst + Nano Banana 3 fallback)
  // Skipped strictly when freeOnly is requested so ZERO paid credits can ever be spent!
  const shouldUseOpenRouterPrimary = !freeOnly && Boolean(openrouterApiKey) && (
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
        model: firstOk.model || 'openai/gpt-image-2.6-sunburst',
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
  if (!freeOnly && openaiApiKey && (requestedModel === 'openai' || primaryPref === 'openai')) {
    const oaRes = await Promise.allSettled(
      prompts.map((p) => generateViaOpenAiServer(openaiApiKey, p, dims, refs, isEdit, preserveMode))
    );
    const oaImages = oaRes.filter((x) => x.status === 'fulfilled').map((x) => x.value.dataUrl);
    if (oaImages.length) {
      const oaModel = oaRes.find((x) => x.status === 'fulfilled')?.value?.model || 'gpt-image-2.6-sunburst';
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

  let activeModel = freeOnly
    ? '@cf/black-forest-labs/flux-2-klein-4b'
    : resolveModel(requestedModel.replace(/^cf:/, ''));
  let fallbackUsed = false;
  let results = [];

  if (accountId && apiToken) {
    results = await Promise.allSettled(
      prompts.map((p) => generateOne(accountId, apiToken, activeModel, p, dims, refs))
    );

    const chain = (freeOnly && refs.length > 0)
      ? ['@cf/black-forest-labs/flux-2-klein-4b']
      : FALLBACK_CHAIN;

    for (const candidate of chain) {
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
      freeEdit: freeOnly,
      costUsd: 0,
      fallbackUsed: fallbackUsed || openrouterAttempted,
      enhanced: Boolean(enhancedResult),
      durationMs: Date.now() - startedAt,
    });
  }

  const cfErrMsg = results.find((x) => x.status === 'rejected')?.reason?.message || openrouterErr || 'خادم التصميم غير مهيأ حالياً.';

  // Strict zero-cost guarantee: NEVER fall back to paid OpenRouter/OpenAI when freeOnly is enabled!
  if (freeOnly) {
    return res.status(isQuotaOrModelError(cfErrMsg) ? 429 : 502).json({
      error: `لم يُخصم أي رصيد من OpenRouter ✓ — ${cfErrMsg} يمكنك استخدام «المحرر المجاني (فوتوشوب مصغّر ∞)» للتعديل فوراً بلا أي تكلفة، أو اختيار «تعديل احترافي GPT-Image».`,
      freeEdit: true,
      quotaExhausted: isQuotaOrModelError(cfErrMsg),
      prompts,
      reply,
      enhanced: Boolean(enhancedResult),
    });
  }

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
        model: firstOk.model || 'openai/gpt-image-2.6-sunburst',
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
