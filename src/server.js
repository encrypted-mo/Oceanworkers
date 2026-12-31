'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const { loadConfig } = require('./config');
const { openStore } = require('./store');
const { validateInitData } = require('./telegram');
const { buildWallLink, safeEqual, formatAmount } = require('./moonetix');
const { handlePostback } = require('./postback');
const { handleUpdate } = require('./bot');
const { parseAmount, cleanText, MICRO } = require('./economy');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8']
};

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://telegram.org",
  "style-src 'self'",
  "img-src 'self' data: https:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'self' https://web.telegram.org"
].join('; ');

function createApp({ config, store, log = defaultLog }) {
  return http.createServer(async (req, res) => {
    try {
      await route(req, res, { config, store, log });
    } catch (error) {
      log('request error', { error: error.message });

      if (error.statusCode) {
        return send(res, error.statusCode, {
          error: error.message
        });
      }

      send(res, 500, { error: 'server_error' });
    }
  });
}

async function route(req, res, ctx) {
  const url = new URL(req.url, 'http://localhost');
  const { config, store, log } = ctx;

  if (req.method === 'GET' && STATIC[url.pathname]) {
    const [file, type] = STATIC[url.pathname];

    const content = fs.readFileSync(
      path.join(PUBLIC_DIR, file)
    );

    res.writeHead(200, {
      'Content-Type': type,
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-cache'
    });

    return res.end(content);
  }

  if (!config || !store) {
    return send(res, 503, {
      error: 'server_not_configured'
    });
  }

  if (
    req.method === 'GET' &&
    url.pathname === '/moonetix/postback'
  ) {
    if (!config.moonetix.enabled) {
      return send(res, 503, {
        error: 'offerwall_not_configured'
      });
    }

    const result = handlePostback(
      url.searchParams,
      {
        postbackKey: config.moonetix.postbackKey,
        store,
        log
      }
    );

    res.writeHead(result.code, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store'
    });

    return res.end(result.body);
  }

  if (
    req.method === 'POST' &&
    url.pathname === '/telegram/webhook'
  ) {
    const given =
      req.headers['x-telegram-bot-api-secret-token'] || '';

    if (!safeEqual(given, config.webhookSecret)) {
      return send(res, 401, { error: 'unauthorized' });
    }

    const update = await readJson(req);

    const result = handleUpdate(update, {
      config,
      store
    });

    return send(res, 200, result || {});
  }

  if (req.method !== 'POST' || !url.pathname.startsWith('/api/')) {
    return send(res, 404, { error: 'not_found' });
  }

  const body = await readJson(req);

  const launch = validateInitData(
    body.initData,
    config.botToken,
    { maxAgeSeconds: config.initDataMaxAge }
  );

  if (!launch) {
    return send(res, 403, {
      error: 'invalid_init_data'
    });
  }

  const tgUser = launch.user;

  const account = store.findOrCreateByTelegramId(
    tgUser.id,
    tgUser
  );

  const accountId = account.id;

  const isAdmin = config.adminTelegramIds.includes(
    String(tgUser.id)
  );

  if (launch.startParam) {
    const match = /^ref_(\d+)$/.exec(launch.startParam);

    if (match) {
      const referrer = store.getAccount(Number(match[1]));

      if (referrer) {
        store.registerReferral(referrer.id, accountId);
      }
    }
  }

  if (url.pathname === '/api/session') {
    const wallet = store.getWallet(accountId);

    return send(res, 200, {
      id: accountId,
      name: account.first_name || tgUser.first_name || '',
      username: account.username || tgUser.username || '',
      balance: formatAmount(wallet.balanceMicro),
      balanceMicro: wallet.balanceMicro,
      totalEarned: formatAmount(wallet.totalEarnedMicro),
      currency: 'Pearls',
      usdValue: wallet.balanceMicro / (MICRO * 100),
      ageConfirmed: Boolean(account.age_confirmed_at),
      level: wallet.level,
      experience: wallet.experience,
      oxygen: wallet.oxygen,
      isAdmin,
      offerwallEnabled: config.moonetix.enabled
    });
  }

  if (url.pathname === '/api/confirm-age') {
    if (body.confirm !== true) {
      return send(res, 400, {
        error: 'confirm_required'
      });
    }

    store.confirmAge(accountId);

    return send(res, 200, {
      success: true
    });
  }

  if (url.pathname === '/api/tasks') {
    const tasks = store.listTasks();

    return send(res, 200, {
      tasks: tasks.map(task => ({
        id: task.id,
        title: task.title,
        description: task.description,
        category: task.category,
        type: task.type,
        reward: formatAmount(task.reward_micro),
        rewardMicro: task.reward_micro,
        instructions: task.instructions,
        proofType: task.proof_type,
        externalUrl: task.external_url,
        claimedCount: task.claimed_count,
        capacity: task.capacity
      }))
    });
  }

  if (url.pathname === '/api/task/claim') {
    if (!account.age_confirmed_at) {
      return send(res, 403, {
        error: 'age_not_confirmed'
      });
    }

    const taskId = Number(body.taskId);

    if (!Number.isSafeInteger(taskId) || taskId < 1) {
      return send(res, 400, {
        error: 'invalid_task'
      });
    }

    const result = store.claimTask(taskId, accountId);

    if (result.error) {
      return send(res, 409, result);
    }

    return send(res, 200, {
      success: true,
      claim: result.claim
    });
  }

  if (url.pathname === '/api/task/submit') {
    const claimId = Number(body.claimId);
    const proof = cleanText(body.proof, 2000);

    if (!Number.isSafeInteger(claimId) || claimId < 1 || !proof) {
      return send(res, 400, {
        error: 'invalid_submission'
      });
    }

    const result = store.submitTask({
      claimId,
      accountId,
      proof
    });

    if (result.error) {
      return send(res, 409, result);
    }

    return send(res, 200, {
      success: true,
      submissionId: result.submissionId,
      status: 'pending'
    });
  }

  if (url.pathname === '/api/wallet') {
    const wallet = store.getWallet(accountId);
    const ledger = store.getLedger(accountId);

    return send(res, 200, {
      balance: formatAmount(wallet.balanceMicro),
      balanceMicro: wallet.balanceMicro,
      totalEarned: formatAmount(wallet.totalEarnedMicro),
      usdValue: wallet.balanceMicro / (MICRO * 100),
      transactions: ledger.map(item => ({
        id: item.id,
        type: item.type,
        amount: formatAmount(item.amount_micro),
        amountMicro: item.amount_micro,
        description: item.description,
        date: item.created_at
      }))
    });
  }

  if (url.pathname === '/api/check-in') {
    const date = new Date().toISOString().slice(0, 10);

    const result = store.dailyCheckin(
      accountId,
      config.checkinReward,
      date
    );

    if (result.error) {
      return send(res, 409, result);
    }

    return send(res, 200, {
      success: true,
      reward: config.checkinReward
    });
  }

  if (url.pathname === '/api/referrals') {
    const stats = store.getReferralStats(accountId);

    return send(res, 200, {
      link: `https://t.me/${cleanText(process.env.BOT_USERNAME, 64)}?start=ref_${accountId}`,
      total: stats.total,
      referrals: stats.referrals.map(referral => ({
        name: referral.first_name || referral.username || 'Oceanworker',
        status: referral.status,
        date: referral.created_at
      }))
    });
  }

  if (url.pathname === '/api/withdraw') {
    if (!account.age_confirmed_at) {
      return send(res, 403, {
        error: 'age_not_confirmed'
      });
    }

    const amountMicro = parseAmount(body.amount);

    const network = cleanText(body.network, 20).toUpperCase();
    const address = cleanText(body.address, 150);

    const supportedNetworks = ['BEP20', 'TRC20'];

    if (
      amountMicro === null ||
      amountMicro < config.minimumWithdrawal * MICRO ||
      !supportedNetworks.includes(network) ||
      address.length < 10
    ) {
      return send(res, 400, {
        error: 'invalid_withdrawal'
      });
    }

    const result = store.requestWithdrawal({
      accountId,
      amountMicro,
      network,
      address
    });

    if (result.error) {
      return send(res, 409, result);
    }

    return send(res, 200, {
      success: true,
      withdrawalId: result.withdrawalId,
      status: 'pending'
    });
  }

  if (url.pathname.startsWith('/api/admin/')) {
    if (!isAdmin) {
      return send(res, 403, {
        error: 'admin_only'
      });
    }

    if (url.pathname === '/api/admin/tasks') {
      const title = cleanText(body.title, 120);
      const description = cleanText(body.description, 1000);
      const category = cleanText(body.category || 'general', 40);
      const rewardMicro = parseAmount(body.reward);

      if (!title || !description || rewardMicro === null || rewardMicro <= 0) {
        return send(res, 400, {
          error: 'invalid_task'
        });
      }

      const task = store.createTask({
        title,
        description,
        category,
        type: body.type === 'oyster' ? 'oyster' : 'standard',
        rewardMicro,
        instructions: cleanText(body.instructions, 2000),
        proofType: cleanText(body.proofType || 'text', 30),
        externalUrl: cleanText(body.externalUrl, 500),
        capacity: body.capacity ? Number(body.capacity) : null,
        startsAt: body.startsAt || null,
        endsAt: body.endsAt || null
      });

      return send(res, 201, {
        success: true,
        taskId: task.id
      });
    }

    if (url.pathname === '/api/admin/submissions') {
      return send(res, 200, {
        submissions: store.getPendingSubmissions()
      });
    }

    if (url.pathname === '/api/admin/submissions/review') {
      const submissionId = Number(body.submissionId);

      const result = store.reviewSubmission({
        submissionId,
        approved: body.decision === 'approve',
        adminId: tgUser.id,
        note: cleanText(body.note, 500)
      });

      if (result.error) {
        return send(res, 409, result);
      }

      return send(res, 200, {
        success: true,
        status: result.status
      });
    }

    if (url.pathname === '/api/admin/withdrawals') {
      return send(res, 200, {
        withdrawals: store.getPendingWithdrawals()
      });
    }

    if (url.pathname === '/api/admin/withdrawals/review') {
      const result = store.reviewWithdrawal({
        withdrawalId: Number(body.withdrawalId),
        status: body.decision,
        transactionReference: cleanText(body.transactionReference, 200),
        adminNote: cleanText(body.note, 500)
      });

      if (result.error) {
        return send(res, 409, result);
      }

      return send(res, 200, {
        success: true,
        status: result.status
      });
    }
  }

  if (url.pathname === '/api/offerwall-link') {
    if (!config.moonetix.enabled) {
      return send(res, 503, {
        error: 'offerwall_not_configured'
      });
    }

    if (!account.age_confirmed_at) {
      return send(res, 403, {
        error: 'age_not_confirmed'
      });
    }

    const link = buildWallLink({
      appId: config.moonetix.appId,
      linkSalt: config.moonetix.linkSalt,
      userId: String(accountId),
      subs: { sub1: 'oceanworkers' }
    });

    return send(res, 200, { url: link });
  }

  return send(res, 404, {
    error: 'not_found'
  });
}

