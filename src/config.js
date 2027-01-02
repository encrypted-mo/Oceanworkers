'use strict';

const path = require('node:path');
const os = require('node:os');

function positiveNumber(value, fallback, name) {
  if (value === undefined || value === '') {
    return fallback;
  }

  const number = Number(value);

  if (!Number.isFinite(number) || number <= 0) {
    throw new Error(`Invalid ${name}`);
  }

  return number;
}

function loadConfig(env = process.env) {
  const required = [
    'TELEGRAM_BOT_TOKEN',
    'TELEGRAM_WEBHOOK_SECRET'
  ];

  const missing = required.filter(name => !env[name]);

  if (missing.length) {
    throw new Error(
      `Missing environment variables: ${missing.join(', ')}`
    );
  }

  if (!/^[A-Za-z0-9_-]{1,256}$/.test(env.TELEGRAM_WEBHOOK_SECRET)) {
    throw new Error('Invalid TELEGRAM_WEBHOOK_SECRET');
  }

  const adminIds = String(env.ADMIN_TELEGRAM_IDS || '')
    .split(',')
    .map(value => value.trim())
    .filter(value => /^\d+$/.test(value));

  const botUsername = String(env.BOT_USERNAME || '')
    .trim()
    .replace(/^@/, '');

  if (botUsername && !/^[A-Za-z0-9_]{5,32}$/.test(botUsername)) {
    throw new Error('Invalid BOT_USERNAME');
  }

  const databaseUrl = String(env.DATABASE_URL || '').trim();

  if (databaseUrl) {
    let parsedDatabaseUrl;

    try {
      parsedDatabaseUrl = new URL(databaseUrl);
    } catch {
      throw new Error('Invalid DATABASE_URL');
    }

    if (
      !['postgres:', 'postgresql:'].includes(
        parsedDatabaseUrl.protocol
      )
    ) {
      throw new Error(
        'DATABASE_URL must use postgres:// or postgresql://'
      );
    }
  }

  const postgresPoolMax = positiveNumber(
    env.PG_POOL_MAX,
    10,
    'PG_POOL_MAX'
  );

  if (
    databaseUrl &&
    (!Number.isInteger(postgresPoolMax) || postgresPoolMax > 50)
  ) {
    throw new Error(
      'PG_POOL_MAX must be an integer between 1 and 50'
    );
  }

  const postgresIdleTimeout = positiveNumber(
    env.PG_IDLE_TIMEOUT_MS,
    30000,
    'PG_IDLE_TIMEOUT_MS'
  );

  const postgresConnectionTimeout = positiveNumber(
    env.PG_CONNECT_TIMEOUT_MS,
    10000,
    'PG_CONNECT_TIMEOUT_MS'
  );

  const moonetixValues = [
    env.MOONETIX_APP_ID,
    env.MOONETIX_LINK_SALT,
    env.MOONETIX_POSTBACK_KEY
  ];

  const moonetixConfigured = moonetixValues.every(Boolean);

  const moonetixPartiallyConfigured =
    moonetixValues.some(Boolean) && !moonetixConfigured;

  if (moonetixPartiallyConfigured) {
    throw new Error(
      'Moonetix is partially configured. Set all three Moonetix variables or leave all three empty.'
    );
  }

  const publicUrl = String(env.PUBLIC_URL || '')
    .trim()
    .replace(/\/+$/, '');

  if (publicUrl) {
    let parsed;

    try {
      parsed = new URL(publicUrl);
    } catch {
      throw new Error('Invalid PUBLIC_URL');
    }

    if (parsed.protocol !== 'https:') {
      throw new Error('PUBLIC_URL must use HTTPS');
    }
  }

  return {
    port: positiveNumber(
      env.PORT,
      3000,
      'PORT'
    ),

    databasePath:
      env.DATABASE_PATH ||
      path.join(os.tmpdir(), 'oceanworkers.sqlite'),

    postgres: {
      enabled: Boolean(databaseUrl),
      connectionString: databaseUrl,
      max: postgresPoolMax,
      idleTimeoutMillis: postgresIdleTimeout,
      connectionTimeoutMillis: postgresConnectionTimeout
    },

    publicUrl,

    botToken: env.TELEGRAM_BOT_TOKEN,

    botUsername,

    webhookSecret: env.TELEGRAM_WEBHOOK_SECRET,

    initDataMaxAge: positiveNumber(
      env.INIT_DATA_MAX_AGE,
      3600,
      'INIT_DATA_MAX_AGE'
    ),

    adminTelegramIds: adminIds,

    currencyName: 'Pearls',

    pearlsPerUsd: 100,

    checkinReward: positiveNumber(
      env.CHECKIN_REWARD,
      10,
      'CHECKIN_REWARD'
    ),

    minimumWithdrawal: positiveNumber(
      env.MINIMUM_WITHDRAWAL,
      500,
      'MINIMUM_WITHDRAWAL'
    ),

    moonetix: {
      enabled: moonetixConfigured,
      appId: env.MOONETIX_APP_ID || '',
      linkSalt: env.MOONETIX_LINK_SALT || '',
      postbackKey: env.MOONETIX_POSTBACK_KEY || ''
    }
  };
}

module.exports = { loadConfig };
