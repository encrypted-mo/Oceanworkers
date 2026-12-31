'use strict';

const { DatabaseSync } = require('node:sqlite');

const MICRO = 1000000;

function openStore(databasePath) {
  const db = new DatabaseSync(databasePath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);

  function columns(table) {
    return db.prepare(`PRAGMA table_info(${table})`).all()
      .map(column => column.name);
  }

  function ensureColumn(table, name, definition) {
    if (!columns(table).includes(name)) {
      db.exec(
        `ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`
      );
    }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      telegram_id TEXT NOT NULL UNIQUE,
      username TEXT,
      first_name TEXT,
      age_confirmed_at TEXT,
      balance_micro INTEGER NOT NULL DEFAULT 0,
      total_earned_micro INTEGER NOT NULL DEFAULT 0,
      oxygen INTEGER NOT NULL DEFAULT 100,
      experience INTEGER NOT NULL DEFAULT 0,
      level INTEGER NOT NULL DEFAULT 1,
      referred_by INTEGER REFERENCES accounts(id),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'general',
      type TEXT NOT NULL DEFAULT 'standard',
      reward_micro INTEGER NOT NULL,
      instructions TEXT,
      proof_type TEXT NOT NULL DEFAULT 'text',
      external_url TEXT,
      capacity INTEGER,
      claimed_count INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      starts_at TEXT,
      ends_at TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS task_claims (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES tasks(id),
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      status TEXT NOT NULL DEFAULT 'claimed',
      claimed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(task_id, account_id)
    );

    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      claim_id INTEGER NOT NULL UNIQUE REFERENCES task_claims(id),
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      task_id INTEGER NOT NULL REFERENCES tasks(id),
      proof TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      reviewed_by TEXT,
      review_note TEXT,
      submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      reviewed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      type TEXT NOT NULL,
      amount_micro INTEGER NOT NULL,
      reference TEXT UNIQUE,
      description TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS withdrawals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      amount_micro INTEGER NOT NULL,
      network TEXT NOT NULL,
      address TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      transaction_reference TEXT,
      admin_note TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS referrals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      referrer_id INTEGER NOT NULL REFERENCES accounts(id),
      referred_id INTEGER NOT NULL UNIQUE REFERENCES accounts(id),
      reward_micro INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'registered',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS checkins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      checkin_date TEXT NOT NULL,
      reward_micro INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(account_id, checkin_date)
    );

    CREATE TABLE IF NOT EXISTS moonetix_transactions (
      transaction_id TEXT PRIMARY KEY,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      reward_micro INTEGER NOT NULL,
      status INTEGER NOT NULL CHECK(status IN (1, 2)),
      offer_name TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_active
      ON tasks(active, category);

    CREATE INDEX IF NOT EXISTS idx_claims_account
      ON task_claims(account_id, status);

    CREATE INDEX IF NOT EXISTS idx_submissions_status
      ON submissions(status);

    CREATE INDEX IF NOT EXISTS idx_ledger_account
      ON ledger(account_id, id DESC);

    CREATE INDEX IF NOT EXISTS idx_withdrawals_status
      ON withdrawals(status);

    CREATE INDEX IF NOT EXISTS idx_referrals_referrer
      ON referrals(referrer_id);
  `);

  // Upgrade older versions without deleting existing records.
  ensureColumn('accounts', 'age_confirmed_at', 'TEXT');
  ensureColumn('accounts', 'balance_micro', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('accounts', 'total_earned_micro', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('accounts', 'oxygen', 'INTEGER NOT NULL DEFAULT 100');
  ensureColumn('accounts', 'experience', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('accounts', 'level', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('accounts', 'referred_by', 'INTEGER REFERENCES accounts(id)');
  ensureColumn('accounts', 'created_at', 'TEXT');

  ensureColumn('tasks', 'category', "TEXT NOT NULL DEFAULT 'general'");
  ensureColumn('tasks', 'type', "TEXT NOT NULL DEFAULT 'standard'");
  ensureColumn('tasks', 'instructions', 'TEXT');
  ensureColumn('tasks', 'proof_type', "TEXT NOT NULL DEFAULT 'text'");
  ensureColumn('tasks', 'external_url', 'TEXT');
  ensureColumn('tasks', 'capacity', 'INTEGER');
  ensureColumn('tasks', 'claimed_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('tasks', 'active', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('tasks', 'starts_at', 'TEXT');
  ensureColumn('tasks', 'ends_at', 'TEXT');
  ensureColumn('tasks', 'created_at', 'TEXT');

  ensureColumn('task_claims', 'status', "TEXT NOT NULL DEFAULT 'claimed'");
  ensureColumn('task_claims', 'claimed_at', 'TEXT');

  ensureColumn('submissions', 'status', "TEXT NOT NULL DEFAULT 'pending'");
  ensureColumn('submissions', 'reviewed_by', 'TEXT');
  ensureColumn('submissions', 'review_note', 'TEXT');
  ensureColumn('submissions', 'submitted_at', 'TEXT');
  ensureColumn('submissions', 'reviewed_at', 'TEXT');

  ensureColumn('withdrawals', 'status', "TEXT NOT NULL DEFAULT 'pending'");
  ensureColumn('withdrawals', 'transaction_reference', 'TEXT');
  ensureColumn('withdrawals', 'admin_note', 'TEXT');
  ensureColumn('withdrawals', 'updated_at', 'TEXT');

  ensureColumn('referrals', 'reward_micro', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('referrals', 'status', "TEXT NOT NULL DEFAULT 'registered'");
  ensureColumn('referrals', 'created_at', 'TEXT');

  ensureColumn('checkins', 'created_at', 'TEXT');

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');

    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function addLedger(accountId, type, amount, reference, description) {
    db.prepare(`
      INSERT INTO ledger (
        account_id, type, amount_micro, reference, description
      )
      VALUES (?, ?, ?, ?, ?)
    `).run(
      accountId,
      type,
      amount,
      reference,
      description || null
    );
  }

  const accountById = db.prepare(
    'SELECT * FROM accounts WHERE id = ?'
  );

  const accountByTelegram = db.prepare(
    'SELECT * FROM accounts WHERE telegram_id = ?'
  );

  const taskById = db.prepare(
    'SELECT * FROM tasks WHERE id = ?'
  );

  return {
    findOrCreateByTelegramId(telegramId, profile = {}) {
      const id = String(telegramId);

      db.prepare(`
        INSERT INTO accounts (telegram_id, username, first_name)
        VALUES (?, ?, ?)
        ON CONFLICT(telegram_id) DO NOTHING
      `).run(
        id,
        profile.username || null,
        profile.first_name || null
      );

      db.prepare(`
        UPDATE accounts
        SET username = ?, first_name = ?
        WHERE telegram_id = ?
      `).run(
        profile.username || null,
        profile.first_name || null,
        id
      );

      return accountByTelegram.get(id);
    },

    getAccount(id) {
      return accountById.get(id) || null;
    },

    confirmAge(id) {
      db.prepare(`
        UPDATE accounts
        SET age_confirmed_at =
          COALESCE(age_confirmed_at, CURRENT_TIMESTAMP)
        WHERE id = ?
      `).run(id);
    },

    createTask(task) {
      const result = db.prepare(`
        INSERT INTO tasks (
          title, description, category, type,
          reward_micro, instructions, proof_type,
          external_url, capacity, starts_at, ends_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        task.title,
        task.description,
        task.category || 'general',
        task.type || 'standard',
        task.rewardMicro,
        task.instructions || null,
        task.proofType || 'text',
        task.externalUrl || null,
        task.capacity || null,
        task.startsAt || null,
        task.endsAt || null
      );

      return taskById.get(Number(result.lastInsertRowid));
    },

    listTasks() {
      return db.prepare(`
        SELECT *
        FROM tasks
        WHERE active = 1
          AND (starts_at IS NULL OR starts_at <= CURRENT_TIMESTAMP)
          AND (ends_at IS NULL OR ends_at > CURRENT_TIMESTAMP)
          AND (capacity IS NULL OR claimed_count < capacity)
        ORDER BY created_at DESC, id DESC
      `).all();
    },

    getTask(id) {
      return taskById.get(id) || null;
    },

    claimTask(taskId, accountId) {
      return transaction(() => {
        const task = taskById.get(taskId);

        if (!task || !task.active) {
          return { error: 'task_unavailable' };
        }

        if (
          task.starts_at &&
          new Date(task.starts_at).getTime() > Date.now()
        ) {
          return { error: 'task_unavailable' };
        }

        if (
          task.ends_at &&
          new Date(task.ends_at).getTime() <= Date.now()
        ) {
          return { error: 'task_unavailable' };
        }

        if (
          task.capacity !== null &&
          task.claimed_count >= task.capacity
        ) {
          return { error: 'task_full' };
        }

        const existing = db.prepare(`
          SELECT id FROM task_claims
          WHERE task_id = ? AND account_id = ?
        `).get(taskId, accountId);

        if (existing) {
          return { error: 'already_claimed' };
        }

        const result = db.prepare(`
          INSERT INTO task_claims (task_id, account_id)
          VALUES (?, ?)
        `).run(taskId, accountId);

        db.prepare(`
          UPDATE tasks
          SET claimed_count = claimed_count + 1
          WHERE id = ?
        `).run(taskId);

        return {
          claim: {
            id: Number(result.lastInsertRowid),
            taskId,
            status: 'claimed'
          }
        };
      });
    },

    submitTask({ claimId, accountId, proof }) {
      return transaction(() => {
        const claim = db.prepare(`
          SELECT *
          FROM task_claims
          WHERE id = ? AND account_id = ?
        `).get(claimId, accountId);

        if (!claim) return { error: 'claim_not_found' };

        if (claim.status !== 'claimed') {
          return { error: 'claim_not_submittable' };
        }

        const task = taskById.get(claim.task_id);

        if (!task || !task.active) {
          return { error: 'task_unavailable' };
        }

        const result = db.prepare(`
          INSERT INTO submissions (
            claim_id, account_id, task_id, proof
          )
          VALUES (?, ?, ?, ?)
        `).run(
          claimId,
          accountId,
          claim.task_id,
          proof
        );

        db.prepare(`
          UPDATE task_claims
          SET status = 'submitted'
          WHERE id = ? AND status = 'claimed'
        `).run(claimId);

        return {
          submissionId: Number(result.lastInsertRowid)
        };
      });
    },

    reviewSubmission({ submissionId, approved, adminId, note }) {
      return transaction(() => {
        const submission = db.prepare(`
          SELECT * FROM submissions WHERE id = ?
        `).get(submissionId);

        if (!submission) {
          return { error: 'submission_not_found' };
        }

        if (submission.status !== 'pending') {
          return { error: 'already_reviewed' };
        }

        const task = taskById.get(submission.task_id);

        if (!task) {
          return { error: 'task_not_found' };
        }

        const status = approved ? 'approved' : 'rejected';

        const updated = db.prepare(`
          UPDATE submissions
          SET status = ?,
              reviewed_by = ?,
              review_note = ?,
              reviewed_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'pending'
        `).run(
          status,
          String(adminId),
          note || null,
          submissionId
        );

        if (updated.changes !== 1) {
          return { error: 'already_reviewed' };
        }

        db.prepare(`
          UPDATE task_claims
          SET status = ?
          WHERE id = ?
        `).run(
          status,
          submission.claim_id
        );

        if (approved) {
          const reference = `task:${submissionId}`;

          db.prepare(`
            UPDATE accounts
            SET balance_micro = balance_micro + ?,
                total_earned_micro = total_earned_micro + ?,
                experience = experience + 10,
                level = MAX(1, CAST((experience + 10) / 100 AS INTEGER) + 1)
            WHERE id = ?
          `).run(
            task.reward_micro,
            task.reward_micro,
            submission.account_id
          );

          addLedger(
            submission.account_id,
            'task_reward',
            task.reward_micro,
            reference,
            `Completed task: ${task.title}`
          );
        }

        return { status };
      });
    },

    getPendingSubmissions() {
      return db.prepare(`
        SELECT s.*, a.telegram_id, a.username,
               a.first_name, t.title AS task_title,
               t.reward_micro
        FROM submissions s
        JOIN accounts a ON a.id = s.account_id
        JOIN tasks t ON t.id = s.task_id
        WHERE s.status = 'pending'
        ORDER BY s.submitted_at ASC
      `).all();
    },

    getWallet(accountId) {
      const account = accountById.get(accountId);

      if (!account) return null;

      const pending = db.prepare(`
        SELECT COALESCE(SUM(t.reward_micro), 0) AS amount
        FROM submissions s
        JOIN tasks t ON t.id = s.task_id
        WHERE s.account_id = ? AND s.status = 'pending'
      `).get(accountId);

      return {
        balanceMicro: account.balance_micro,
        totalEarnedMicro: account.total_earned_micro,
        pendingMicro: pending.amount,
        oxygen: account.oxygen,
        experience: account.experience,
        level: account.level
      };
    },

    getLedger(accountId, limit = 50) {
      return db.prepare(`
        SELECT *
        FROM ledger
        WHERE account_id = ?
        ORDER BY id DESC
        LIMIT ?
      `).all(
        accountId,
        Math.min(Math.max(Number(limit) || 50, 1), 100)
      );
    },

    requestWithdrawal({ accountId, amountMicro, network, address }) {
      return transaction(() => {
        if (
          !Number.isSafeInteger(amountMicro) ||
          amountMicro <= 0
        ) {
          return { error: 'invalid_amount' };
        }

        const debit = db.prepare(`
          UPDATE accounts
          SET balance_micro = balance_micro - ?
          WHERE id = ? AND balance_micro >= ?
        `).run(
          amountMicro,
          accountId,
          amountMicro
        );

        if (debit.changes !== 1) {
          return { error: 'insufficient_balance' };
        }

        const result = db.prepare(`
          INSERT INTO withdrawals (
            account_id, amount_micro, network, address
          )
          VALUES (?, ?, ?, ?)
        `).run(
          accountId,
          amountMicro,
          network,
          address
        );

        const id = Number(result.lastInsertRowid);

        addLedger(
          accountId,
          'withdrawal_requested',
          -amountMicro,
          `withdrawal:${id}`,
          `Withdrawal request via ${network}`
        );

        return { withdrawalId: id };
      });
    },

    getPendingWithdrawals() {
      return db.prepare(`
        SELECT w.*, a.telegram_id, a.username, a.first_name
        FROM withdrawals w
        JOIN accounts a ON a.id = w.account_id
        WHERE w.status = 'pending'
        ORDER BY w.created_at ASC
      `).all();
    },

    reviewWithdrawal({
      withdrawalId,
      status,
      transactionReference,
      adminNote
    }) {
      return transaction(() => {
        const withdrawal = db.prepare(`
          SELECT * FROM withdrawals WHERE id = ?
        `).get(withdrawalId);

        if (!withdrawal) {
          return { error: 'withdrawal_not_found' };
        }

        if (withdrawal.status !== 'pending') {
          return { error: 'already_reviewed' };
        }

        if (!['paid', 'rejected'].includes(status)) {
          return { error: 'invalid_status' };
        }

        if (
          status === 'paid' &&
          (
            typeof transactionReference !== 'string' ||
            transactionReference.trim().length < 8 ||
            transactionReference.trim().length > 200
          )
        ) {
          return { error: 'transaction_reference_required' };
        }

        const updated = db.prepare(`
          UPDATE withdrawals
          SET status = ?,
              transaction_reference = ?,
              admin_note = ?,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND status = 'pending'
        `).run(
          status,
          status === 'paid' ? transactionReference.trim() : null,
          adminNote || null,
          withdrawalId
        );

        if (updated.changes !== 1) {
          return { error: 'already_reviewed' };
        }

        if (status === 'rejected') {
          db.prepare(`
            UPDATE accounts
            SET balance_micro = balance_micro + ?
            WHERE id = ?
          `).run(
            withdrawal.amount_micro,
            withdrawal.account_id
          );

          addLedger(
            withdrawal.account_id,
            'withdrawal_refund',
            withdrawal.amount_micro,
            `withdrawal-refund:${withdrawalId}`,
            'Rejected withdrawal refunded'
          );
        }

        return { status };
      });
    },

    dailyCheckin(accountId, rewardPearls, date) {
      return transaction(() => {
        if (
          !Number.isSafeInteger(rewardPearls) ||
          rewardPearls <= 0
        ) {
          return { error: 'invalid_reward' };
        }

        const existing = db.prepare(`
          SELECT id FROM checkins
          WHERE account_id = ? AND checkin_date = ?
        `).get(accountId, date);

        if (existing) {
          return { error: 'already_checked_in' };
        }

        const rewardMicro = rewardPearls * MICRO;

        db.prepare(`
          INSERT INTO checkins (
            account_id, checkin_date, reward_micro
          )
          VALUES (?, ?, ?)
        `).run(
          accountId,
          date,
          rewardMicro
        );

        db.prepare(`
          UPDATE accounts
          SET balance_micro = balance_micro + ?,
              total_earned_micro = total_earned_micro + ?,
              experience = experience + 2,
              level = MAX(1, CAST((experience + 2) / 100 AS INTEGER) + 1)
          WHERE id = ?
        `).run(
          rewardMicro,
          rewardMicro,
          accountId
        );

        addLedger(
          accountId,
          'daily_checkin',
          rewardMicro,
          `checkin:${accountId}:${date}`,
          'Daily check-in reward'
        );

        return { rewardMicro };
      });
    },

    registerReferral(referrerId, referredId) {
      if (referrerId === referredId) return false;

      return transaction(() => {
        const referrer = accountById.get(referrerId);
        const referred = accountById.get(referredId);

        if (!referrer || !referred || referred.referred_by) {
          return false;
        }

        const updated = db.prepare(`
          UPDATE accounts
          SET referred_by = ?
          WHERE id = ? AND referred_by IS NULL
        `).run(
          referrerId,
          referredId
        );

        if (updated.changes !== 1) {
          return false;
        }

        db.prepare(`
          INSERT INTO referrals (referrer_id, referred_id)
          VALUES (?, ?)
        `).run(
          referrerId,
          referredId
        );

        return true;
      });
    },

    getReferralStats(accountId) {
      const stats = db.prepare(`
        SELECT COUNT(*) AS total,
               COALESCE(SUM(reward_micro), 0) AS rewards
        FROM referrals
        WHERE referrer_id = ?
      `).get(accountId);

      return {
        total: stats.total,
        rewardsMicro: stats.rewards,
        referrals: db.prepare(`
          SELECT r.*, a.username, a.first_name
          FROM referrals r
          JOIN accounts a ON a.id = r.referred_id
          WHERE r.referrer_id = ?
          ORDER BY r.id DESC
          LIMIT 50
        `).all(accountId)
      };
    },

    applyPostback({
      transactionId,
      accountId,
      rewardMicro,
      status,
      offerName
    }) {
      return transaction(() => {
        const existing = db.prepare(`
          SELECT * FROM moonetix_transactions
          WHERE transaction_id = ?
        `).get(transactionId);

        if (status === 1) {
          if (existing) return 'duplicate';

          const account = accountById.get(accountId);

          if (!account) return 'unknown_user';

          db.prepare(`
            INSERT INTO moonetix_transactions (
              transaction_id, account_id,
              reward_micro, status, offer_name
            )
            VALUES (?, ?, ?, 1, ?)
          `).run(
            transactionId,
            accountId,
            rewardMicro,
            offerName || null
          );

          db.prepare(`
            UPDATE accounts
            SET balance_micro = balance_micro + ?,
                total_earned_micro = total_earned_micro + ?
            WHERE id = ?
          `).run(
            rewardMicro,
            rewardMicro,
            accountId
          );

          addLedger(
            accountId,
            'offerwall_reward',
            rewardMicro,
            `moonetix:${transactionId}`,
            offerName || 'Offerwall reward'
          );

          return 'credited';
        }

        if (!existing) return 'not_credited';

        if (existing.status === 2) return 'duplicate';

        if (existing.account_id !== accountId) {
          return 'user_mismatch';
        }

        db.prepare(`
          UPDATE moonetix_transactions
          SET status = 2,
              updated_at = CURRENT_TIMESTAMP
          WHERE transaction_id = ?
        `).run(transactionId);

        // A reversal can create a negative balance if the user
        // has already withdrawn or spent the credited funds.
        db.prepare(`
          UPDATE accounts
          SET balance_micro = balance_micro - ?
          WHERE id = ?
        `).run(
          existing.reward_micro,
          accountId
        );

        addLedger(
          accountId,
          'offerwall_reversal',
          -existing.reward_micro,
          `moonetix-reversal:${transactionId}`,
          'Offerwall reward reversed'
        );

        return 'reversed';
      });
    },

    close() {
      db.close();
    }
  };
}

module.exports = { openStore };
