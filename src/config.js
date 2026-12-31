'use strict';

const path = require('node:path');
const os = require('node:os');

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

  return {
    port: Number(env.PORT || 3000),

    databasePath:
      env.DATABASE_PATH ||
      path.join(os.tmpdir(), 'oceanworkers.sqlite'),

    publicUrl: String(env.PUBLIC_URL || '').replace(/\/+$/, ''),

    botToken: env.TELEGRAM_BOT_TOKEN,

    webhookSecret: env.TELEGRAM_WEBHOOK_SECRET,

    initDataMaxAge: Number(env.INIT_DATA_MAX_AGE || 3600),

    adminTelegramIds: adminIds,

    currencyName: 'Pearls',

    pearlsPerUsd: 100,

    checkinReward: Number(env.CHECKIN_REWARD || 10),

    minimumWithdrawal: Number(env.MINIMUM_WITHDRAWAL || 500),

    moonetix: {
      enabled: Boolean(
        env.MOONETIX_APP_ID &&
        env.MOONETIX_LINK_SALT &&
        env.MOONETIX_POSTBACK_KEY
      ),

      appId: env.MOONETIX_APP_ID || '',
      linkSalt: env.MOONETIX_LINK_SALT || '',
      postbackKey: env.MOONETIX_POSTBACK_KEY || ''
    }
  };
}

module.exports = { loadConfig };
