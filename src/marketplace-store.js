'use strict';

const { withTransaction } = require('./postgres');

const MICRO = 1000000n;

const DEBIT_NORMAL_CODES = new Set([
  'platform_cash',
  'provider_receivable',
  'provider_fee_expense',
  'provider_recovery_receivable'
]);

function idValue(value, name = 'id') {
  const text = String(value);
  if (!/^[1-9]\d{0,17}$/.test(text)) throw new TypeError(`Invalid ${name}`);
  return text;
}

function amountValue(value) {
  const amount = typeof value === 'bigint' ? value : BigInt(value);
  if (amount <= 0n || amount > 9007199254740991n) {
    throw new TypeError('Amount must be a positive safe integer in micro-Pearls');
  }
  return amount;
}

function asSafeNumber(value, label = 'database integer') {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) throw new RangeError(`${label} exceeds JavaScript safe integer range`);
  return number;
}

async function ledgerAccount(client, { code, ownerType, ownerId = 0 }) {
  await client.query(
    `INSERT INTO ledger_accounts (code, owner_type, owner_id, normal_side)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (code, owner_type, owner_id, currency) DO NOTHING`,
    [code, ownerType, String(ownerId), DEBIT_NORMAL_CODES.has(code) ? 'debit' : 'credit']
  );

  const found = await client.query(
    `SELECT id FROM ledger_accounts
      WHERE code = $1 AND owner_type = $2 AND owner_id = $3 AND currency = 'PEARL'`,
    [code, ownerType, String(ownerId)]
  );

  if (!found.rowCount) throw new Error(`Could not initialize ledger account: ${code}`);
  return found.rows[0].id;
}

async function accountBalance(client, ledgerAccountId) {
  const result = await client.query(
    `SELECT COALESCE(SUM(amount_micro), 0)::text AS balance
       FROM journal_postings WHERE ledger_account_id = $1`,
    [ledgerAccountId]
  );

  return -BigInt(result.rows[0].balance);
}

