// Vercel Serverless Function — Password-Protected Live OpenRouter Stats & Balance
const crypto = require('crypto');

function safePasswordEquals(input, expected) {
  const a = Buffer.from(String(input || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  if (a.length !== b.length || b.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  const expectedPass = (process.env.STATS_PASSWORD || '12341234').trim();
  const providedPass = String(body.password || '').trim();
  if (!safePasswordEquals(providedPass, expectedPass)) {
    return res.status(401).json({ error: 'كلمة المرور غير صحيحة — حاول مرة أخرى.' });
  }

  const openrouterApiKey = (process.env.OPENROUTER_API_KEY || '').trim();
  const activeModel = (process.env.OPENROUTER_IMAGE_MODEL || 'openai/gpt-image-2.6-sunburst').trim();
  const fallbackModel = (process.env.OPENROUTER_FALLBACK_MODEL || 'google/gemini-nano-banana-3').trim();
  const quality = (process.env.OPENROUTER_IMAGE_QUALITY || 'high').trim();

  if (!openrouterApiKey) {
    return res.status(200).json({
      ok: true,
      connected: false,
      activeModel,
      fallbackModel,
      quality,
      message: 'مفتاح OPENROUTER_API_KEY غير مضاف على Vercel حالياً.',
    });
  }

  const headers = { Authorization: `Bearer ${openrouterApiKey}` };
  const [creditsRes, keyRes] = await Promise.allSettled([
    fetch('https://openrouter.ai/api/v1/credits', { headers, signal: AbortSignal.timeout(10000) }),
    fetch('https://openrouter.ai/api/v1/key', { headers, signal: AbortSignal.timeout(10000) }),
  ]);

  let creditsData = null;
  if (creditsRes.status === 'fulfilled' && creditsRes.value.ok) {
    const j = await creditsRes.value.json().catch(() => null);
    creditsData = j?.data || null;
  }

  let keyData = null;
  if (keyRes.status === 'fulfilled' && keyRes.value.ok) {
    const j = await keyRes.value.json().catch(() => null);
    keyData = j?.data || null;
  }

  if (!creditsData && !keyData) {
    return res.status(502).json({
      error: 'تعذر قراءة الرصيد من OpenRouter حالياً — حاول مرة أخرى بعد لحظات.',
    });
  }

  const totalCreditsUsd = Number(creditsData?.total_credits ?? 0);
  const totalUsageUsd = Number(creditsData?.total_usage ?? keyData?.usage ?? 0);
  const remainingUsd = Math.max(0, totalCreditsUsd - totalUsageUsd);
  const usageDailyUsd = Number(keyData?.usage_daily ?? 0);
  const usageWeeklyUsd = Number(keyData?.usage_weekly ?? 0);
  const usageMonthlyUsd = Number(keyData?.usage_monthly ?? 0);

  const defaultAvgCost = /flare/i.test(activeModel) && quality !== 'high' ? 0.018 : 0.042;
  const avgCostPerDesignUsd = Number(process.env.STATS_AVG_COST_USD) || defaultAvgCost;

  const estUsedDesigns = totalUsageUsd > 0 ? Math.max(1, Math.round(totalUsageUsd / avgCostPerDesignUsd)) : 0;
  const estRemainingDesigns = Math.floor(remainingUsd / avgCostPerDesignUsd);
  const estTodayDesigns = usageDailyUsd > 0 ? Math.max(1, Math.round(usageDailyUsd / avgCostPerDesignUsd)) : 0;
  const usedPct = totalCreditsUsd > 0 ? Math.min(100, Math.round((totalUsageUsd / totalCreditsUsd) * 100)) : 0;

  return res.status(200).json({
    ok: true,
    connected: true,
    activeModel,
    fallbackModel,
    quality,
    totalCreditsUsd: Number(totalCreditsUsd.toFixed(4)),
    totalUsageUsd: Number(totalUsageUsd.toFixed(4)),
    remainingUsd: Number(remainingUsd.toFixed(4)),
    usageDailyUsd: Number(usageDailyUsd.toFixed(4)),
    usageWeeklyUsd: Number(usageWeeklyUsd.toFixed(4)),
    usageMonthlyUsd: Number(usageMonthlyUsd.toFixed(4)),
    avgCostPerDesignUsd,
    estUsedDesigns,
    estRemainingDesigns,
    estTodayDesigns,
    usedPct,
    fetchedAt: Date.now(),
  });
};