function send(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });

  res.end(JSON.stringify(data));
}

function readJson(req, limit = 16384) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];

    req.on('data', chunk => {
      size += chunk.length;

      if (size > limit) {
        reject(Object.assign(
          new Error('body_too_large'),
          { statusCode: 413 }
        ));

        req.destroy();
        return;
      }

      chunks.push(chunk);
    });

    req.on('end', () => {
      try {
        const parsed = JSON.parse(
          Buffer.concat(chunks).toString('utf8') || '{}'
        );

        resolve(
          parsed && typeof parsed === 'object'
            ? parsed
            : {}
        );
      } catch {
        reject(Object.assign(
          new Error('invalid_json'),
          { statusCode: 400 }
        ));
      }
    });

    req.on('error', reject);
  });
}

function defaultLog(message, data) {
  console.log(
    new Date().toISOString(),
    message,
    data ? JSON.stringify(data) : ''
  );
}

if (require.main === module) {
  let config;

  try {
    config = loadConfig();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  const store = openStore(config.databasePath);

  createApp({ config, store }).listen(
    config.port,
    () => {
      console.log(
        `Oceanworkers listening on port ${config.port}`
      );

      console.log(
        `Moonetix: ${config.moonetix.enabled ? 'enabled' : 'disabled'}`
      );
    }
  );
}

module.exports = {
  createApp,
  route
};