async function postJournal(client, {
  idempotencyKey,
  transactionType,
  description = '',
  metadata = {},
  actorAccountId = null,
  postings
}) {
  if (!Array.isArray(postings) || postings.length < 2) {
    throw new TypeError('A journal transaction requires at least two postings');
  }

  const normalized = postings.map(item => ({
    ledgerAccountId: idValue(item.ledgerAccountId, 'ledger account id'),
    amount: BigInt(item.amountMicro)
  }));

  if (normalized.some(item => item.amount === 0n)) {
    throw new TypeError('Zero-value journal postings are not allowed');
  }

  if (normalized.reduce((sum, item) => sum + item.amount, 0n) !== 0n) {
    throw new Error('Unbalanced journal transaction rejected before database write');
  }

  const inserted = await client.query(
    `INSERT INTO journal_transactions
       (idempotency_key, transaction_type, description, metadata, created_by_account_id)
     VALUES ($1, $2, $3, $4::jsonb, $5)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [idempotencyKey, transactionType, description, JSON.stringify(metadata), actorAccountId]
  );

  if (!inserted.rowCount) {
    const existing = await client.query(
      'SELECT id, transaction_type FROM journal_transactions WHERE idempotency_key = $1',
      [idempotencyKey]
    );

    return { duplicate: true, transactionId: existing.rows[0]?.id || null };
  }

  const transactionId = inserted.rows[0].id;

  for (const posting of normalized) {
    await client.query(
      `INSERT INTO journal_postings (transaction_id, ledger_account_id, amount_micro)
       VALUES ($1, $2, $3)`,
      [transactionId, posting.ledgerAccountId, posting.amount.toString()]
    );
  }

  return { duplicate: false, transactionId };
}

function createMarketplaceStore(pool) {
  if (!pool || typeof pool.connect !== 'function' || typeof pool.query !== 'function') {
    throw new TypeError('A PostgreSQL Pool is required');
  }

  return {
    async findOrCreateByTelegramId(telegramId, profile = {}) {
      const id = String(telegramId);

      if (!/^\d{1,20}$/.test(id)) throw new TypeError('Invalid Telegram user ID');

      const result = await pool.query(
        `INSERT INTO accounts (telegram_id, username, first_name)
         VALUES ($1, $2, $3)
         ON CONFLICT (telegram_id) DO UPDATE SET
           username = EXCLUDED.username,
           first_name = EXCLUDED.first_name,
           updated_at = NOW()
         RETURNING *`,
        [id, profile.username || null, profile.first_name || null]
      );

      return result.rows[0];
    },

    async getAccount(accountId) {
      const result = await pool.query(
        'SELECT * FROM accounts WHERE id = $1',
        [idValue(accountId)]
      );

      return result.rows[0] || null;
    },

    async confirmAge(accountId) {
      await pool.query(
        `UPDATE accounts
            SET age_confirmed_at = COALESCE(age_confirmed_at, NOW()),
                updated_at = NOW()
          WHERE id = $1`,
        [idValue(accountId)]
      );
    },

    async createAdvertiserProfile({ accountId, businessName, contactEmail = null }) {
      const name = String(businessName || '').trim().slice(0, 160);

      if (!name) return { error: 'business_name_required' };

      return withTransaction(pool, async client => {
        const account = await client.query(
          'SELECT id FROM accounts WHERE id = $1 FOR UPDATE',
          [idValue(accountId)]
        );

        if (!account.rowCount) return { error: 'account_not_found' };

        const result = await client.query(
          `INSERT INTO advertiser_profiles (account_id, business_name, contact_email)
           VALUES ($1, $2, $3)
           ON CONFLICT (account_id) DO UPDATE SET
             business_name = EXCLUDED.business_name,
             contact_email = EXCLUDED.contact_email,
             updated_at = NOW()
           RETURNING *`,
          [
            accountId,
            name,
            contactEmail ? String(contactEmail).trim().slice(0, 254) : null
          ]
        );

        await ledgerAccount(client, {
          code: 'advertiser_available',
          ownerType: 'user',
          ownerId: accountId
        });

        return { advertiser: result.rows[0] };
      });
    },

    async reviewAdvertiserProfile({ advertiserAccountId, status, adminAccountId, note = '' }) {
      if (!['active', 'suspended', 'rejected'].includes(status)) {
        return { error: 'invalid_status' };
      }

      return withTransaction(pool, async client => {
        const result = await client.query(
          `UPDATE advertiser_profiles
              SET status = $2, updated_at = NOW()
            WHERE account_id = $1
            RETURNING *`,
          [idValue(advertiserAccountId), status]
        );

        if (!result.rowCount) return { error: 'advertiser_profile_not_found' };

        await client.query(
          `INSERT INTO audit_logs (actor_account_id, action, entity_type, entity_id, details)
           VALUES ($1, 'advertiser_profile_reviewed', 'advertiser_profile', $2, $3::jsonb)`,
          [
            adminAccountId,
            String(advertiserAccountId),
            JSON.stringify({ status, note: String(note).slice(0, 500) })
          ]
        );

        return { advertiser: result.rows[0] };
      });
    },

    async createFundingDeposit({
      advertiserAccountId,
      amountMicro,
      paymentMethod,
      externalReference = null
    }) {
      const amount = amountValue(amountMicro);
      const method = String(paymentMethod || '').trim().slice(0, 40);

      if (!method) return { error: 'payment_method_required' };

      return withTransaction(pool, async client => {
        const advertiser = await client.query(
          `SELECT status FROM advertiser_profiles
            WHERE account_id = $1 FOR UPDATE`,
          [idValue(advertiserAccountId)]
        );

        if (!advertiser.rowCount) return { error: 'advertiser_profile_required' };
        if (advertiser.rows[0].status !== 'active') {
          return { error: 'advertiser_not_active' };
        }

        const result = await client.query(
          `INSERT INTO funding_deposits
             (advertiser_account_id, amount_micro, payment_method, external_reference)
           VALUES ($1, $2, $3, $4)
           RETURNING id, status, amount_micro, created_at`,
          [
            advertiserAccountId,
            amount.toString(),
            method,
            externalReference ? String(externalReference).slice(0, 200) : null
          ]
        );

        return { deposit: result.rows[0] };
      });
    },

    async confirmFundingDeposit({ depositId, adminAccountId, verificationNote = '' }) {
      return withTransaction(pool, async client => {
        const result = await client.query(
          'SELECT * FROM funding_deposits WHERE id = $1 FOR UPDATE',
          [idValue(depositId)]
        );

        if (!result.rowCount) return { error: 'deposit_not_found' };

        const deposit = result.rows[0];

        if (deposit.status !== 'pending') {
          return { error: 'deposit_already_reviewed' };
        }

        const cashId = await ledgerAccount(client, {
          code: 'platform_cash',
          ownerType: 'platform',
          ownerId: 0
        });

        const availableId = await ledgerAccount(client, {
          code: 'advertiser_available',
          ownerType: 'user',
          ownerId: deposit.advertiser_account_id
        });

        const journal = await postJournal(client, {
          idempotencyKey: `funding-deposit:${deposit.id}:confirmed`,
          transactionType: 'advertiser_funding',
          description: 'Verified advertiser deposit',
          metadata: {
            depositId: String(deposit.id),
            externalReference: deposit.external_reference
          },
          actorAccountId: adminAccountId,
          postings: [
            { ledgerAccountId: cashId, amountMicro: deposit.amount_micro },
            { ledgerAccountId: availableId, amountMicro: -BigInt(deposit.amount_micro) }
          ]
        });

        if (journal.duplicate) {
          return { error: 'deposit_journal_already_exists' };
        }

        await client.query(
          `UPDATE funding_deposits
              SET status = 'confirmed',
                  verified_by_account_id = $2,
                  verification_note = $3,
                  journal_transaction_id = $4,
                  verified_at = NOW()
            WHERE id = $1`,
          [
            deposit.id,
            adminAccountId,
            String(verificationNote).slice(0, 500),
            journal.transactionId
          ]
        );

        await client.query(
          `INSERT INTO audit_logs (actor_account_id, action, entity_type, entity_id, details)
           VALUES ($1, 'funding_deposit_confirmed', 'funding_deposit', $2, $3::jsonb)`,
          [
            adminAccountId,
            String(deposit.id),
            JSON.stringify({
              amountMicro: String(deposit.amount_micro),
              journalTransactionId: String(journal.transactionId)
            })
          ]
        );

        return {
          status: 'confirmed',
          journalTransactionId: journal.transactionId
        };
      });
    },

    async createCampaign({
      advertiserAccountId,
      title,
      description,
      category = 'general',
      taskType = 'standard',
      rewardMicro,
      budgetMicro,
      capacity = null,
      instructions = '',
      proofType = 'text',
      externalUrl = null
    }) {
      const reward = amountValue(rewardMicro);
      const budget = amountValue(budgetMicro);

      if (budget < reward) return { error: 'budget_below_single_reward' };

      if (
        capacity !== null &&
        (!Number.isSafeInteger(Number(capacity)) || Number(capacity) < 1)
      ) {
        return { error: 'invalid_capacity' };
      }

      if (!['text', 'url'].includes(proofType)) {
        return { error: 'invalid_proof_type' };
      }

      const cleanTitle = String(title || '').trim().slice(0, 120);
      const cleanDescription = String(description || '').trim().slice(0, 2000);

      if (!cleanTitle || !cleanDescription) return { error: 'invalid_campaign' };

      return withTransaction(pool, async client => {
        const advertiser = await client.query(
          `SELECT status FROM advertiser_profiles
            WHERE account_id = $1 FOR UPDATE`,
          [idValue(advertiserAccountId)]
        );

        if (!advertiser.rowCount || advertiser.rows[0].status !== 'active') {
          return { error: 'advertiser_not_active' };
        }

        const availableId = await ledgerAccount(client, {
          code: 'advertiser_available',
          ownerType: 'user',
          ownerId: advertiserAccountId
        });

        const available = await accountBalance(client, availableId);

        if (available < budget) return { error: 'insufficient_funded_balance' };

        const inserted = await client.query(
          `INSERT INTO campaigns
             (advertiser_account_id, title, description, category, task_type,
              reward_micro, budget_micro, capacity, instructions, proof_type, external_url, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'active')
           RETURNING *`,
          [
            advertiserAccountId,
            cleanTitle,
            cleanDescription,
            String(category).slice(0, 40),
            String(taskType).slice(0, 30),
            reward.toString(),
            budget.toString(),
            capacity,
            String(instructions).slice(0, 3000),
            proofType,
            externalUrl
          ]
        );

        const campaign = inserted.rows[0];

        const escrowId = await ledgerAccount(client, {
          code: 'campaign_escrow',
          ownerType: 'campaign',
          ownerId: campaign.id
        });

        const journal = await postJournal(client, {
          idempotencyKey: `campaign:${campaign.id}:funding-reserve`,
          transactionType: 'campaign_funding_reserve',
          description: `Funds reserved for campaign ${campaign.id}`,
          metadata: { campaignId: String(campaign.id) },
          actorAccountId: advertiserAccountId,
          postings: [
            { ledgerAccountId: availableId, amountMicro: budget },
            { ledgerAccountId: escrowId, amountMicro: -budget }
          ]
        });

        if (journal.duplicate) {
          throw new Error('Campaign funding reservation unexpectedly duplicated');
        }

        return { campaign };
      });
    },

    async listTasks() {
      const result = await pool.query(
        `SELECT c.*, c.task_type AS type, c.reward_micro,
                c.claimed_count,
                c.capacity
           FROM campaigns c
          WHERE c.status = 'active'
            AND (c.starts_at IS NULL OR c.starts_at <= NOW())
            AND (c.ends_at IS NULL OR c.ends_at > NOW())
            AND (c.capacity IS NULL OR c.claimed_count < c.capacity)
          ORDER BY c.created_at DESC, c.id DESC`
      );

      return result.rows;
    },

    async getTask(taskId) {
      const result = await pool.query(
        'SELECT * FROM campaigns WHERE id = $1',
        [idValue(taskId)]
      );

      return result.rows[0] || null;
    },

    async claimTask(taskId, accountId) {
      return withTransaction(pool, async client => {
        const result = await client.query(
          'SELECT * FROM campaigns WHERE id = $1 FOR UPDATE',
          [idValue(taskId)]
        );

        if (!result.rowCount) return { error: 'task_unavailable' };

        const campaign = result.rows[0];

        if (campaign.status !== 'active') return { error: 'task_unavailable' };

        if (
          campaign.starts_at &&
          new Date(campaign.starts_at).getTime() > Date.now()
        ) {
          return { error: 'task_unavailable' };
        }

        if (
          campaign.ends_at &&
          new Date(campaign.ends_at).getTime() <= Date.now()
        ) {
          return { error: 'task_unavailable' };
        }

        if (
          campaign.capacity !== null &&
          campaign.claimed_count >= campaign.capacity
        ) {
          return { error: 'task_full' };
        }

        const escrowId = await ledgerAccount(client, {
          code: 'campaign_escrow',
          ownerType: 'campaign',
          ownerId: campaign.id
        });

        const escrowBalance = await accountBalance(client, escrowId);
        const reward = BigInt(campaign.reward_micro);

        const uncommittedBudget =
          BigInt(campaign.budget_micro) -
          BigInt(campaign.reserved_micro) -
          BigInt(campaign.spent_micro);

        if (escrowBalance < reward || uncommittedBudget < reward) {
          return { error: 'task_full' };
        }

        const claim = await client.query(
          `INSERT INTO campaign_claims (campaign_id, account_id)
           VALUES ($1, $2)
           ON CONFLICT (campaign_id, account_id) DO NOTHING
           RETURNING *`,
          [campaign.id, idValue(accountId)]
        );

        if (!claim.rowCount) return { error: 'already_claimed' };

        await client.query(
          `UPDATE campaigns
              SET claimed_count = claimed_count + 1,
                  reserved_micro = reserved_micro + $2,
                  updated_at = NOW()
            WHERE id = $1`,
          [campaign.id, reward.toString()]
        );

        return { claim: claim.rows[0] };
      });
    },

    async submitTask({ claimId, accountId, proof }) {
      const cleanProof = String(proof || '').trim().slice(0, 4000);

      if (!cleanProof) return { error: 'invalid_proof' };

      return withTransaction(pool, async client => {
        const claimResult = await client.query(
          `SELECT cc.*, c.status AS campaign_status
             FROM campaign_claims cc
             JOIN campaigns c ON c.id = cc.campaign_id
            WHERE cc.id = $1 AND cc.account_id = $2
            FOR UPDATE OF cc`,
          [idValue(claimId), idValue(accountId)]
        );

        if (!claimResult.rowCount) return { error: 'claim_not_found' };

        const claim = claimResult.rows[0];

        if (
          claim.status !== 'claimed' ||
          claim.campaign_status !== 'active'
        ) {
          return { error: 'claim_not_submittable' };
        }

        const submission = await client.query(
          `INSERT INTO task_submissions (claim_id, campaign_id, account_id, proof)
           VALUES ($1,$2,$3,$4)
           RETURNING id`,
          [claim.id, claim.campaign_id, accountId, cleanProof]
        );

        await client.query(
          `UPDATE campaign_claims
              SET status = 'submitted', updated_at = NOW()
            WHERE id = $1`,
          [claim.id]
        );

        return { submissionId: submission.rows[0].id };
      });
    },

    async reviewSubmission({ submissionId, approved, adminId, note = '' }) {
      return withTransaction(pool, async client => {
        const result = await client.query(
          'SELECT * FROM task_submissions WHERE id = $1 FOR UPDATE',
          [idValue(submissionId)]
        );

        if (!result.rowCount) return { error: 'submission_not_found' };

        const submission = result.rows[0];

        if (submission.status !== 'pending') {
          return { error: 'already_reviewed' };
        }

        const campaignResult = await client.query(
          'SELECT * FROM campaigns WHERE id = $1 FOR UPDATE',
          [submission.campaign_id]
        );

        if (!campaignResult.rowCount) return { error: 'task_not_found' };

        const campaign = campaignResult.rows[0];
        const status = approved ? 'approved' : 'rejected';

        const escrowId = await ledgerAccount(client, {
          code: 'campaign_escrow',
          ownerType: 'campaign',
          ownerId: campaign.id
        });

        const reward = BigInt(campaign.reward_micro);

        if (BigInt(campaign.reserved_micro) < reward) {
          return { error: 'campaign_reservation_missing' };
        }

        if (approved) {
          const workerId = await ledgerAccount(client, {
            code: 'worker_available',
            ownerType: 'user',
            ownerId: submission.account_id
          });

          const escrowBalance = await accountBalance(client, escrowId);

          if (escrowBalance < reward) {
            return { error: 'campaign_funding_exhausted' };
          }

          const journal = await postJournal(client, {
            idempotencyKey: `task-submission:${submission.id}:approved`,
            transactionType: 'task_reward',
            description: `Approved task reward: ${campaign.title}`,
            metadata: {
              submissionId: String(submission.id),
              campaignId: String(campaign.id)
            },
            actorAccountId: adminId,
            postings: [
              { ledgerAccountId: escrowId, amountMicro: reward },
              { ledgerAccountId: workerId, amountMicro: -reward }
            ]
          });

          if (journal.duplicate) return { error: 'already_reviewed' };

          await client.query(
            `UPDATE accounts
                SET experience = experience + 10,
                    level = GREATEST(1, FLOOR((experience + 10) / 100.0)::integer + 1),
                    updated_at = NOW()
              WHERE id = $1`,
            [submission.account_id]
          );

          await client.query(
            `UPDATE campaigns
                SET reserved_micro = reserved_micro - $2,
                    spent_micro = spent_micro + $2,
                    updated_at = NOW()
              WHERE id = $1`,
            [campaign.id, reward.toString()]
          );
        } else {
          await client.query(
            `UPDATE campaigns
                SET reserved_micro = reserved_micro - $2,
                    updated_at = NOW()
              WHERE id = $1`,
            [campaign.id, reward.toString()]
          );
        }

        await client.query(
          `UPDATE task_submissions
              SET status = $1,
                  reviewed_by_account_id = $2,
                  review_note = $3,
                  reviewed_at = NOW()
            WHERE id = $4`,
          [status, adminId, String(note).slice(0, 500), submission.id]
        );

        await client.query(
          `UPDATE campaign_claims
              SET status = $1, updated_at = NOW()
            WHERE id = $2`,
          [status, submission.claim_id]
        );

        return { status };
      });
    },

    async getPendingSubmissions() {
      const result = await pool.query(
        `SELECT s.*, a.telegram_id, a.username, a.first_name,
                c.title AS task_title, c.reward_micro
           FROM task_submissions s
           JOIN accounts a ON a.id = s.account_id
           JOIN campaigns c ON c.id = s.campaign_id
          WHERE s.status = 'pending'
          ORDER BY s.submitted_at ASC`
      );

      return result.rows;
    },

    async getWallet(accountId) {
      const account = await this.getAccount(accountId);

      if (!account) return null;

      const client = await pool.connect();

      try {
        const workerAvailableId = await ledgerAccount(client, {
          code: 'worker_available',
          ownerType: 'user',
          ownerId: accountId
        });

        const workerPendingId = await ledgerAccount(client, {
          code: 'worker_pending',
          ownerType: 'user',
          ownerId: accountId
        });

        const available = await accountBalance(client, workerAvailableId);

        const taskPending = await client.query(
          `SELECT COALESCE(SUM(c.reward_micro), 0)::text AS amount
             FROM task_submissions s
             JOIN campaigns c ON c.id = s.campaign_id
            WHERE s.account_id = $1 AND s.status = 'pending'`,
          [idValue(accountId)]
        );

        const providerPending = await accountBalance(client, workerPendingId);
        const pendingMicro = BigInt(taskPending.rows[0].amount) + providerPending;

        const earned = await client.query(
          `SELECT COALESCE(-SUM(p.amount_micro), 0)::text AS amount
             FROM journal_postings p
             JOIN journal_transactions t ON t.id = p.transaction_id
            WHERE p.ledger_account_id IN ($1, $2)
              AND t.transaction_type IN (
                'task_reward',
                'offerwall_reward_pending',
                'offerwall_reversal'
              )`,
          [workerAvailableId, workerPendingId]
        );

        return {
          balanceMicro: asSafeNumber(available, 'worker balance'),
          totalEarnedMicro: asSafeNumber(earned.rows[0].amount, 'total earned'),
          pendingMicro: asSafeNumber(pendingMicro, 'pending rewards'),
          oxygen: account.oxygen,
          experience: account.experience,
          level: account.level
        };
      } finally {
        client.release();
      }
    },

    async getLedger(accountId, limit = 50) {
      const result = await pool.query(
        `SELECT t.id, t.transaction_type AS type, t.description,
                (-p.amount_micro)::text AS amount_micro, t.created_at
           FROM journal_postings p
           JOIN journal_transactions t ON t.id = p.transaction_id
           JOIN ledger_accounts la ON la.id = p.ledger_account_id
          WHERE la.owner_type = 'user' AND la.owner_id = $1
            AND la.code IN ('worker_available', 'worker_pending', 'advertiser_available')
          ORDER BY t.id DESC
          LIMIT $2`,
        [
          idValue(accountId),
          Math.min(Math.max(Number(limit) || 50, 1), 100)
        ]
      );

      return result.rows.map(row => ({
        ...row,
        amount_micro: asSafeNumber(row.amount_micro, 'ledger amount')
      }));
    },

    async requestWithdrawal({ accountId, amountMicro, network, address }) {
      const amount = amountValue(amountMicro);
      const cleanNetwork = String(network || '').trim().toUpperCase();
      const cleanAddress = String(address || '').trim();

      if (!['BEP20', 'TRC20'].includes(cleanNetwork) || !cleanAddress) {
        return { error: 'invalid_withdrawal' };
      }

      return withTransaction(pool, async client => {
        const workerId = await ledgerAccount(client, {
          code: 'worker_available',
          ownerType: 'user',
          ownerId: accountId
        });

        const available = await accountBalance(client, workerId);

        if (available < amount) return { error: 'insufficient_balance' };

        const inserted = await client.query(
          `INSERT INTO withdrawals (account_id, amount_micro, network, address)
           VALUES ($1,$2,$3,$4)
           RETURNING id`,
          [idValue(accountId), amount.toString(), cleanNetwork, cleanAddress]
        );

        const withdrawalId = inserted.rows[0].id;

        const pendingId = await ledgerAccount(client, {
          code: 'withdrawal_pending',
          ownerType: 'withdrawal',
          ownerId: withdrawalId
        });

        const journal = await postJournal(client, {
          idempotencyKey: `withdrawal:${withdrawalId}:requested`,
          transactionType: 'withdrawal_requested',
          description: `Withdrawal request via ${cleanNetwork}`,
          metadata: { withdrawalId: String(withdrawalId) },
          actorAccountId: accountId,
          postings: [
            { ledgerAccountId: workerId, amountMicro: amount },
            { ledgerAccountId: pendingId, amountMicro: -amount }
          ]
        });

        await client.query(
          'UPDATE withdrawals SET requested_journal_transaction_id = $2 WHERE id = $1',
          [withdrawalId, journal.transactionId]
        );

        return { withdrawalId };
      });
    },

    async getPendingWithdrawals() {
      const result = await pool.query(
        `SELECT w.*, a.telegram_id, a.username, a.first_name
           FROM withdrawals w
           JOIN accounts a ON a.id = w.account_id
          WHERE w.status IN ('pending', 'processing')
          ORDER BY w.created_at ASC`
      );

      return result.rows;
    },

    async reviewWithdrawal({
      withdrawalId,
      status,
      transactionReference,
      adminNote,
      adminId
    }) {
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

      return withTransaction(pool, async client => {
        const result = await client.query(
          'SELECT * FROM withdrawals WHERE id = $1 FOR UPDATE',
          [idValue(withdrawalId)]
        );

        if (!result.rowCount) return { error: 'withdrawal_not_found' };

        const withdrawal = result.rows[0];

        if (
          withdrawal.status !== 'pending' &&
          withdrawal.status !== 'processing'
        ) {
          return { error: 'already_reviewed' };
        }

        const pendingId = await ledgerAccount(client, {
          code: 'withdrawal_pending',
          ownerType: 'withdrawal',
          ownerId: withdrawal.id
        });

        let postings;

        if (status === 'paid') {
          const cashId = await ledgerAccount(client, {
            code: 'platform_cash',
            ownerType: 'platform',
            ownerId: 0
          });

          const cashResult = await client.query(
            `SELECT COALESCE(SUM(amount_micro), 0)::text AS balance
               FROM journal_postings
              WHERE ledger_account_id = $1`,
            [cashId]
          );

          if (BigInt(cashResult.rows[0].balance) < BigInt(withdrawal.amount_micro)) {
            return { error: 'platform_cash_insufficient' };
          }

          postings = [
            {
              ledgerAccountId: pendingId,
              amountMicro: BigInt(withdrawal.amount_micro)
            },
            {
              ledgerAccountId: cashId,
              amountMicro: -BigInt(withdrawal.amount_micro)
            }
          ];
        } else {
          const workerId = await ledgerAccount(client, {
            code: 'worker_available',
            ownerType: 'user',
            ownerId: withdrawal.account_id
          });

          postings = [
            {
              ledgerAccountId: pendingId,
              amountMicro: BigInt(withdrawal.amount_micro)
            },
            {
              ledgerAccountId: workerId,
              amountMicro: -BigInt(withdrawal.amount_micro)
            }
          ];
        }

        const journal = await postJournal(client, {
          idempotencyKey: `withdrawal:${withdrawal.id}:${status}`,
          transactionType: status === 'paid'
            ? 'withdrawal_paid'
            : 'withdrawal_refunded',
          description: status === 'paid'
            ? 'Withdrawal marked paid after external transfer'
            : 'Rejected withdrawal returned to worker balance',
          metadata: {
            withdrawalId: String(withdrawal.id),
            transactionReference: status === 'paid'
              ? transactionReference.trim()
              : null
          },
          actorAccountId: adminId,
          postings
        });

        if (journal.duplicate) return { error: 'already_reviewed' };

        await client.query(
          `UPDATE withdrawals
              SET status = $2,
                  transaction_reference = $3,
                  admin_note = $4,
                  reviewed_by_account_id = $5,
                  settled_journal_transaction_id = $6,
                  updated_at = NOW(),
                  paid_at = CASE WHEN $2 = 'paid' THEN NOW() ELSE NULL END
            WHERE id = $1`,
          [
            withdrawal.id,
            status,
            status === 'paid' ? transactionReference.trim() : null,
            String(adminNote || '').slice(0, 500),
            adminId,
            journal.transactionId
          ]
        );

        return { status };
      });
    },

    async dailyCheckin(accountId, _rewardPearls, date) {
      return withTransaction(pool, async client => {
        const inserted = await client.query(
          `INSERT INTO daily_checkins
             (account_id, checkin_date, experience_awarded, reward_micro)
           VALUES ($1,$2,2,0)
           ON CONFLICT (account_id, checkin_date) DO NOTHING
           RETURNING id`,
          [idValue(accountId), date]
        );

        if (!inserted.rowCount) return { error: 'already_checked_in' };

        await client.query(
          `UPDATE accounts
              SET experience = experience + 2,
                  level = GREATEST(1, FLOOR((experience + 2) / 100.0)::integer + 1),
                  updated_at = NOW()
            WHERE id = $1`,
          [accountId]
        );

        return { rewardMicro: 0, experienceAwarded: 2 };
      });
    },

    async registerReferral(referrerId, referredId) {
      if (String(referrerId) === String(referredId)) return false;

      return withTransaction(pool, async client => {
        const referred = await client.query(
          'SELECT referred_by FROM accounts WHERE id = $1 FOR UPDATE',
          [idValue(referredId)]
        );

        if (!referred.rowCount || referred.rows[0].referred_by) return false;

        const referrer = await client.query(
          'SELECT id FROM accounts WHERE id = $1',
          [idValue(referrerId)]
        );

        if (!referrer.rowCount) return false;

        const updated = await client.query(
          'UPDATE accounts SET referred_by = $1 WHERE id = $2 AND referred_by IS NULL',
          [referrerId, referredId]
        );

        if (updated.rowCount !== 1) return false;

        await client.query(
          `INSERT INTO referrals (referrer_account_id, referred_account_id)
           VALUES ($1,$2)
           ON CONFLICT (referred_account_id) DO NOTHING`,
          [referrerId, referredId]
        );

        return true;
      });
    },

    async getReferralStats(accountId) {
      const result = await pool.query(
        `SELECT r.*, a.username, a.first_name
           FROM referrals r
           JOIN accounts a ON a.id = r.referred_account_id
          WHERE r.referrer_account_id = $1
          ORDER BY r.id DESC
          LIMIT 50`,
        [idValue(accountId)]
      );

      return {
        total: result.rowCount,
        rewardsMicro: 0,
        referrals: result.rows
      };
    },

    async applyPostback({
      transactionId,
      accountId,
      rewardMicro,
      status,
      offerName
    }) {
      const tx = String(transactionId || '');
      const account = idValue(accountId, 'account id');
      const reward = BigInt(rewardMicro);

      if (!tx || tx.length > 191) {
        throw new TypeError('Invalid provider transaction ID');
      }

      if (reward < 0n || reward > 9007199254740991n) {
        return 'invalid_reward';
      }

      if (status !== 1 && status !== 2) {
        return 'invalid_status';
      }

      const cleanOffer = String(offerName || '').trim().slice(0, 200);

      return withTransaction(pool, async client => {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext('moonetix'), hashtext($1))`,
          [tx]
        );

        const creditResult = await client.query(
          `SELECT *
             FROM provider_events
            WHERE provider = 'moonetix'
              AND external_transaction_id = $1
              AND event_type = 'credit'
            FOR UPDATE`,
          [tx]
        );

        const reversalResult = await client.query(
          `SELECT *
             FROM provider_events
            WHERE provider = 'moonetix'
              AND external_transaction_id = $1
              AND event_type = 'reversal'
            FOR UPDATE`,
          [tx]
        );

        if (status === 1) {
          if (creditResult.rowCount || reversalResult.rowCount) {
            return 'duplicate';
          }

          if (reward === 0n) {
            return 'invalid_reward';
          }

          const userResult = await client.query(
            'SELECT id FROM accounts WHERE id = $1 FOR UPDATE',
            [account]
          );

          if (!userResult.rowCount) return 'unknown_user';

          const eventResult = await client.query(
            `INSERT INTO provider_events (
               provider,
               external_transaction_id,
               account_id,
               event_type,
               amount_micro,
               status,
               payload
             )
             VALUES ('moonetix', $1, $2, 'credit', $3, 'received', $4::jsonb)
             RETURNING id`,
            [
              tx,
              account,
              reward.toString(),
              JSON.stringify({
                offerName: cleanOffer,
                callbackStatus: 1
              })
            ]
          );

          const receivableId = await ledgerAccount(client, {
            code: 'provider_receivable',
            ownerType: 'platform',
            ownerId: 0
          });

          const workerPendingId = await ledgerAccount(client, {
            code: 'worker_pending',
            ownerType: 'user',
            ownerId: account
          });

          const journal = await postJournal(client, {
            idempotencyKey: `moonetix:${tx}:credit`,
            transactionType: 'offerwall_reward_pending',
            description: cleanOffer
              ? `Offerwall reward: ${cleanOffer}`
              : 'Offerwall reward',
            metadata: {
              provider: 'moonetix',
              providerEventId: String(eventResult.rows[0].id),
              externalTransactionId: tx,
              accountId: account,
              rewardMicro: reward.toString(),
              offerName: cleanOffer
            },
            postings: [
              { ledgerAccountId: receivableId, amountMicro: reward },
              { ledgerAccountId: workerPendingId, amountMicro: -reward }
            ]
          });

          if (journal.duplicate) {
            throw new Error('Unexpected duplicate Moonetix credit journal');
          }

          await client.query(
            `UPDATE provider_events
                SET status = 'credited',
                    journal_transaction_id = $2,
                    updated_at = NOW()
              WHERE id = $1`,
            [eventResult.rows[0].id, journal.transactionId]
          );

          return 'credited';
        }

        if (reversalResult.rowCount) {
          return 'duplicate';
        }

        const userResult = await client.query(
          'SELECT id FROM accounts WHERE id = $1 FOR UPDATE',
          [account]
        );

        if (!userResult.rowCount) return 'unknown_user';

        if (!creditResult.rowCount) {
          await client.query(
            `INSERT INTO provider_events (
               provider,
               external_transaction_id,
               account_id,
               event_type,
               amount_micro,
               status,
               payload
             )
             VALUES ('moonetix', $1, $2, 'reversal', 0, 'ignored', $3::jsonb)`,
            [
              tx,
              account,
              JSON.stringify({
                offerName: cleanOffer,
                callbackStatus: 2,
                reason: 'reversal_before_credit'
              })
            ]
          );

          return 'not_credited';
        }

        const credit = creditResult.rows[0];

        if (String(credit.account_id) !== account) {
          return 'user_mismatch';
        }

        if (credit.status === 'reversed') {
          return 'duplicate';
        }

        if (credit.status !== 'credited') {
          return 'not_credited';
        }

        const originalReward = BigInt(credit.amount_micro);

        const reversalEvent = await client.query(
          `INSERT INTO provider_events (
             provider,
             external_transaction_id,
             account_id,
             event_type,
             amount_micro,
             status,
             payload
           )
           VALUES ('moonetix', $1, $2, 'reversal', $3, 'received', $4::jsonb)
           RETURNING id`,
          [
            tx,
            account,
            originalReward.toString(),
            JSON.stringify({
              offerName: cleanOffer,
              callbackStatus: 2,
              originalRewardMicro: originalReward.toString()
            })
          ]
        );

        const settledResult = await client.query(
          `SELECT COALESCE(SUM(amount_micro), 0)::text AS amount
             FROM provider_reward_settlements
            WHERE provider_event_id = $1`,
          [credit.id]
        );

        const settledMicro = BigInt(settledResult.rows[0].amount);

        if (settledMicro > originalReward) {
          throw new Error('Provider settlements exceed the original credited reward');
        }

        const pendingMicro = originalReward - settledMicro;
        const postings = [];

        if (pendingMicro > 0n) {
          const receivableId = await ledgerAccount(client, {
            code: 'provider_receivable',
            ownerType: 'platform',
            ownerId: 0
          });

          const workerPendingId = await ledgerAccount(client, {
            code: 'worker_pending',
            ownerType: 'user',
            ownerId: account
          });

          postings.push(
            { ledgerAccountId: receivableId, amountMicro: -pendingMicro },
            { ledgerAccountId: workerPendingId, amountMicro: pendingMicro }
          );
        }

        if (settledMicro > 0n) {
          const recoveryReceivableId = await ledgerAccount(client, {
            code: 'provider_recovery_receivable',
            ownerType: 'platform',
            ownerId: 0
          });

          const recoveryOffsetId = await ledgerAccount(client, {
            code: 'provider_reversal_recovery_offset',
            ownerType: 'platform',
            ownerId: 0
          });

          postings.push(
            { ledgerAccountId: recoveryReceivableId, amountMicro: settledMicro },
            { ledgerAccountId: recoveryOffsetId, amountMicro: -settledMicro }
          );

          await client.query(
            `INSERT INTO provider_recovery_cases
               (provider_event_id, account_id, amount_micro, reason)
             VALUES ($1, $2, $3, 'provider_reversal_after_settlement')
             ON CONFLICT (provider_event_id) DO NOTHING`,
            [credit.id, account, settledMicro.toString()]
          );
        }

        const journal = await postJournal(client, {
          idempotencyKey: `moonetix:${tx}:reversal`,
          transactionType: 'offerwall_reversal',
          description: 'Offerwall reward reversed',
          metadata: {
            provider: 'moonetix',
            providerEventId: String(reversalEvent.rows[0].id),
            originalEventId: String(credit.id),
            externalTransactionId: tx,
            accountId: account,
            rewardMicro: originalReward.toString(),
            pendingReversedMicro: pendingMicro.toString(),
            settledRecoveryMicro: settledMicro.toString()
          },
          postings
        });

        if (journal.duplicate) {
          throw new Error('Unexpected duplicate Moonetix reversal journal');
        }

        await client.query(
          `UPDATE provider_payout_allocations
              SET status = 'reversed',
                  updated_at = NOW()
            WHERE provider_event_id = $1
              AND status = 'allocated'`,
          [credit.id]
        );

        await client.query(
          `UPDATE provider_events
              SET status = 'reversed',
                  reversed_micro = amount_micro,
                  reversal_journal_transaction_id = $2,
                  settlement_status = CASE
                    WHEN $3::bigint > 0 THEN 'recovery_required'
                    ELSE 'reversed'
                  END,
                  updated_at = NOW()
            WHERE id = $1`,
          [credit.id, journal.transactionId, settledMicro.toString()]
        );

        await client.query(
          `UPDATE provider_events
              SET status = 'reversed',
                  journal_transaction_id = $2,
                  updated_at = NOW()
            WHERE id = $1`,
          [reversalEvent.rows[0].id, journal.transactionId]
        );

        return 'reversed';
      });
    },

    async close() {
      await pool.end();
    }
  };
}

module.exports = {
  createMarketplaceStore,
  postJournal,
  ledgerAccount,
  accountBalance,
  asSafeNumber,
  MICRO
};
