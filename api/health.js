const MODELS = [
  {
    id: '@cf/black-forest-labs/flux-2-klein-4b',
    key: 'klein-4b',
    label: 'FLUX.2 [klein] 4B',
    badge: 'الأسرع • رصيد كبير',
    freeHint: '~95 صورة/يوم مجاناً + دعم صور مرجعية',
  },
  {
    id: '@cf/black-forest-labs/flux-1-schnell',
    key: 'schnell',
    label: 'FLUX.1 [schnell]',
    badge: 'الأوفر للرصيد',
    freeHint: '~170+ صورة/يوم مجاناً (سرعة فائقة)',
  },
  {
    id: '@cf/black-forest-labs/flux-2-klein-9b',
    key: 'klein-9b',
    label: 'FLUX.2 [klein] 9B',
    badge: 'جودة عالية',
    freeHint: '~7 صور/يوم مجاناً أو بدون حد على Workers Paid',
  },
  {
    id: '@cf/black-forest-labs/flux-2-dev',
    key: 'dev',
    label: 'FLUX.2 [dev] 32B',
    badge: 'الاحترافي 32B',
    freeHint: 'أعلى واقعية + دعم نصوص متعددة اللغات',
  },
];

const DEFAULT_MODEL = (
  process.env.CF_IMAGE_MODEL || '@cf/black-forest-labs/flux-2-klein-4b'
).trim();

module.exports = (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const hasAccountId = Boolean((process.env.CF_ACCOUNT_ID || '').trim());
  const hasApiToken = Boolean((process.env.CF_API_TOKEN || '').trim());
  const hasGemini = Boolean((process.env.GEMINI_API_KEY || '').trim());
  const hasOpenAi = Boolean((process.env.OPENAI_API_KEY || '').trim());
  const hasOpenRouter = Boolean((process.env.OPENROUTER_API_KEY || '').trim());
  const primaryPref = (process.env.PRIMARY_PROVIDER || '').trim().toLowerCase();

  let provider = 'cloudflare';
  if (hasOpenRouter && primaryPref !== 'cloudflare' && primaryPref !== 'openai') {
    provider = 'openrouter';
  } else if (hasOpenAi && (primaryPref === 'openai' || (!hasAccountId && !hasApiToken))) {
    provider = 'openai';
  }

  const ready = hasOpenRouter || hasOpenAi || (hasAccountId && hasApiToken) || hasGemini;

  res.status(200).json({
    ok: true,
    ready,
    provider,
    flagshipReady: hasOpenRouter || hasOpenAi,
    supportsEnhanceOnly: true,
    openrouter: hasOpenRouter,
    openrouterModel: (process.env.OPENROUTER_IMAGE_MODEL || 'openai/gpt-image-2.6-sunburst').trim(),
    openrouterProModel: (process.env.OPENROUTER_PRO_MODEL || 'openai/gpt-image-2.6-sunburst').trim(),
    openrouterFallbackModel: (process.env.OPENROUTER_FALLBACK_MODEL || 'google/gemini-nano-banana-3').trim(),
    cloudflare: {
      accountId: hasAccountId,
      apiToken: hasApiToken,
    },
    gemini: hasGemini,
    geminiImageFallback: hasGemini,
    openai: hasOpenAi,
    model: DEFAULT_MODEL,
    models: MODELS,
  });
};
