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

  /* ---------- storage ---------- */

  const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  const TIME_RE = /^\d{2}:\d{2}$/;
  const inRange = t => Number.isInteger(t) && t >= 1 && t <= C.MAX_TARGET;

  function validShape(s) {
    if (!s || typeof s !== 'object' || Array.isArray(s) || !Array.isArray(s.transactions)) return false;
    if (!s.completed || typeof s.completed !== 'object' || Array.isArray(s.completed)) return false;
    if (s.selected !== null && !inRange(s.selected)) return false;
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

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3400);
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
    $('s-deposited').textContent = fmt(t.deposited);
    $('s-goal').textContent = fmt(t.goal);
    $('s-count').textContent = t.completedCount + ' / ' + C.MAX_TARGET;
    $('s-remaining').textContent = fmt(t.remainingValue);
    $('s-bonus').textContent = fmt(t.bonus);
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

  function renderBoard() {
    const cells = $('grid').children;
    for (let i = 0; i < cells.length; i++) {
      const n = i + 1;
      const c = cells[i];
      c.classList.toggle('done', C.isCompleted(state, n));
      c.classList.toggle('current', state.selected === n);
      c.setAttribute('aria-label', cellLabel(n));
    }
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
  }

  /* ---------- dialog ---------- */

  function openDialog(html, onConfirm) {
    $('dialog-body').innerHTML = html;
    pending = onConfirm;
    $('dialog').showModal();
  }

  $('dialog').addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.getAttribute('data-act');
    const fn = pending;
    $('dialog').close();
    pending = null;
    if (act === 'ok' && fn) fn();
  });
  $('dialog').addEventListener('close', () => { pending = null; });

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
    try {
      const tx = C.deposit(state, amount, {
        id: newId(),
        date: d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()),
        time: pad(d.getHours()) + ':' + pad(d.getMinutes())
      });
      const saved = save();
      render();
      if (C.totals(state).allDone) toast('Challenge complete. Congratulations!');
      else if (saved) toast('Saved ' + fmt(tx.amount) + '. ' + tx.completedTargets.length + (tx.completedTargets.length === 1 ? ' target' : ' targets') + ' completed.');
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
    const n = state.transactions.length;
    const lb = readLastBackup();
    if (!lb) {
      el.textContent = n
        ? 'No backup yet. Your ' + n + (n === 1 ? ' deposit exists' : ' deposits exist') + ' only on this phone.'
        : 'No backup yet.';
      return;
    }
    const have = {};
    state.transactions.forEach(tx => { have[tx.id] = true; });
    const was = {};
    lb.ids.forEach(id => { was[id] = true; });
    const added = state.transactions.filter(tx => !was[tx.id]).length;
    const removed = lb.ids.filter(id => !have[id]).length;
    const changes = added + removed;
    el.textContent = 'Last backup: ' + fmtDateTime(lb.at) + '. ' +
      (changes === 0 ? 'Nothing has changed since.' : changes + (changes === 1 ? ' change' : ' changes') + ' since then. Back up again soon.');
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
        '<dt>Deposits in app now</dt><dd>' + state.transactions.length + '</dd>' +
        '<dt>Total in app now</dt><dd>' + fmt(c.deposited) + '</dd>' +
      '</dl>' +
      '<div class="actions">' +
        '<button class="btn ghost" type="button" data-act="cancel">Cancel</button>' +
        '<button class="btn primary" type="button" data-act="ok">Replace records</button>' +
      '</div>',
      () => {
        try { localStorage.setItem(KEY + '.beforeRestore', JSON.stringify(state)); } catch (e) { /* ignore */ }
        state = parsed.state;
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
        t.completedCount + ' completed targets and ' + fmt(t.bonus) + ' of bonus savings from this app. ' +
        'Download a backup first if you might want them back.</p>' +
      '<label class="field-label" for="reset-confirm">Type RESET to confirm</label>' +
      '<input class="input" id="reset-confirm" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false">' +
      '<div class="actions">' +
        '<button class="btn ghost" type="button" data-act="cancel">Cancel</button>' +
        '<button class="btn danger" type="button" id="reset-ok" data-act="ok" disabled>Erase everything</button>' +
      '</div>',
      () => {
        try { localStorage.setItem(KEY + '.beforeReset', JSON.stringify(state)); } catch (e) { /* ignore */ }
        state = C.createState();
        save();
        render();
        toast('All data erased.');
      }
    );
    $('reset-confirm').addEventListener('input', ev => {
      $('reset-ok').disabled = ev.target.value.trim().toUpperCase() !== 'RESET';
    });
  }

  /* ---------- navigation and start ---------- */

  function show(view) {
    ['home', 'board', 'history', 'data'].forEach(v => { $('view-' + v).hidden = v !== view; });
    document.querySelectorAll('.nav button').forEach(b => {
      if (b.dataset.view === view) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    window.scrollTo(0, 0);
  }

  document.querySelectorAll('.nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));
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
})();
