// Vercel Serverless Function — يولّد 3 تصاميم عبر Hugging Face Router
// المفتاح يُقرأ من متغير البيئة HF_TOKEN ولا يظهر للمتصفح أبداً.

const HF_MODEL = process.env.HF_IMAGE_MODEL || 'black-forest-labs/FLUX.1-schnell';

const RATIOS = {
  '1080 × 1080': { width: 1024, height: 1024 },
  '1080 × 1350': { width: 896, height: 1152 },
  '1920 × 1080': { width: 1280, height: 720 },
  '1080 × 1920': { width: 720, height: 1280 },
};

const STYLES = {
  'احترافي ملوّن': 'professional commercial advertising design, rich vibrant color palette, clean balanced layout',
  'فاخر وهادئ': 'premium luxury aesthetic, calm muted palette with gold or deep navy accents, generous white space',
  'جريء وحيوي': 'bold energetic poster design, high-contrast saturated colors, dynamic diagonal composition',
  'بسيط وحديث': 'minimal modern design, flat clean shapes, limited color palette, contemporary typography feel',
};

const DIRECTIONS = [
  'Direction A: product/service photography as the hero, centered, with a short headline above it.',
  'Direction B: split layout, large headline area on one side and a realistic scene of the service on the other.',
  'Direction C: lifestyle scene with real-looking workers/customers and the printed products, headline overlaid in a clear area.',
];

function buildPrompt({ prompt, style, platform, size }, direction) {
  return [
    'Design a professional marketing banner / advertisement image.',
    `Brief: ${prompt}`,
    `Style: ${STYLES[style] || STYLES['احترافي ملوّن']}.`,
    platform ? `Platforms: ${platform}.` : '',
    `Size: ${size}.`,
    direction,
    'Sharp high-resolution commercial graphic, no watermarks, no distorted hands or faces.',
  ].filter(Boolean).join('\n');
}

async function generateOne(token, text, dims) {
  const res = await fetch(`https://router.huggingface.co/hf-inference/models/${HF_MODEL}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      inputs: text,
      parameters: { width: dims.width, height: dims.height },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Hugging Face HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const contentType = res.headers.get('content-type') || 'image/jpeg';
  const arrayBuffer = await res.arrayBuffer();
  const base64 = Buffer.from(arrayBuffer).toString('base64');
  return `data:${contentType};base64,${base64}`;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const token = process.env.HF_TOKEN;
  if (!token) {
    return res.status(500).json({ error: 'مفتاح HF_TOKEN غير مضاف في إعدادات Vercel.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const prompt = String(body.prompt || '').trim().slice(0, 1500);
  if (!prompt) return res.status(400).json({ error: 'اكتب وصف التصميم أولاً.' });

  const size = RATIOS[body.size] ? body.size : '1080 × 1080';
  const dims = RATIOS[size];
  const input = {
    prompt,
    style: body.style,
    platform: String(body.platform || '').slice(0, 100),
    size,
  };

  const results = await Promise.allSettled(
    DIRECTIONS.map((d) => generateOne(token, buildPrompt(input, d), dims))
  );

  const images = results.filter((x) => x.status === 'fulfilled').map((x) => x.value);
  if (!images.length) {
    const msg = results.find((x) => x.status === 'rejected')?.reason?.message || 'تعذر توليد الصور';
    return res.status(502).json({ error: msg });
  }

  return res.status(200).json({ images, ratio: size });
};
