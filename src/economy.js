'use strict';

const MICRO = 1000000;
const PEARLS_PER_USD = 100;

function parseAmount(value) {
  const match = /^(0|[1-9]\d{0,11})(?:\.(\d{1,6}))?$/.exec(String(value));

  if (!match) return null;

  const whole = Number(match[1]);
  const fraction = Number((match[2] || '').padEnd(6, '0'));

  const result = whole * MICRO + fraction;

  return Number.isSafeInteger(result) ? result : null;
}

function formatAmount(value) {
  const amount = Number(value || 0);

  if (!Number.isSafeInteger(amount)) {
    throw new TypeError('Invalid amount');
  }

  const sign = amount < 0 ? '-' : '';
  const absolute = Math.abs(amount);

  const whole = Math.floor(absolute / MICRO);
  const fraction = String(absolute % MICRO)
    .padStart(6, '0')
    .replace(/0+$/, '');

  return sign + whole + (fraction ? '.' + fraction : '');
}

function pearlsToUsd(microPearls) {
  return Number(microPearls) / (MICRO * PEARLS_PER_USD);
}

function usdToPearls(microUsd) {
  if (!Number.isSafeInteger(microUsd) || microUsd < 0) {
    throw new TypeError('Invalid USD amount');
  }

  return microUsd * PEARLS_PER_USD;
}

function cleanText(value, maximum = 500) {
  return String(value == null ? '' : value)
    .trim()
    .slice(0, maximum);
}

module.exports = {
  MICRO,
  PEARLS_PER_USD,
  parseAmount,
  formatAmount,
  pearlsToUsd,
  usdToPearls,
  cleanText
};
