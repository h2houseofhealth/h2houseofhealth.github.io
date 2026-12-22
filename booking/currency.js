'use strict';

// Currency helpers for the INR / multi-currency display & INR/USD Razorpay toggle.
// All prices are stored in INR paise. Live FX rates are fetched from open.er-api.com
// with an in-memory cache (4-hour TTL) and fall back to env vars or FALLBACK_RATES.

const DEFAULT_CURRENCY = 'INR';
const SUPPORTED_CURRENCIES = ['INR', 'USD', 'EUR', 'AED', 'GBP', 'SGD', 'AUD'];
const FALLBACK_RATES = {
  INR: 1,
  USD: 92.5,
  EUR: 100,
  AED: 25.2,
  GBP: 118,
  SGD: 71,
  AUD: 60,
};

const FX_API_URL = 'https://open.er-api.com/v6/latest/INR';
const FX_CACHE_TTL_MS = 4 * 60 * 60 * 1000;
const FX_FETCH_TIMEOUT_MS = 3000;

let liveFxRates = {};
let liveFxFetchedAt = 0;
let liveFxUpdatedAtUtc = null;
let liveFxInFlight = null;

async function refreshLiveFxRatesIfStale(force = false) {
  const now = Date.now();
  if (!force && liveFxFetchedAt > 0 && (now - liveFxFetchedAt) < FX_CACHE_TTL_MS && Object.keys(liveFxRates).length > 0) {
    return liveFxRates;
  }
  if (liveFxInFlight) return liveFxInFlight;

  liveFxInFlight = (async () => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FX_FETCH_TIMEOUT_MS);
      const res = await fetch(FX_API_URL, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return liveFxRates;
      const data = await res.json();
      if (data && data.result === 'success' && data.rates && typeof data.rates === 'object') {
        const nextRates = { INR: 1 };
        for (const code of SUPPORTED_CURRENCIES) {
          if (code === 'INR') continue;
          const perInr = Number(data.rates[code]);
          if (Number.isFinite(perInr) && perInr > 0) {
            nextRates[code] = Number((1 / perInr).toFixed(4));
          }
        }
        if (Object.keys(nextRates).length > 1) {
          liveFxRates = nextRates;
          liveFxFetchedAt = Date.now();
          liveFxUpdatedAtUtc = data.time_last_update_utc || new Date().toISOString();
        }
      }
    } catch {
      // Keep existing cached rates or fallback silently if FX endpoint is unreachable
    } finally {
      liveFxInFlight = null;
    }
    return liveFxRates;
  })();

  return liveFxInFlight;
}

// Warm cache non-blockingly on module load (skip in test if desired)
refreshLiveFxRatesIfStale().catch(() => {});

function getRateForCurrency(code) {
  const upper = String(code || '').trim().toUpperCase();
  if (upper === 'INR') return 1;
  const envRate = Number(process.env[`INR_PER_${upper}`]);
  if (Number.isFinite(envRate) && envRate > 0) return envRate;
  const liveRate = Number(liveFxRates[upper]);
  if (Number.isFinite(liveRate) && liveRate > 0) return liveRate;
  return FALLBACK_RATES[upper] || 1;
}

function getInrPerUsd() {
  return getRateForCurrency('USD');
}

function normalizeCurrency(value) {
  const code = String(value || '').trim().toUpperCase();
  return SUPPORTED_CURRENCIES.includes(code) ? code : DEFAULT_CURRENCY;
}

function getCurrencyConfig() {
  const rates = {};
  let hasEnvOverride = false;
  for (const code of SUPPORTED_CURRENCIES) {
    rates[code] = getRateForCurrency(code);
    if (code !== 'INR' && Number.isFinite(Number(process.env[`INR_PER_${code}`])) && Number(process.env[`INR_PER_${code}`]) > 0) {
      hasEnvOverride = true;
    }
  }
  const hasLive = Object.keys(liveFxRates).length > 1;
  return {
    defaultCurrency: DEFAULT_CURRENCY,
    supportedCurrencies: [...SUPPORTED_CURRENCIES],
    inrPerUsd: rates.USD,
    rates,
    fxSource: hasEnvOverride ? 'env' : (hasLive ? 'live' : 'fallback'),
    fxUpdatedAt: liveFxUpdatedAtUtc,
  };
}

function roundMoney(value) {
  return Math.round(value * 100) / 100;
}

// Converts an INR amount in paise into what the customer is actually charged.
//   originalInrAmount: rupees (2dp)
//   chargedAmount:     major units of the charge currency (rupees or dollars, 2dp)
//   razorpayAmount:    minor units of the charge currency (paise or cents, integer)
//   exchangeRate:      INR per 1 unit of the charge currency (1 for INR)
function convertInrPaiseToCurrency(amountInPaise, currency) {
  const paise = Math.round(Number(amountInPaise));
  if (!Number.isFinite(paise) || paise < 0) {
    throw new RangeError(`Invalid amount for currency conversion: ${amountInPaise}`);
  }

  const originalInrAmount = roundMoney(paise / 100);
  const code = normalizeCurrency(currency);

  if (code === 'USD') {
    const rate = getInrPerUsd();
    const cents = Math.round(paise / rate);
    return {
      currency: 'USD',
      exchangeRate: rate,
      originalInrAmount,
      chargedAmount: roundMoney(cents / 100),
      razorpayAmount: cents,
    };
  }

  return {
    currency: 'INR',
    exchangeRate: 1,
    originalInrAmount,
    chargedAmount: originalInrAmount,
    razorpayAmount: paise,
  };
}

module.exports = {
  convertInrPaiseToCurrency,
  normalizeCurrency,
  getCurrencyConfig,
  refreshLiveFxRatesIfStale,
};
