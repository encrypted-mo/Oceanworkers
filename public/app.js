(function () {
  'use strict';

  const tg = window.Telegram && window.Telegram.WebApp;
  const $ = id => document.getElementById(id);

  const state = {
    session: null,
    tasks: [],
    filter: 'all',
    referralLink: '',
    activePage: 'reef',
    currentClaim: null,
    toastTimer: null
  };

  function toast(message) {
    const el = $('toast');
    el.textContent = message;
    el.classList.add('visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('visible'), 3000);
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    })[char]);
  }

  function number(value) {
    const result = Number(value);
    return Number.isFinite(result) ? result : 0;
  }

  function pearls(value) {
    return number(value).toLocaleString(undefined, {
      maximumFractionDigits: 6
    });
  }

  function usd(value) {
    return '$' + number(value).toFixed(2);
  }

  function dateText(value) {
    if (!value) return '';
    const date = new Date(value.replace(' ', 'T') + (value.includes('Z') ? '' : 'Z'));
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
  }

  function api(path, extra) {
    if (!tg || !tg.initData) {
      return Promise.reject(new Error('Open Oceanworkers from Telegram.'));
    }

    const body = Object.assign({ initData: tg.initData }, extra || {});

    return fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(async response => {
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error(data.error || 'request_failed');
        error.status = response.status;
        throw error;
      }
      return data;
    });
  }

  function showError(error) {
    const messages = {
      invalid_init_data: 'Your Telegram session expired. Reopen the app.',
      age_not_confirmed: 'Complete the age confirmation first.',
      already_claimed: 'You have already claimed this task.',
      task_unavailable: 'This task is no longer available.',
      task_full: 'This task has reached its claim limit.',
      claim_not_found: 'Your task claim could not be found.',
      claim_not_submittable: 'This claim cannot be submitted.',
      insufficient_balance: 'Your available balance is too low.',
      already_checked_in: 'You have already checked in today.',
      invalid_withdrawal: 'Check your withdrawal details.',
      admin_only: 'Administrator access required.'
    };

    toast(messages[error.message] || error.message || 'Something went wrong.');
  }

  function showModal(html) {
    $('modal-content').innerHTML = html;
    $('modal-backdrop').hidden = false;
  }

  function closeModal() {
    $('modal-backdrop').hidden = true;
    $('modal-content').innerHTML = '';
  }

  function setPage(page) {
    const allowed = ['reef', 'dive', 'wallet', 'referrals', 'admin'];
    if (!allowed.includes(page)) page = 'reef';

    state.activePage = page;

    document.querySelectorAll('.page').forEach(el => {
      el.classList.toggle('active', el.id === 'page-' + page);
    });

    document.querySelectorAll('[data-page]').forEach(el => {
      if (el.classList.contains('nav-item')) {
        el.classList.toggle('active', el.dataset.page === page);
      }
    });

    if (page === 'dive') loadTasks();
    if (page === 'wallet') loadWallet();
    if (page === 'referrals') loadReferrals();
    if (page === 'admin' && state.session && state.session.isAdmin) loadAdmin();

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderSession(session) {
    state.session = session;

    $('greeting').textContent = session.name
      ? 'Welcome, ' + session.name + '.'
      : 'Welcome back.';

    $('profile-button').textContent =
      (session.name || 'OW').trim().slice(0, 2).toUpperCase();

    $('main-balance').textContent = pearls(session.balance);
    $('total-earned').textContent = 'Total earned: ' + pearls(session.totalEarned);
    $('usd-value').textContent = '≈ ' + usd(session.usdValue);

    $('level-badge').textContent = 'LEVEL ' + number(session.level);
    $('level-number').textContent = number(session.level);
    $('experience').textContent = number(session.experience) + ' XP';
    $('oxygen').textContent = number(session.oxygen) + '%';

    $('loading-screen').hidden = true;
    $('app-content').hidden = false;
    $('bottom-nav').hidden = false;

    if (session.isAdmin) {
      const nav = $('bottom-nav');
      if (!document.getElementById('admin-nav')) {
        const button = document.createElement('button');
        button.id = 'admin-nav';
        button.className = 'nav-item';
        button.dataset.page = 'admin';
        button.type = 'button';
        button.innerHTML = '<span>⚙</span><small>Admin</small>';
        nav.appendChild(button);
        button.addEventListener('click', () => setPage('admin'));
      }
    } else {
      const adminButton = $('admin-nav');
      if (adminButton) adminButton.remove();
    }

    $('age-confirmation-placeholder')?.remove();

    if (!session.ageConfirmed) {
      showModal(
        '<p class="eyebrow">ACCOUNT CONFIRMATION</p>' +
        '<h2>Before you dive in</h2>' +
        '<p>Oceanworkers requires users to confirm that they are at least 16 years old. Users under 18 must have parental permission.</p>' +
        '<button class="button button-primary button-full" id="age-confirm-button" type="button">I confirm I am 16 or older</button>'
      );

      $('age-confirm-button').addEventListener('click', confirmAge);
    }
  }

  async function loadSession() {
    const result = await api('/api/session');
    renderSession(result);
    return result;
  }

  async function confirmAge() {
    try {
      await api('/api/confirm-age', { confirm: true });
      closeModal();
      await loadSession();
      toast('Account confirmation saved.');
    } catch (error) {
      showError(error);
    }
  }

  async function loadTasks() {
    $('task-list').innerHTML = '<div class="empty-state">Searching the ocean...</div>';

    try {
      const result = await api('/api/tasks');
      state.tasks = Array.isArray(result.tasks) ? result.tasks : [];
      renderTasks();
    } catch (error) {
      $('task-list').innerHTML = '<div class="empty-state">Could not load tasks. Try again.</div>';
      showError(error);
    }
  }

  function renderTasks() {
    const tasks = state.tasks.filter(task =>
      state.filter === 'all' || task.type === state.filter
    );

    if (!tasks.length) {
      $('task-list').innerHTML =
        '<div class="empty-state">No tasks available in this category right now. Check back later.</div>';
      return;
    }

    $('task-list').innerHTML = tasks.map(task => `
      <article class="task-card">
        <div class="task-top">
          <span class="task-type">${task.type === 'oyster' ? '◉ OYSTER OPPORTUNITY' : '⌁ AVAILABLE TASK'}</span>
          <span class="task-reward">+${pearls(task.reward)} Pearls</span>
        </div>
        <h3>${escapeHtml(task.title)}</h3>
        <p>${escapeHtml(task.description)}</p>
        <div class="task-bottom">
          <span class="task-category">${escapeHtml(task.category || 'General')}</span>
          <button class="button button-small button-secondary" type="button" data-claim="${number(task.id)}">View task →</button>
        </div>
      </article>
    `).join('');

    $('task-list').querySelectorAll('[data-claim]').forEach(button => {
      button.addEventListener('click', () => openTask(number(button.dataset.claim)));
    });
  }

  function openTask(id) {
    const task = state.tasks.find(item => number(item.id) === id);
    if (!task) return;

    const link = task.externalUrl
      ? `<p><a href="${escapeHtml(task.externalUrl)}" target="_blank" rel="noopener noreferrer" style="color:var(--cyan)">Open task destination ↗</a></p>`
      : '';

    showModal(`
      <p class="eyebrow">${task.type === 'oyster' ? 'OYSTER OPPORTUNITY' : 'TASK DETAILS'}</p>
      <h2>${escapeHtml(task.title)}</h2>
      <p>${escapeHtml(task.description)}</p>
      ${task.instructions ? `<div class="task-instructions"><strong>Instructions</strong><p>${escapeHtml(task.instructions)}</p></div>` : ''}
      ${link}
      <p>Reward: <strong style="color:var(--green)">${pearls(task.reward)} Pearls</strong></p>
      <button class="button button-primary button-full" id="claim-task-button" type="button">Claim this task</button>
    `);

    $('claim-task-button').addEventListener('click', () => claimTask(task));
  }

  async function claimTask(task) {
    const button = $('claim-task-button');
    button.disabled = true;

    try {
      const result = await api('/api/task/claim', { taskId: task.id });
      state.currentClaim = {
        id: result.claim.id,
        taskId: task.id,
        title: task.title
      };
      openSubmissionForm();
    } catch (error) {
      button.disabled = false;
      showError(error);
    }
  }

  function openSubmissionForm() {
    const claim = state.currentClaim;
    if (!claim) return;

    showModal(`
      <p class="eyebrow">TASK CLAIMED</p>
      <h2>Submit your proof</h2>
      <p>You have claimed <strong>${escapeHtml(claim.title)}</strong>. Complete the task and provide the requested proof below.</p>
      <form id="submission-form">
        <label for="submission-proof">Your proof</label>
        <textarea id="submission-proof" maxlength="2000" required placeholder="Describe your work or provide the proof URL..."></textarea>
        <p>Rewards remain pending until an administrator reviews and approves your submission.</p>
        <button class="button button-primary button-full" type="submit">Submit for review</button>
      </form>
    `);

    $('submission-form').addEventListener('submit', submitTask);
  }

  async function submitTask(event) {
    event.preventDefault();

    const proof = $('submission-proof').value.trim();
    if (!proof || !state.currentClaim) return;

    const button = event.submitter;
    button.disabled = true;

    try {
      await api('/api/task/submit', {
        claimId: state.currentClaim.id,
        proof
      });

      state.currentClaim = null;
      closeModal();
      toast('Submission received. Your reward is pending review.');
      await loadTasks();
    } catch (error) {
      button.disabled = false;
      showError(error);
    }
  }

  async function loadWallet() {
    $('transaction-list').innerHTML = '<div class="empty-state">Loading wallet...</div>';

    try {
      const result = await api('/api/wallet');

      $('wallet-balance').textContent = pearls(result.balance);
      $('wallet-usd').textContent = '≈ ' + usd(result.usdValue);

      const transactions = Array.isArray(result.transactions) ? result.transactions : [];

      if (!transactions.length) {
        $('transaction-list').innerHTML =
          '<div class="empty-state">No transactions yet. Approved earnings will appear here.</div>';
        return;
      }

      $('transaction-list').innerHTML = transactions.map(item => {
        const amount = number(item.amount);
        const positive = amount >= 0;

        return `
          <div class="transaction-card">
            <div>
              <strong>${escapeHtml(item.description || item.type)}</strong>
              <small>${escapeHtml(dateText(item.date))}</small>
            </div>
            <span class="transaction-amount ${positive ? 'amount-positive' : 'amount-negative'}">
              ${positive ? '+' : ''}${pearls(amount)}
            </span>
          </div>
        `;
      }).join('');
    } catch (error) {
      $('transaction-list').innerHTML = '<div class="empty-state">Unable to load transactions.</div>';
      showError(error);
    }
  }

  async function requestWithdrawal(event) {
    event.preventDefault();

    const amount = $('withdraw-amount').value.trim();
    const network = $('withdraw-network').value;
    const address = $('withdraw-address').value.trim();

    if (!amount || !address) {
      toast('Complete all withdrawal fields.');
      return;
    }

    const button = event.submitter;
    button.disabled = true;

    try {
      await api('/api/withdraw', { amount, network, address });
      $('withdraw-form').reset();
      toast('Withdrawal request submitted. Payment is not yet completed.');
      await loadWallet();
      await loadSession();
    } catch (error) {
      showError(error);
    } finally {
      button.disabled = false;
    }
  }

  async function checkin() {
    const button = $('checkin-button');
    button.disabled = true;

    try {
      const result = await api('/api/check-in');
      toast('You received ' + pearls(result.reward) + ' Pearls.');
      await loadSession();
      await loadWallet();
    } catch (error) {
      showError(error);
    } finally {
      button.disabled = false;
    }
  }

  async function loadReferrals() {
    $('referral-list').innerHTML = '<div class="empty-state">Loading your network...</div>';

    try {
      const result = await api('/api/referrals');
      state.referralLink = result.link || '';

      $('referral-count').textContent = number(result.total);
      $('referral-link').textContent = state.referralLink || 'Referral link unavailable.';

      const referrals = Array.isArray(result.referrals) ? result.referrals : [];

      $('referral-list').innerHTML = referrals.length
        ? referrals.map(item => `
          <div class="transaction-card">
            <div>
              <strong>${escapeHtml(item.name)}</strong>
              <small>${escapeHtml(dateText(item.date))}</small>
            </div>
            <span class="task-type">${escapeHtml(item.status || 'REGISTERED')}</span>
          </div>
        `).join('')
        : '<div class="empty-state">Your referral list is empty. Share your invitation link to get started.</div>';
    } catch (error) {
      $('referral-list').innerHTML = '<div class="empty-state">Unable to load referrals.</div>';
      showError(error);
    }
  }

  async function copyReferral() {
    if (!state.referralLink) {
      toast('Your referral link is not available.');
      return;
    }

    try {
      await navigator.clipboard.writeText(state.referralLink);
      toast('Referral link copied.');
    } catch {
      const input = document.createElement('textarea');
      input.value = state.referralLink;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      input.remove();
      toast('Referral link copied.');
    }
  }

  async function createTask(event) {
    event.preventDefault();

    const payload = {
      title: $('task-title').value.trim(),
      description: $('task-description').value.trim(),
      category: $('task-category').value.trim() || 'general',
      type: $('task-type').value,
      reward: $('task-reward').value,
      instructions: $('task-instructions').value.trim(),
      proofType: $('task-proof').value,
      externalUrl: $('task-url').value.trim(),
      capacity: $('task-capacity').value
        ? Number($('task-capacity').value)
        : null
    };

    const button = event.submitter;
    button.disabled = true;

    try {
      await api('/api/admin/tasks', payload);
      $('create-task-form').reset();
      toast('Task created.');
      await loadTasks();
    } catch (error) {
      showError(error);
    } finally {
      button.disabled = false;
    }
  }

  async function loadAdmin() {
    try {
      const [submissions, withdrawals] = await Promise.all([
        api('/api/admin/submissions'),
        api('/api/admin/withdrawals')
      ]);

      renderAdminSubmissions(submissions.submissions || []);
      renderAdminWithdrawals(withdrawals.withdrawals || []);
    } catch (error) {
      showError(error);
    }
  }

  function renderAdminSubmissions(items) {
    if (!items.length) {
      $('admin-submissions').innerHTML =
        '<div class="empty-state">No submissions awaiting review.</div>';
      return;
    }

    $('admin-submissions').innerHTML = items.map(item => `
      <article class="admin-card">
        <div class="admin-card-top">
          <strong>${escapeHtml(item.task_title)}</strong>
          <span class="task-reward">+${pearls(item.reward_micro / 1000000)}</span>
        </div>
        <p>Worker: ${escapeHtml(item.first_name || item.username || item.telegram_id)}</p>
        <p>Proof: ${escapeHtml(item.proof)}</p>
        <div class="admin-actions">
          <button class="button button-primary" data-review-sub="${number(item.id)}" data-decision="approve" type="button">Approve</button>
          <button class="button button-danger" data-review-sub="${number(item.id)}" data-decision="reject" type="button">Reject</button>
        </div>
      </article>
    `).join('');

    $('admin-submissions').querySelectorAll('[data-review-sub]').forEach(button => {
      button.addEventListener('click', () => reviewSubmission(
        number(button.dataset.reviewSub),
        button.dataset.decision
      ));
    });
  }

  function renderAdminWithdrawals(items) {
    if (!items.length) {
      $('admin-withdrawals').innerHTML =
        '<div class="empty-state">No pending withdrawal requests.</div>';
      return;
    }

    $('admin-withdrawals').innerHTML = items.map(item => `
      <article class="admin-card">
        <strong>Withdrawal #${number(item.id)}</strong>
        <p>Worker: ${escapeHtml(item.first_name || item.username || item.telegram_id)}</p>
        <p>Amount: ${pearls(item.amount_micro / 1000000)} Pearls</p>
        <p>Network: ${escapeHtml(item.network)}</p>
        <p>Address: ${escapeHtml(item.address)}</p>
        <div class="admin-actions">
          <button class="button button-primary" data-review-withdraw="${number(item.id)}" type="button">Process</button>
          <button class="button button-danger" data-reject-withdraw="${number(item.id)}" type="button">Reject</button>
        </div>
      </article>
    `).join('');

    $('admin-withdrawals').querySelectorAll('[data-review-withdraw]').forEach(button => {
      button.addEventListener('click', () => openWithdrawalReview(number(button.dataset.reviewWithdraw)));
    });

    $('admin-withdrawals').querySelectorAll('[data-reject-withdraw]').forEach(button => {
      button.addEventListener('click', () => reviewWithdrawal(number(button.dataset.rejectWithdraw), 'rejected', '', ''));
    });
  }

  async function reviewSubmission(id, decision) {
    let note = '';

    if (decision === 'reject') {
      note = window.prompt('Reason for rejection (optional):') || '';
    }

    try {
      await api('/api/admin/submissions/review', {
        submissionId: id,
        decision,
        note
      });

      toast('Submission ' + (decision === 'approve' ? 'approved.' : 'rejected.'));
      await loadAdmin();
      await loadTasks();
    } catch (error) {
      showError(error);
    }
  }

  function openWithdrawalReview(id) {
    showModal(`
      <p class="eyebrow">WITHDRAWAL PROCESSING</p>
      <h2>Confirm payment</h2>
      <p>Only confirm this after you have actually sent the USDT payment.</p>
      <form id="withdrawal-review-form">
        <label for="transaction-reference">Transaction reference / TXID</label>
        <input id="transaction-reference" maxlength="200" required placeholder="Enter the real transaction ID">
        <label for="withdrawal-note">Admin note (optional)</label>
        <textarea id="withdrawal-note" maxlength="500"></textarea>
        <button class="button button-primary button-full" type="submit">Mark as paid</button>
      </form>
    `);

    $('withdrawal-review-form').addEventListener('submit', async event => {
      event.preventDefault();

      const reference = $('transaction-reference').value.trim();
      const note = $('withdrawal-note').value.trim();

      if (!reference) return;

      try {
        await reviewWithdrawal(id, 'paid', reference, note);
        closeModal();
      } catch (error) {
        showError(error);
      }
    });
  }

  async function reviewWithdrawal(id, decision, transactionReference, note) {
    try {
      await api('/api/admin/withdrawals/review', {
        withdrawalId: id,
        decision,
        transactionReference,
        note
      });

      toast(decision === 'paid'
        ? 'Withdrawal marked as paid.'
        : 'Withdrawal rejected and refunded.');

      await loadAdmin();
    } catch (error) {
      showError(error);
      throw error;
    }
  }

  function bindEvents() {
    document.querySelectorAll('[data-page]').forEach(button => {
      button.addEventListener('click', () => setPage(button.dataset.page));
    });

    $('checkin-button').addEventListener('click', checkin);
    $('withdraw-form').addEventListener('submit', requestWithdrawal);
    $('copy-referral').addEventListener('click', copyReferral);
    $('create-task-form').addEventListener('submit', createTask);

    $('task-filters').querySelectorAll('[data-filter]').forEach(button => {
      button.addEventListener('click', () => {
        state.filter = button.dataset.filter;

        $('task-filters').querySelectorAll('.filter').forEach(item => {
          item.classList.toggle('active', item === button);
        });

        renderTasks();
      });
    });

    $('modal-close').addEventListener('click', closeModal);

    $('modal-backdrop').addEventListener('click', event => {
      if (event.target === $('modal-backdrop')) closeModal();
    });

    $('profile-button').addEventListener('click', () => {
      if (state.session && state.session.isAdmin) {
        setPage('admin');
      } else {
        setPage('wallet');
      }
    });
  }

  async function start() {
    if (!tg || !tg.initData) {
      $('loading-screen').innerHTML =
        '<p>Open Oceanworkers from its Telegram bot to continue.</p>';
      return;
    }

    tg.ready();
    tg.expand();

    if (tg.setHeaderColor) tg.setHeaderColor('#061722');
    if (tg.setBackgroundColor) tg.setBackgroundColor('#061722');

    bindEvents();

    try {
      await loadSession();
      await loadTasks();
    } catch (error) {
      $('loading-screen').innerHTML =
        '<p>Unable to connect to Oceanworkers. Close the app and reopen it.</p>';
      showError(error);
    }

    document.addEventListener('visibilitychange', async () => {
      if (document.visibilityState !== 'visible') return;

      try {
        await loadSession();
        if (state.activePage === 'wallet') await loadWallet();
        if (state.activePage === 'dive') await loadTasks();
      } catch (error) {
        showError(error);
      }
    });
  }

  start();
})();
