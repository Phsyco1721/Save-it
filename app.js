/* SAVE IT - screens, storage and events. Savings rules live in core.js. */
(function () {
  'use strict';

  const C = window.SaveItCore;
  const KEY = 'saveit.v1';
  let storageOk = true;
  let loadProblem = false;
  let pending = null;
  let toastTimer = null;

  const $ = id => document.getElementById(id);
  const fmt = n => 'Rs.\u00A0' + n.toLocaleString('en-IN');
  const pad = n => (n < 10 ? '0' : '') + n;
  const listTargets = a => a.map(fmt).join(', ');
  const newId = () => 'tx' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const todayStr = () => { const t = new Date(); return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()); };
  const dateObj = s => { const p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
  const fmtDate = s => dateObj(s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const pctText = p => { const v = Math.floor(p * 10) / 10; return (Number.isInteger(v) ? String(v) : v.toFixed(1)) + '%'; };
  function isRealDate(s) {
    const p = s.split('-').map(Number);
    const t = dateObj(s);
    return t.getFullYear() === p[0] && t.getMonth() === p[1] - 1 && t.getDate() === p[2];
  }

  // Counts a number up or down smoothly. Plain text update when reduced motion is on.
  function tween(el, to, fn) {
    const from = el._shown;
    el._shown = to;
    const token = {};
    el._tw = token;
    if (from === undefined || from === to || reduceMotion) { el.textContent = fn(to); return; }
    const t0 = performance.now();
    const step = now => {
      if (el._tw !== token) return;
      const p = Math.min(1, (now - t0) / 600);
      const v = p >= 1 ? to : Math.round(from + (to - from) * (1 - Math.pow(1 - p, 3)));
      el.textContent = fn(v);
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* ---------- storage ---------- */

  const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME_RE = /^\d{2}:\d{2}$/;
  const inRange = t => Number.isInteger(t) && t >= 1 && t <= C.MAX_TARGET;

  function validShape(s) {
    if (!s || typeof s !== 'object' || Array.isArray(s) || !Array.isArray(s.transactions)) return false;
    if (!s.completed || typeof s.completed !== 'object' || Array.isArray(s.completed)) return false;
    if (s.selected !== null && !inRange(s.selected)) return false;
    if (s.name != null && !(typeof s.name === 'string' && s.name.length <= 30)) return false;
    if (s.goal != null) {
      const g = s.goal;
      if (typeof g !== 'object' || Array.isArray(g)) return false;
      if (typeof g.name !== 'string' || g.name.length > 30) return false;
      if (!Number.isInteger(g.amount) || g.amount < 1 || g.amount > 1000000000) return false;
      if (g.deadline != null && !(typeof g.deadline === 'string' && DATE_RE.test(g.deadline) && isRealDate(g.deadline))) return false;
    }
    const ids = {};
    const txOk = tx => {
      if (!tx || typeof tx !== 'object' || typeof tx.id !== 'string' || !ID_RE.test(tx.id) || ids[tx.id]) return false;
      ids[tx.id] = true;
      if (!(Number.isInteger(tx.amount) && tx.amount > 0)) return false;
      if (!(Number.isInteger(tx.bonus) && tx.bonus >= 0)) return false;
      if (!Number.isInteger(tx.targetValue) || !inRange(tx.selected)) return false;
      if (!Array.isArray(tx.completedTargets) || !tx.completedTargets.every(inRange)) return false;
      if (!Array.isArray(tx.extraTargets) || !tx.extraTargets.every(inRange)) return false;
      if (tx.completedTargets.length !== tx.extraTargets.length + 1 || tx.completedTargets[0] !== tx.selected) return false;
      if (tx.extraTargets.some((t, i) => t !== tx.completedTargets[i + 1])) return false;
      if (tx.date != null && !(typeof tx.date === 'string' && DATE_RE.test(tx.date))) return false;
      if (tx.time != null && !(typeof tx.time === 'string' && TIME_RE.test(tx.time))) return false;
      return true;
    };
    return s.transactions.every(txOk) && Object.keys(s.completed).every(k =>
      inRange(Number(k)) && String(Number(k)) === k && typeof s.completed[k] === 'string' && ID_RE.test(s.completed[k]));
  }

  // Validates, copies field by field into a fresh state, and checks the accounting. Throws if anything is wrong.
  function cleanState(s) {
    if (!validShape(s)) throw new Error('The records in this file are not in the expected format.');
    const st = C.createState();
    st.selected = s.selected;
    if (typeof s.name === 'string' && s.name.trim()) st.name = s.name.trim().slice(0, 30);
    if (s.goal) st.goal = { name: s.goal.name, amount: s.goal.amount, deadline: s.goal.deadline || null };
    Object.keys(s.completed).forEach(k => { st.completed[k] = s.completed[k]; });
    st.transactions = s.transactions.map(tx => ({
      id: tx.id, date: tx.date || null, time: tx.time || null, amount: tx.amount,
      selected: tx.selected, extraTargets: tx.extraTargets.slice(), completedTargets: tx.completedTargets.slice(),
      bonus: tx.bonus, targetValue: tx.targetValue
    }));
    const problems = C.checkInvariants(st);
    if (problems.length) throw new Error('The numbers in this file do not add up (' + problems[0] + ')');
    if (st.selected !== null && C.isCompleted(st, st.selected)) st.selected = null;
    return st;
  }

  function load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); }
    catch (e) { storageOk = false; return C.createState(); }
    if (!raw) return C.createState();
    try {
      return cleanState(JSON.parse(raw));
    } catch (e) {
      loadProblem = true;
      try { localStorage.setItem(KEY + '.unreadable', raw); } catch (_) { /* ignore */ }
      return C.createState();
    }
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
    catch (e) {
      storageOk = false;
      showBanner();
      toast('Could not save. Your browser is blocking storage.');
      return false;
    }
  }

  let state = load();

  /* ---------- small helpers ---------- */

  function toast(msg, ms) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 3400);
  }

  function showBanner() {
    const el = $('banner');
    const parts = [];
    if (loadProblem) parts.push('Your saved data could not be read, so SAVE IT started empty. A copy of the unreadable data is still stored on this phone. Please do not make deposits until we have checked it.');
    if (!storageOk) parts.push('Your browser is blocking storage, so deposits will be lost when you close the app.');
    el.textContent = parts.join(' ');
    el.hidden = parts.length === 0;
  }

  function when(tx) {
    if (!tx.date) return { date: 'Unknown date', time: '' };
    const p = tx.date.split('-').map(Number);
    const q = (tx.time || '00:00').split(':').map(Number);
    const d = new Date(p[0], p[1] - 1, p[2], q[0] || 0, q[1] || 0);
    return {
      date: d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
      time: tx.time ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''
    };
  }

  function explain(tx) {
    const rest = tx.amount - tx.selected;
    if (rest === 0) return fmt(tx.amount) + ' covers your ' + fmt(tx.selected) + ' target exactly.';
    if (tx.extraTargets.length) {
      const n = tx.extraTargets.length;
      return fmt(tx.amount) + ' covers your ' + fmt(tx.selected) + ' target. The other ' + fmt(rest) +
        ' completes ' + (n === 1 ? 'the ' : 'these ') + listTargets(tx.extraTargets) + ' target' + (n > 1 ? 's' : '') + '.';
    }
    return fmt(tx.amount) + ' covers your ' + fmt(tx.selected) + ' target. The other ' + fmt(rest) +
      ' doesn’t match any open target, so it is saved as bonus savings.';
  }

  /* ---------- render ---------- */

  function renderStats() {
    const t = C.totals(state);
    tween($('s-deposited'), t.deposited, fmt);
    $('s-goal').textContent = fmt(t.goal);
    tween($('s-count'), t.completedCount, n => n + ' / ' + C.MAX_TARGET);
    tween($('s-remaining'), t.remainingValue, fmt);
    tween($('s-bonus'), t.bonus, fmt);
    const pct = t.progressPct;
    const label = (Number.isInteger(pct) ? String(pct) : pct.toFixed(1)) + '%';
    $('pct').textContent = label;
    $('bar-fill').style.width = pct + '%';
    $('bar').setAttribute('aria-valuenow', String(Math.round(pct)));
    $('progress-note').textContent = t.completedCount + ' of ' + C.MAX_TARGET + ' targets completed';
  }

  function renderHero() {
    const el = $('hero-body');
    const t = C.totals(state);

    if (t.allDone) {
      el.innerHTML =
        '<p class="label">Challenge complete</p>' +
        '<h2 class="done-title">Congratulations. All 365 targets are saved.</h2>' +
        '<p class="muted">You completed ' + fmt(t.goal) + ' in targets' +
        (t.bonus ? ' and saved ' + fmt(t.bonus) + ' in bonus savings' : '') + '.</p>' +
        '<button class="btn primary" id="pick" type="button" disabled>Pick Random Target</button>';
      return;
    }

    if (state.selected === null) {
      el.innerHTML =
        '<p class="tagline">Build your savings, one number at a time.</p>' +
        '<p class="muted">Pick a random target, then deposit when you have the money.</p>' +
        '<button class="btn primary" id="pick" type="button">Pick Random Target</button>';
    } else {
      el.innerHTML =
        '<p class="label">Your current target</p>' +
        '<p class="target-number" id="target-number"><small>Rs.</small>' + state.selected + '</p>' +
        '<form id="deposit-form" novalidate>' +
          '<label class="field-label" for="amount">Amount you are depositing (Rs.)</label>' +
          '<input class="input" id="amount" type="text" inputmode="numeric" autocomplete="off" placeholder="' + state.selected + ' or more">' +
          '<p class="field-error" id="amount-error" role="alert"></p>' +
          '<button class="btn primary" type="submit">Review deposit</button>' +
        '</form>' +
        '<button class="btn ghost" id="pick" type="button">Pick Random Target</button>';
      $('deposit-form').addEventListener('submit', onReview);
    }
    $('pick').addEventListener('click', onPick);
  }

  function cellLabel(n) {
    if (C.isCompleted(state, n)) return 'Rs. ' + n + ', completed';
    if (state.selected === n) return 'Rs. ' + n + ', current target';
    return 'Rs. ' + n + ', not completed';
  }

  let boardReady = false;
  function renderBoard() {
    const cells = $('grid').children;
    const fresh = [];
    for (let i = 0; i < cells.length; i++) {
      const n = i + 1;
      const c = cells[i];
      const was = c.classList.contains('done');
      const now = C.isCompleted(state, n);
      c.classList.toggle('done', now);
      c.classList.toggle('current', state.selected === n);
      c.setAttribute('aria-label', cellLabel(n));
      if (!was && now) fresh.push(c);
    }
    if (boardReady && !reduceMotion && fresh.length > 0 && fresh.length <= 40) {
      fresh.forEach(c => c.classList.add('burst'));
      setTimeout(() => fresh.forEach(c => c.classList.remove('burst')), 650);
    }
    boardReady = true;
  }

  function renderHistory() {
    const txs = state.transactions.slice().reverse();
    $('history-empty').hidden = txs.length > 0;
    $('history-list').innerHTML = txs.map(tx => {
      const w = when(tx);
      return '<li class="card">' +
        '<div class="tx-head"><div><p class="tx-date">' + w.date + '</p><p class="muted small">' + w.time + '</p></div>' +
        '<p class="tx-amount">' + fmt(tx.amount) + '</p></div>' +
        '<dl class="rows">' +
          '<dt>Selected target</dt><dd>' + fmt(tx.selected) + '</dd>' +
          '<dt>Extra targets completed</dt><dd>' + (tx.extraTargets.length ? listTargets(tx.extraTargets) : 'None') + '</dd>' +
          '<dt>Bonus savings</dt><dd>' + fmt(tx.bonus) + '</dd>' +
          '<dt>Target value completed</dt><dd>' + fmt(tx.targetValue) + '</dd>' +
        '</dl>' +
        '<button class="btn ghost compact" type="button" data-del="' + tx.id + '">Delete this deposit</button>' +
      '</li>';
    }).join('');
  }

  function render() {
    renderStats();
    renderHero();
    renderBoard();
    renderHistory();
    renderBackupStatus();
    renderGreeting();
    renderGoal();
    renderInsights();
    renderReminder();
  }

  /* ---------- dialog ---------- */

  function openDialog(html, onConfirm) {
    $('dialog-body').innerHTML = html;
    pending = onConfirm;
    $('dialog').showModal();
  }

  let lockDialog = false;
  $('dialog').addEventListener('cancel', e => { if (lockDialog) e.preventDefault(); });
  $('dialog').addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.getAttribute('data-act');
    if (act === 'ok' && pending) { if (pending() === false) return; }
    lockDialog = false;
    $('dialog').close();
    pending = null;
  });
  $('dialog').addEventListener('close', () => { pending = null; lockDialog = false; });

  /* ---------- actions ---------- */

  function onPick() {
    const n = C.pickRandom(state);
    if (n === null) { toast('All 365 targets are complete.'); render(); return; }
    save();
    render();
    const num = $('target-number');
    if (num && !reduceMotion) num.classList.add('pop');
  }

  function validateAmount(raw) {
    if (raw === '') return 'Enter the amount you are depositing.';
    if (!/^\d+$/.test(raw)) return 'Use whole numbers only, like ' + (state.selected + 13) + '.';
    const n = Number(raw);
    if (!Number.isSafeInteger(n) || n > 1000000000) return 'That amount is too large.';
    if (n <= 0) return 'The amount must be more than zero.';
    if (n < state.selected) return 'Deposit at least ' + fmt(state.selected) + ' to complete your current target.';
    return '';
  }

  function onReview(e) {
    e.preventDefault();
    const input = $('amount');
    const raw = input.value.trim();
    const msg = validateAmount(raw);
    $('amount-error').textContent = msg;
    input.setAttribute('aria-invalid', msg ? 'true' : 'false');
    if (msg) return;
    const amount = Number(raw);

    let tx;
    try {
      const copy = JSON.parse(JSON.stringify(state));
      tx = C.deposit(copy, amount, { id: 'preview' });
    } catch (err) {
      $('amount-error').textContent = err.message;
      return;
    }

    openDialog(
      '<h2>Confirm deposit</h2>' +
      '<p class="explain">' + explain(tx) + '</p>' +
      '<dl class="rows">' +
        '<dt>Deposit</dt><dd>' + fmt(tx.amount) + '</dd>' +
        '<dt>Selected target</dt><dd>' + fmt(tx.selected) + '</dd>' +
        '<dt>Extra targets completed</dt><dd>' + (tx.extraTargets.length ? listTargets(tx.extraTargets) : 'None') + '</dd>' +
        '<dt>Bonus savings</dt><dd>' + fmt(tx.bonus) + '</dd>' +
      '</dl>' +
      '<div class="actions">' +
        '<button class="btn ghost" type="button" data-act="cancel">Cancel</button>' +
        '<button class="btn primary" type="button" data-act="ok">Save deposit</button>' +
      '</div>',
      () => doDeposit(amount)
    );
  }

  function doDeposit(amount) {
    const d = new Date();
    const before = C.totals(state);
    const goalBefore = goalInfo();
    try {
      const tx = C.deposit(state, amount, {
        id: newId(),
        date: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()),
        time: pad(d.getHours()) + ':' + pad(d.getMinutes())
      });
      const saved = save();
      render();
      const after = C.totals(state);
      const notes = [];
      [10, 25, 50, 75].forEach(th => {
        if (before.progressPct < th && after.progressPct >= th) notes.push('Milestone: ' + th + '% of targets completed.');
      });
      const goalAfter = goalInfo();
      if (goalBefore && !goalBefore.reached && goalAfter && goalAfter.reached) notes.push('Personal goal reached!');
      if (navigator.vibrate) navigator.vibrate(25);
      if (after.allDone) toast('Challenge complete. Congratulations!', 6000);
      else if (saved) {
        toast('Saved ' + fmt(tx.amount) + '. ' + tx.completedTargets.length + (tx.completedTargets.length === 1 ? ' target' : ' targets') +
          ' completed.' + (notes.length ? ' ' + notes.join(' ') : ''), notes.length ? 5500 : 3400);
      }
    } catch (err) {
      toast(err.message);
    }
  }

  function onDelete(id) {
    const tx = state.transactions.find(t => t.id === id);
    if (!tx) return;
    const w = when(tx);
    openDialog(
      '<h2>Delete this deposit?</h2>' +
      '<p class="explain">This removes the ' + fmt(tx.amount) + ' deposit from ' + w.date + '. ' +
        listTargets(tx.completedTargets) + ' will become incomplete again' +
        (tx.bonus ? ', and ' + fmt(tx.bonus) + ' of bonus savings will be removed' : '') +
        '. Your total deposited goes down by ' + fmt(tx.amount) + '. This can’t be undone.</p>' +
      '<div class="actions">' +
        '<button class="btn ghost" type="button" data-act="cancel">Keep it</button>' +
        '<button class="btn danger" type="button" data-act="ok">Delete deposit</button>' +
      '</div>',
      () => {
        try { C.deleteTransaction(state, id); save(); render(); toast('Deposit deleted.'); }
        catch (err) { toast(err.message); }
      }
    );
  }

  /* ---------- board search ---------- */

  function statusFor(n) {
    if (C.isCompleted(state, n)) {
      const tx = state.transactions.find(t => t.id === state.completed[String(n)]);
      const w = tx ? when(tx) : null;
      return fmt(n) + ' is completed' + (w ? ' on ' + w.date + ' in a ' + fmt(tx.amount) + ' deposit.' : '.');
    }
    if (state.selected === n) return fmt(n) + ' is your current target.';
    return fmt(n) + ' is not completed yet.';
  }

  function onSearch() {
    const raw = $('search').value.trim();
    const cells = $('grid').children;
    for (let i = 0; i < cells.length; i++) cells[i].classList.remove('found');
    if (raw === '') { $('search-status').textContent = ''; return; }
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || n < 1 || n > C.MAX_TARGET) {
      $('search-status').textContent = 'Enter a number from 1 to 365.';
      return;
    }
    const cell = cells[n - 1];
    cell.classList.add('found');
    $('search-status').textContent = statusFor(n);
    cell.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  function buildGrid() {
    const frag = document.createDocumentFragment();
    for (let n = 1; n <= C.MAX_TARGET; n++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cell';
      b.textContent = String(n);
      b.dataset.n = String(n);
      frag.appendChild(b);
    }
    $('grid').appendChild(frag);
    $('grid').addEventListener('click', e => {
      const b = e.target.closest('.cell');
      if (b) $('search-status').textContent = statusFor(Number(b.dataset.n));
    });
  }

  /* ---------- backup, restore, reset ---------- */

  function fmtDateTime(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return 'an unknown date';
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' +
      d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }

  function readLastBackup() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY + '.lastBackup'));
      if (v && typeof v.at === 'string' && Array.isArray(v.ids)) return v;
    } catch (e) { /* ignore */ }
    return null;
  }

  function renderBackupStatus() {
    const el = $('backup-status');
    const pill = $('backup-pill');
    const setPill = (kind, text) => { pill.className = 'pill pill-' + kind; pill.textContent = text; };
    const n = state.transactions.length;
    const lb = readLastBackup();
    if (!lb) {
      el.textContent = n
        ? 'No backup yet. Your ' + n + (n === 1 ? ' deposit exists' : ' deposits exist') + ' only on this phone.'
        : 'No backup yet.';
      if (n) setPill('bad', 'Not backed up'); else setPill('neutral', 'Nothing to back up yet');
      return;
    }
    const changes = changesSince(lb);
    el.textContent = 'Last backup: ' + fmtDateTime(lb.at) + '. ' +
      (changes === 0 ? 'Nothing has changed since.' : changes + (changes === 1 ? ' change' : ' changes') + ' since then. Back up again soon.');
    if (changes === 0) setPill('good', 'Backed up');
    else setPill('warn', changes + (changes === 1 ? ' change' : ' changes') + ' not backed up');
  }

  function onBackup() {
    const t = C.totals(state);
    const now = new Date();
    const payload = {
      app: 'SAVE IT',
      format: 1,
      exportedAt: now.toISOString(),
      summary: { deposits: state.transactions.length, targetsCompleted: t.completedCount, totalDeposited: t.deposited, bonusSavings: t.bonus },
      state: state
    };
    const name = 'save-it-backup-' + now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()) + '.json';
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    try {
      localStorage.setItem(KEY + '.lastBackup', JSON.stringify({ at: now.toISOString(), ids: state.transactions.map(tx => tx.id) }));
    } catch (e) { /* ignore */ }
    renderBackupStatus();
    renderReminder();
    toast('Backup file created. Look in your Downloads folder.');
  }

  function setRestoreMsg(text) {
    const el = $('restore-msg');
    el.textContent = text;
    el.hidden = !text;
  }

  function parseBackup(text) {
    if (text.length > 3000000) throw new Error('The file is too large to be a SAVE IT backup.');
    let data;
    try { data = JSON.parse(text); }
    catch (e) { throw new Error('The file could not be read as a backup.'); }
    if (!data || typeof data !== 'object' || data.app !== 'SAVE IT' || data.format !== 1 || !data.state) {
      throw new Error('This is not a SAVE IT backup file.');
    }
    return { exportedAt: data.exportedAt, state: cleanState(data.state) };
  }

  function onRestoreFile(e) {
    const input = e.target;
    const file = input.files && input.files[0];
    if (!file) return;
    setRestoreMsg('');
    const reader = new FileReader();
    reader.onerror = () => {
      input.value = '';
      setRestoreMsg('The file could not be read. Your current records were not changed.');
    };
    reader.onload = () => {
      input.value = '';
      let parsed;
      try { parsed = parseBackup(String(reader.result)); }
      catch (err) { setRestoreMsg(err.message + ' Your current records were not changed.'); return; }
      confirmRestore(parsed);
    };
    reader.readAsText(file);
  }

  function confirmRestore(parsed) {
    const b = C.totals(parsed.state);
    const c = C.totals(state);
    openDialog(
      '<h2>Replace your records?</h2>' +
      '<p class="explain">Restoring replaces everything currently in the app with the records in this backup. The file passed all checks.</p>' +
      '<dl class="rows">' +
        '<dt>Backup made</dt><dd>' + (parsed.exportedAt ? fmtDateTime(parsed.exportedAt) : 'unknown') + '</dd>' +
        '<dt>Deposits in backup</dt><dd>' + parsed.state.transactions.length + '</dd>' +
        '<dt>Targets in backup</dt><dd>' + b.completedCount + ' / ' + C.MAX_TARGET + '</dd>' +
        '<dt>Total in backup</dt><dd>' + fmt(b.deposited) + '</dd>' +
        '<dt>Personal goal in backup</dt><dd>' + (parsed.state.goal ? fmt(parsed.state.goal.amount) : 'None') + '</dd>' +
        '<dt>Deposits in app now</dt><dd>' + state.transactions.length + '</dd>' +
        '<dt>Total in app now</dt><dd>' + fmt(c.deposited) + '</dd>' +
      '</dl>' +
      '<div class="actions">' +
        '<button class="btn ghost" type="button" data-act="cancel">Cancel</button>' +
        '<button class="btn primary" type="button" data-act="ok">Replace records</button>' +
      '</div>',
      () => {
        try { localStorage.setItem(KEY + '.beforeRestore', JSON.stringify(state)); } catch (e) { /* ignore */ }
        const keepName = state.name;
        state = parsed.state;
        if (!state.name && keepName) state.name = keepName;
        save();
        render();
        toast('Backup restored. ' + state.transactions.length + (state.transactions.length === 1 ? ' deposit' : ' deposits') + ' loaded.');
      }
    );
  }

  function onReset() {
    const t = C.totals(state);
    openDialog(
      '<h2>Reset all data?</h2>' +
      '<p class="explain">This erases all ' + state.transactions.length + (state.transactions.length === 1 ? ' deposit' : ' deposits') + ', ' +
        t.completedCount + ' completed targets and ' + fmt(t.bonus) + ' of bonus savings and your personal goal from this app. Your name is kept. ' +
        'Download a backup first if you might want them back.</p>' +
      '<label class="field-label" for="reset-confirm">Type RESET to confirm</label>' +
      '<input class="input" id="reset-confirm" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false">' +
      '<div class="actions">' +
        '<button class="btn ghost" type="button" data-act="cancel">Cancel</button>' +
        '<button class="btn danger" type="button" id="reset-ok" data-act="ok" disabled>Erase everything</button>' +
      '</div>',
      () => {
        try { localStorage.setItem(KEY + '.beforeReset', JSON.stringify(state)); } catch (e) { /* ignore */ }
        const keepName = state.name;
        state = C.createState();
        if (keepName) state.name = keepName;
        save();
        render();
        toast('All data erased.');
      }
    );
    $('reset-confirm').addEventListener('input', ev => {
      $('reset-ok').disabled = ev.target.value.trim().toUpperCase() !== 'RESET';
    });
  }

  /* ---------- name, goal, monthly stats, reminder, share ---------- */

  function greetingWord() {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  }

  function renderGreeting() {
    $('greeting').textContent = state.name ? greetingWord() + ', ' + state.name : '';
    $('name-current').textContent = state.name || 'Not set';
  }

  function askName(first) {
    openDialog(
      '<h2>' + (first ? 'Welcome to SAVE IT' : 'Change your name') + '</h2>' +
      '<p class="explain">' + (first
        ? 'What should we call you? Your name stays on this phone and is used to greet you.'
        : 'This is the name SAVE IT greets you with.') + '</p>' +
      '<label class="field-label" for="name-input">Your name</label>' +
      '<input class="input" id="name-input" type="text" maxlength="30" autocomplete="given-name" autocapitalize="words">' +
      '<p class="field-error" id="name-error" role="alert"></p>' +
      '<div class="actions"' + (first ? ' style="grid-template-columns:1fr"' : '') + '>' +
        (first ? '' : '<button class="btn ghost" type="button" data-act="cancel">Cancel</button>') +
        '<button class="btn primary" type="button" data-act="ok">' + (first ? 'Continue' : 'Save name') + '</button>' +
      '</div>',
      () => {
        const name = $('name-input').value.replace(/\s+/g, ' ').trim().slice(0, 30);
        if (!name) { $('name-error').textContent = 'Please enter your name.'; return false; }
        state.name = name;
        save();
        render();
        toast(first ? 'Welcome, ' + name + '!' : 'Name saved.');
      }
    );
    lockDialog = !!first;
    const input = $('name-input');
    if (!first && state.name) input.value = state.name;
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); $('dialog-body').querySelector('[data-act=ok]').click(); }
    });
    input.focus();
  }

  function goalInfo() {
    const g = state.goal;
    if (!g) return null;
    const dep = C.totals(state).deposited;
    return { g: g, dep: dep, pct: Math.min(100, dep / g.amount * 100), remaining: Math.max(0, g.amount - dep), reached: dep >= g.amount };
  }

  function renderGoal() {
    const info = goalInfo();
    const mini = $('goal-mini');
    const card = $('goal-card');
    if (!info) {
      mini.hidden = true;
      card.innerHTML =
        '<h3>Personal goal</h3>' +
        '<p class="muted">Set an amount you want to save, with an optional name and deadline. Your progress follows your total deposited.</p>' +
        '<button class="btn primary" id="goal-set" type="button">Set a goal</button>';
      $('goal-set').addEventListener('click', openGoalDialog);
      return;
    }
    const g = info.g;
    const title = g.name ? esc(g.name) : 'My goal';
    mini.hidden = false;
    mini.innerHTML =
      '<div class="progress-head"><span>' + title + '</span><strong>' + pctText(info.pct) + '</strong></div>' +
      '<div class="bar"><div class="fill" style="width:' + info.pct + '%"></div></div>' +
      '<p class="muted small">' + fmt(info.dep) + ' of ' + fmt(g.amount) + '</p>';

    let line = '';
    if (info.reached) line = 'Goal reached. Congratulations!';
    else if (g.deadline) {
      const days = Math.round((dateObj(g.deadline) - dateObj(todayStr())) / 86400000);
      if (days < 0) line = 'The deadline passed ' + (-days) + (days === -1 ? ' day' : ' days') + ' ago.';
      else if (days === 0) line = 'The deadline is today. You still need ' + fmt(info.remaining) + '.';
      else line = days + (days === 1 ? ' day' : ' days') + ' left. Save about ' + fmt(Math.ceil(info.remaining / days)) + ' a day to make it.';
    }
    card.innerHTML =
      '<h3>' + title + '</h3>' +
      '<p class="goal-amount">' + fmt(info.dep) + ' <span>of ' + fmt(g.amount) + '</span></p>' +
      '<div class="bar"><div class="fill" style="width:' + info.pct + '%"></div></div>' +
      '<p class="muted small">' + pctText(info.pct) + ' there' + (info.reached ? '' : '. ' + fmt(info.remaining) + ' to go.') + '</p>' +
      (g.deadline ? '<p class="small goal-card-line">Deadline: ' + fmtDate(g.deadline) + '</p>' : '') +
      (line ? '<p class="small goal-card-line">' + line + '</p>' : '') +
      '<div class="goal-actions" style="margin-top:12px">' +
        '<button class="btn ghost compact" id="goal-edit" type="button">Edit goal</button>' +
        '<button class="btn outline-danger compact" id="goal-remove" type="button">Remove goal</button>' +
      '</div>';
    $('goal-edit').addEventListener('click', openGoalDialog);
    $('goal-remove').addEventListener('click', () => {
      openDialog(
        '<h2>Remove your goal?</h2><p class="explain">Your deposits and targets are not affected. Only the goal is removed.</p>' +
        '<div class="actions"><button class="btn ghost" type="button" data-act="cancel">Keep it</button>' +
        '<button class="btn danger" type="button" data-act="ok">Remove goal</button></div>',
        () => { delete state.goal; save(); render(); toast('Goal removed.'); }
      );
    });
  }

  function openGoalDialog() {
    const g = state.goal;
    openDialog(
      '<h2>Personal goal</h2>' +
      '<label class="field-label" for="goal-name">Name (optional)</label>' +
      '<input class="input" id="goal-name" type="text" maxlength="30" autocomplete="off" placeholder="New phone">' +
      '<label class="field-label" for="goal-amount">Amount to save (Rs.)</label>' +
      '<input class="input" id="goal-amount" type="text" inputmode="numeric" autocomplete="off" placeholder="20000">' +
      '<label class="field-label" for="goal-date">Deadline (optional)</label>' +
      '<input class="input" id="goal-date" type="date" min="' + todayStr() + '">' +
      '<p class="field-error" id="goal-error" role="alert"></p>' +
      '<div class="actions"><button class="btn ghost" type="button" data-act="cancel">Cancel</button>' +
      '<button class="btn primary" type="button" data-act="ok">Save goal</button></div>',
      () => {
        const err = $('goal-error');
        const raw = $('goal-amount').value.trim();
        if (!/^\d+$/.test(raw) || Number(raw) < 1) { err.textContent = 'Enter the amount as a whole number of rupees, like 20000.'; return false; }
        const amount = Number(raw);
        if (amount > 1000000000) { err.textContent = 'That amount is too large.'; return false; }
        const date = $('goal-date').value;
        if (date && (!DATE_RE.test(date) || !isRealDate(date) || date < todayStr())) {
          err.textContent = 'Choose a deadline that is today or later, or leave it empty.';
          return false;
        }
        state.goal = { name: $('goal-name').value.replace(/\s+/g, ' ').trim().slice(0, 30), amount: amount, deadline: date || null };
        save();
        render();
        toast('Goal saved.');
      }
    );
    if (g) {
      $('goal-name').value = g.name;
      $('goal-amount').value = String(g.amount);
      $('goal-date').value = g.deadline || '';
    }
  }

  function monthKeyLabel(key) {
    const p = key.split('-').map(Number);
    return new Date(p[0], p[1] - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
  }

  function monthData() {
    const map = {};
    state.transactions.forEach(tx => {
      if (!tx.date) return;
      const k = tx.date.slice(0, 7);
      const m = map[k] || (map[k] = { key: k, deposits: 0, amount: 0, targets: 0, bonus: 0 });
      m.deposits += 1;
      m.amount += tx.amount;
      m.targets += tx.completedTargets.length;
      m.bonus += tx.bonus;
    });
    const keys = Object.keys(map).sort();
    if (!keys.length) return [];
    let y = Number(keys[0].slice(0, 4));
    let mo = Number(keys[0].slice(5, 7));
    const now = new Date();
    let ey = now.getFullYear();
    let em = now.getMonth() + 1;
    const lastY = Number(keys[keys.length - 1].slice(0, 4));
    const lastM = Number(keys[keys.length - 1].slice(5, 7));
    if (lastY > ey || (lastY === ey && lastM > em)) { ey = lastY; em = lastM; }
    const out = [];
    while (y < ey || (y === ey && mo <= em)) {
      const k = y + '-' + pad(mo);
      out.push(map[k] || { key: k, deposits: 0, amount: 0, targets: 0, bonus: 0 });
      mo += 1;
      if (mo > 12) { mo = 1; y += 1; }
    }
    return out;
  }

  function renderInsights() {
    const months = monthData();
    const nowKey = todayStr().slice(0, 7);
    const cur = months.find(m => m.key === nowKey) || { deposits: 0, amount: 0, targets: 0, bonus: 0 };
    $('this-month').innerHTML =
      '<dt>Deposited</dt><dd>' + fmt(cur.amount) + '</dd>' +
      '<dt>Deposits made</dt><dd>' + cur.deposits + '</dd>' +
      '<dt>Targets completed</dt><dd>' + cur.targets + '</dd>' +
      '<dt>Bonus savings</dt><dd>' + fmt(cur.bonus) + '</dd>';

    const txs = state.transactions;
    const days = {};
    txs.forEach(tx => { if (tx.date) days[tx.date] = true; });
    const dated = txs.filter(tx => tx.date);
    const last = dated.length ? dated[dated.length - 1].date : null;
    const total = txs.reduce((s, tx) => s + tx.amount, 0);
    const biggest = txs.reduce((m, tx) => Math.max(m, tx.amount), 0);
    $('insights').innerHTML =
      '<div class="card stat"><p class="k">Average deposit</p><p class="v">' + (txs.length ? fmt(Math.round(total / txs.length)) : '-') + '</p></div>' +
      '<div class="card stat"><p class="k">Biggest deposit</p><p class="v">' + (txs.length ? fmt(biggest) : '-') + '</p></div>' +
      '<div class="card stat"><p class="k">Days with deposits</p><p class="v">' + Object.keys(days).length + '</p></div>' +
      '<div class="card stat"><p class="k">Last deposit</p><p class="v small-v">' + (last ? fmtDate(last) : '-') + '</p></div>';

    const shown = months.slice(-12);
    $('month-empty').hidden = shown.length > 0;
    const max = shown.reduce((m, x) => Math.max(m, x.amount), 0) || 1;
    $('month-list').innerHTML = shown.slice().reverse().map(m =>
      '<li class="mrow"><div class="mrow-head"><span>' + monthKeyLabel(m.key) + '</span><strong>' + fmt(m.amount) + '</strong></div>' +
      '<div class="bar"><div class="fill" data-w="' + (m.amount / max * 100) + '" style="width:' + (m.amount / max * 100) + '%"></div></div>' +
      '<p class="muted small">' + m.deposits + (m.deposits === 1 ? ' deposit, ' : ' deposits, ') + m.targets + (m.targets === 1 ? ' target completed' : ' targets completed') + '</p></li>'
    ).join('');
  }

  function animateBars() {
    if (reduceMotion) return;
    const fills = document.querySelectorAll('#month-list .fill');
    fills.forEach(f => { f.style.width = '0'; });
    requestAnimationFrame(() => requestAnimationFrame(() => fills.forEach(f => { f.style.width = f.dataset.w + '%'; })));
  }

  function changesSince(lb) {
    const have = {};
    state.transactions.forEach(tx => { have[tx.id] = true; });
    const was = {};
    lb.ids.forEach(id => { was[id] = true; });
    return state.transactions.filter(tx => !was[tx.id]).length + lb.ids.filter(id => !have[id]).length;
  }

  function renderReminder() {
    const el = $('backup-reminder');
    const n = state.transactions.length;
    let msg = '';
    if (n) {
      const lb = readLastBackup();
      if (!lb) msg = 'You have not backed up yet. Your ' + n + (n === 1 ? ' deposit exists' : ' deposits exist') + ' only on this phone.';
      else {
        const changes = changesSince(lb);
        const age = (Date.now() - new Date(lb.at).getTime()) / 86400000;
        if (changes >= 3) msg = changes + ' changes since your last backup.';
        else if (changes > 0 && age >= 7) msg = 'Your last backup is ' + Math.floor(age) + ' days old.';
      }
    }
    el.hidden = !msg;
    $('reminder-text').textContent = msg;
  }

  function renderStorageStatus() {
    const el = $('storage-status');
    if (!(navigator.storage && navigator.storage.persisted)) { el.textContent = ''; return; }
    navigator.storage.persisted().then(p => {
      el.textContent = p
        ? 'Protected storage is on. Android is less likely to clear your records automatically.'
        : 'Protected storage is off, so Android could clear your records if the phone runs very low on space. Back up often.';
    }).catch(() => { el.textContent = ''; });
  }

  function onShare() {
    const url = new URL('./', window.location.href).href;
    const data = { title: 'SAVE IT', text: 'Try SAVE IT, a 365-day savings challenge. Build your savings, one number at a time.', url: url };
    if (navigator.share) { navigator.share(data).catch(() => { /* cancelled */ }); return; }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => toast('Link copied.'), () => toast('Could not copy. The link is ' + url));
    } else toast('The link is ' + url);
  }

  /* ---------- navigation and start ---------- */

  const VIEWS = ['home', 'board', 'history', 'stats', 'data'];
  let current = 'home';

  function show(view) {
    const dir = Math.sign(VIEWS.indexOf(view) - VIEWS.indexOf(current));
    current = view;
    VIEWS.forEach(v => { $('view-' + v).hidden = v !== view; });
    document.querySelectorAll('.nav button').forEach(b => {
      if (b.dataset.view === view) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    const el = $('view-' + view);
    el.classList.remove('enter-l', 'enter-r');
    if (dir && !reduceMotion) { void el.offsetWidth; el.classList.add(dir > 0 ? 'enter-r' : 'enter-l'); }
    window.scrollTo(0, 0);
    if (view === 'stats') animateBars();
  }

  function go(step) {
    const i = VIEWS.indexOf(current) + step;
    if (i >= 0 && i < VIEWS.length) show(VIEWS[i]);
  }

  document.querySelectorAll('.nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));

  // Swipe left or right to move between tabs. Screen edges are left alone so Android's back gesture still works.
  let sx = 0, sy = 0, st = 0, tracking = false;
  document.addEventListener('touchstart', e => {
    tracking = false;
    if (e.touches.length !== 1 || $('dialog').open) return;
    const t = e.touches[0];
    if (t.clientX < 24 || t.clientX > window.innerWidth - 24) return;
    if (e.target.closest && e.target.closest('input, textarea, select, .nav, dialog, .update-bar')) return;
    sx = t.clientX; sy = t.clientY; st = Date.now(); tracking = true;
  }, { passive: true });
  document.addEventListener('touchend', e => {
    if (!tracking) return;
    tracking = false;
    const t = e.changedTouches[0];
    const dx = t.clientX - sx;
    const dy = t.clientY - sy;
    if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.6 && Date.now() - st < 700) go(dx < 0 ? 1 : -1);
  }, { passive: true });

  $('goal-mini').addEventListener('click', () => show('stats'));
  $('reminder-btn').addEventListener('click', onBackup);
  $('btn-name').addEventListener('click', () => askName(false));
  $('btn-share').addEventListener('click', onShare);
  $('search').addEventListener('input', onSearch);
  $('btn-backup').addEventListener('click', onBackup);
  $('btn-restore').addEventListener('click', () => $('restore-file').click());
  $('restore-file').addEventListener('change', onRestoreFile);
  $('btn-reset').addEventListener('click', onReset);
  $('history-list').addEventListener('click', e => {
    const b = e.target.closest('[data-del]');
    if (b) onDelete(b.getAttribute('data-del'));
  });

  /* ---------- offline support and updates ---------- */

  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) $('update-bar').hidden = false;
    });
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' })
        .catch(() => { /* offline support is optional; the app still works without it */ });
    });
    $('btn-update').addEventListener('click', () => window.location.reload());
  }

  buildGrid();
  showBanner();
  render();
  renderStorageStatus();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(renderStorageStatus).catch(() => { /* optional */ });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { renderGreeting(); renderReminder(); } });

  // Loading screen: shown for a moment on every launch, then fades out. First launch asks for a name.
  if (state.name) $('splash-hello').textContent = 'Welcome back, ' + state.name;
  const splash = $('splash');
  const wait = Math.max(0, 1300 - (Date.now() - (window.__t0 || Date.now())));
  setTimeout(() => {
    splash.classList.add('hide');
    setTimeout(() => { splash.hidden = true; }, 500);
    if (!state.name) askName(true);
  }, wait);
})();
