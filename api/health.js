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
    model: (process.env.CF_IMAGE_MODEL || '@cf/black-forest-labs/flux-2-klein-4b').trim(),
  });
};
