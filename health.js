const MODELS = [
  {
    id: '@cf/black-forest-labs/flux-2-klein-9b',
    key: 'klein-9b',
    label: 'FLUX.2 [klein] 9B',
    badge: 'موصى به — جودة عالية',
    freeHint: '~7 صور/يوم مجاناً (دقة أعلى وتفاصيل أدق)',
  },
  {
    id: '@cf/black-forest-labs/flux-2-klein-4b',
    key: 'klein-4b',
    label: 'FLUX.2 [klein] 4B',
    badge: 'الأسرع — رصيد كبير',
    freeHint: '~95 صورة/يوم مجاناً (مثالي للتجارب السريعة)',
  },
  {
    id: '@cf/black-forest-labs/flux-2-dev',
    key: 'dev',
    label: 'FLUX.2 [dev] 32B',
    badge: 'الاحترافي الأعلى',
    freeHint: '~3–5 صور/يوم مجاناً (أعلى واقعية + دعم نصوص متعددة اللغات)',
  },
];

const DEFAULT_MODEL = (
  process.env.CF_IMAGE_MODEL || '@cf/black-forest-labs/flux-2-klein-9b'
).trim();

module.exports = (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const hasAccountId = Boolean((process.env.CF_ACCOUNT_ID || '').trim());
  const hasApiToken = Boolean((process.env.CF_API_TOKEN || '').trim());
  const hasGemini = Boolean((process.env.GEMINI_API_KEY || '').trim());
  const ready = hasAccountId && hasApiToken;

  res.status(200).json({
    ok: true,
    ready,
    provider: 'cloudflare',
    cloudflare: {
      accountId: hasAccountId,
      apiToken: hasApiToken,
    },
    gemini: hasGemini,
    model: DEFAULT_MODEL,
    models: MODELS,
  });
};
