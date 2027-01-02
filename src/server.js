'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const { loadConfig } = require('./config');
const { openStore } = require('./store');
const {
  createPostgresPool,
  checkPostgres
} = require('./postgres');
const {
  createMarketplaceStore
} = require('./marketplace-store');
const { validateInitData } = require('./telegram');
const {
  buildWallLink,
  safeEqual,
  formatAmount
} = require('./moonetix');
const { handlePostback } = require('./postback');
const { handleUpdate } = require('./bot');
const { parseAmount, cleanText, MICRO } = require('./economy');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const STATIC = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/reef-3d.js': ['reef-3d.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/ocean-design.css': ['ocean-design.css', 'text/css; charset=utf-8']
};

const CSP = [
  "default-src 'self'",
  "script-src 'self' https://telegram.org https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "connect-src 'self' https://cdn.jsdelivr.net",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'self' https://web.telegram.org"
].join('; ');

function createApp({ config, store, log = defaultLog }) {
  return http.createServer(async (req, res) => {
    try {
      await route(req, res, { config, store, log });
    } catch (error) {
      log('request error', {
        error: error.message
      });

      if (!res.headersSent) {
        send(res, error.statusCode || 500, {
          error: error.statusCode
            ? error.message
            : 'server_error'
        });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });
}

async function route(req, res, ctx) {
  const url = new URL(req.url, 'http://localhost');
  const { config, store, log } = ctx;

  if (req.method === 'GET' && STATIC[url.pathname]) {
    const [file, type] = STATIC[url.pathname];
    const filePath = path.join(PUBLIC_DIR, file);

    if (!fs.existsSync(filePath)) {
      return send(res, 404, {
        error: 'file_not_found'
      });
    }

    const content = fs.readFileSync(filePath);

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

    const result = await handlePostback(url.searchParams, {
      postbackKey: config.moonetix.postbackKey,
      store,
      log
    });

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
      return send(res, 401, {
        error: 'unauthorized'
      });
    }

    const update = await readJson(req);

    const result = await handleUpdate(update, {
      config,
      store
    });

    return send(res, 200, result || {});
  }

  if (
    req.method !== 'POST' ||
    !url.pathname.startsWith('/api/')
  ) {
    return send(res, 404, {
      error: 'not_found'
    });
  }

  const body = await readJson(req);

  const launch = validateInitData(
    body.initData,
    config.botToken,
    {
      maxAgeSeconds: config.initDataMaxAge
    }
  );

  if (!launch) {
    return send(res, 403, {
      error: 'invalid_init_data'
    });
  }

  const tgUser = launch.user;

  const account = await store.findOrCreateByTelegramId(
    tgUser.id,
    tgUser
  );

  if (!account) {
    return send(res, 500, {
      error: 'account_unavailable'
    });
  }

  const accountId = Number(account.id);

  if (!Number.isSafeInteger(accountId) || accountId < 1) {
    throw new Error('Invalid internal account ID');
  }

  const isAdmin = config.adminTelegramIds.includes(
    String(tgUser.id)
  );

  if (launch.startParam) {
    const match = /^ref_(\d+)$/.exec(launch.startParam);

    if (match) {
      const referrer = await store.getAccount(match[1]);

      if (referrer) {
        await store.registerReferral(
          referrer.id,
          accountId
        );
      }
    }
  }

  if (url.pathname === '/api/session') {
    const wallet = await store.getWallet(accountId);

    if (!wallet) {
      return send(res, 404, {
        error: 'wallet_not_found'
      });
    }

    return send(res, 200, {
      id: accountId,
      name: account.first_name || tgUser.first_name || '',
      username: account.username || tgUser.username || '',
      balance: formatAmount(wallet.balanceMicro),
      balanceMicro: wallet.balanceMicro,
      totalEarned: formatAmount(wallet.totalEarnedMicro),
      pending: formatAmount(wallet.pendingMicro || 0),
      pendingMicro: wallet.pendingMicro || 0,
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

    await store.confirmAge(accountId);

    return send(res, 200, {
      success: true
    });
  }

  if (url.pathname === '/api/tasks') {
    const tasks = await store.listTasks();

    return send(res, 200, {
      tasks: tasks.map(task => ({
        id: task.id,
        title: task.title,
        description: task.description,
        category: task.category,
        type: task.type,
        reward: formatAmount(task.reward_micro),
        rewardMicro: Number(task.reward_micro),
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

    const result = await store.claimTask(
      taskId,
      accountId
    );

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

    if (
      !Number.isSafeInteger(claimId) ||
      claimId < 1 ||
      !proof
    ) {
      return send(res, 400, {
        error: 'invalid_submission'
      });
    }

    const result = await store.submitTask({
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
    const wallet = await store.getWallet(accountId);
    const ledger = await store.getLedger(accountId);

    if (!wallet) {
      return send(res, 404, {
        error: 'wallet_not_found'
      });
    }

    return send(res, 200, {
      balance: formatAmount(wallet.balanceMicro),
      balanceMicro: wallet.balanceMicro,
      totalEarned: formatAmount(wallet.totalEarnedMicro),
      pending: formatAmount(wallet.pendingMicro || 0),
      pendingMicro: wallet.pendingMicro || 0,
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

    const result = await store.dailyCheckin(
      accountId,
      config.checkinReward,
      date
    );

    if (result.error) {
      return send(res, 409, result);
    }

    return send(res, 200, {
      success: true,
      reward: Number(result.rewardMicro || 0) / MICRO,
      experienceAwarded: result.experienceAwarded || 0
    });
  }

  if (url.pathname === '/api/referrals') {
    const stats = await store.getReferralStats(accountId);

    const link = config.botUsername
      ? `https://t.me/${config.botUsername}?start=ref_${accountId}`
      : '';

    return send(res, 200, {
      link,
      total: stats.total,
      referrals: stats.referrals.map(referral => ({
        name:
          referral.first_name ||
          referral.username ||
          'Oceanworker',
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

    const validAddress =
      network === 'BEP20'
        ? /^0x[a-fA-F0-9]{40}$/.test(address)
        : network === 'TRC20'
          ? /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address)
          : false;

    if (
      amountMicro === null ||
      amountMicro < config.minimumWithdrawal * MICRO ||
      !validAddress
    ) {
      return send(res, 400, {
        error: 'invalid_withdrawal'
      });
    }

    const result = await store.requestWithdrawal({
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
      const category = cleanText(
        body.category || 'general',
        40
      );
      const instructions = cleanText(body.instructions, 2000);
      const proofType = cleanText(
        body.proofType || 'text',
        30
      );
      const type =
        body.type === 'oyster' ? 'oyster' : 'standard';
      const rewardMicro = parseAmount(body.reward);

      const capacity =
        body.capacity === null || body.capacity === ''
          ? null
          : Number(body.capacity);

      let externalUrl = '';

      if (body.externalUrl) {
        try {
          const parsed = new URL(body.externalUrl);

          if (!['https:', 'http:'].includes(parsed.protocol)) {
            throw new Error('invalid_url');
          }

          externalUrl = parsed.toString();
        } catch {
          return send(res, 400, {
            error: 'invalid_external_url'
          });
        }
      }

      if (
        !title ||
        !description ||
        rewardMicro === null ||
        rewardMicro <= 0 ||
        !['text', 'url'].includes(proofType) ||
        (
          capacity !== null &&
          (!Number.isSafeInteger(capacity) || capacity < 1)
        )
      ) {
        return send(res, 400, {
          error: 'invalid_task'
        });
      }

      if (typeof store.createTask !== 'function') {
        return send(res, 409, {
          error: 'task_creation_requires_funded_campaign'
        });
      }

      const task = await store.createTask({
        title,
        description,
        category,
        type,
        rewardMicro,
        instructions,
        proofType,
        externalUrl: externalUrl || null,
        capacity
      });

      return send(res, 201, {
        success: true,
        taskId: task.id
      });
    }

    if (url.pathname === '/api/admin/submissions') {
      return send(res, 200, {
        submissions: await store.getPendingSubmissions()
      });
    }

    if (url.pathname === '/api/admin/submissions/review') {
      const submissionId = Number(body.submissionId);

      if (
        !Number.isSafeInteger(submissionId) ||
        submissionId < 1 ||
        !['approve', 'reject'].includes(body.decision)
      ) {
        return send(res, 400, {
          error: 'invalid_review'
        });
      }

      const result = await store.reviewSubmission({
        submissionId,
        approved: body.decision === 'approve',
        adminId: accountId,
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
        withdrawals: await store.getPendingWithdrawals()
      });
    }

    if (url.pathname === '/api/admin/withdrawals/review') {
      if (
        !Number.isSafeInteger(Number(body.withdrawalId)) ||
        !['paid', 'rejected'].includes(body.decision)
      ) {
        return send(res, 400, {
          error: 'invalid_withdrawal_review'
        });
      }

      const result = await store.reviewWithdrawal({
        withdrawalId: Number(body.withdrawalId),
        status: body.decision,
        transactionReference: cleanText(
          body.transactionReference,
          200
        ),
        adminNote: cleanText(body.note, 500),
        adminId: accountId
      });

      if (result.error) {
        return send(res, 409, result);
      }

      return send(res, 200, {
        success: true,
        status: result.status
      });
    }

    return send(res, 404, {
      error: 'admin_route_not_found'
    });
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
      subs: {
        sub1: 'oceanworkers'
      }
    });

    return send(res, 200, {
      url: link
    });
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
    let finished = false;

    function fail(error) {
      if (finished) return;
      finished = true;
      reject(error);
    }

    req.on('data', chunk => {
      if (finished) return;

      size += chunk.length;

      if (size > limit) {
        fail(Object.assign(
          new Error('body_too_large'),
          { statusCode: 413 }
        ));

        req.resume();
        return;
      }

      chunks.push(chunk);
    });

    req.on('end', () => {
      if (finished) return;

      try {
        const parsed = JSON.parse(
          Buffer.concat(chunks).toString('utf8') || '{}'
        );

        if (
          !parsed ||
          typeof parsed !== 'object' ||
          Array.isArray(parsed)
        ) {
          throw new Error('invalid_json');
        }

        finished = true;
        resolve(parsed);
      } catch {
        fail(Object.assign(
          new Error('invalid_json'),
          { statusCode: 400 }
        ));
      }
    });

    req.on('error', fail);
  });
}

function defaultLog(message, data) {
  console.log(
    new Date().toISOString(),
    message,
    data ? JSON.stringify(data) : ''
  );
}

async function startServer() {
  const config = loadConfig();
  let store;

  try {
    if (config.postgres.enabled) {
      const pool = createPostgresPool(config.postgres);

      try {
        const database = await checkPostgres(pool);

        store = createMarketplaceStore(pool);

        console.log(
          `[oceanworkers] PostgreSQL connected: ${database.database}`
        );
      } catch (error) {
        await pool.end();
        throw error;
      }
    } else {
      store = openStore(config.databasePath);
      console.log('[oceanworkers] SQLite storage enabled');
    }
  } catch (error) {
    console.error(
      'Oceanworkers database error:',
      error.message
    );
    process.exitCode = 1;
    return;
  }

  const server = createApp({
    config,
    store
  });

  server.on('error', async error => {
    console.error(
      'Oceanworkers server error:',
      error.message
    );

    if (store && typeof store.close === 'function') {
      try {
        await Promise.resolve(store.close());
      } catch (closeError) {
        console.error(
          'Database shutdown error:',
          closeError.message
        );
      }
    }

    process.exitCode = 1;
  });

  server.listen(config.port, () => {
    console.log(
      `Oceanworkers listening on port ${config.port}`
    );

    console.log(
      `Storage: ${config.postgres.enabled ? 'PostgreSQL' : 'SQLite'}`
    );

    console.log(
      `Moonetix: ${config.moonetix.enabled ? 'enabled' : 'disabled'}`
    );
  });

  let shuttingDown = false;

  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log(`Oceanworkers shutting down (${signal})`);

    server.close(async () => {
      try {
        if (store && typeof store.close === 'function') {
          await Promise.resolve(store.close());
        }
      } catch (error) {
        console.error(
          'Database shutdown error:',
          error.message
        );
      }

      process.exit(0);
    });
  }

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

if (require.main === module) {
  startServer().catch(error => {
    console.error(
      'Oceanworkers startup error:',
      error.message
    );
    process.exitCode = 1;
  });
}

module.exports = {
  createApp,
  route,
  readJson,
  startServer
};
