/* SAVE IT - core savings engine. Pure logic, no browser code. */
(function (root) {
  'use strict';

  const MAX_TARGET = 365;
  const TOTAL_GOAL = MAX_TARGET * (MAX_TARGET + 1) / 2; // 66,795

  function createState() {
    return { version: 1, selected: null, completed: {}, transactions: [] };
  }

  function isCompleted(state, t) {
    return Object.prototype.hasOwnProperty.call(state.completed, String(t));
  }

  function remainingTargets(state) {
    const open = [];
    for (let t = 1; t <= MAX_TARGET; t++) if (!isCompleted(state, t)) open.push(t);
    return open;
  }

  // Random pick from incomplete targets only. Sets state.selected. Returns null when all 365 are done.
  function pickRandom(state, rng) {
    const open = remainingTargets(state);
    if (open.length === 0) { state.selected = null; return null; }
    const r = rng ? rng() : Math.random();
    state.selected = open[Math.floor(r * open.length)];
    return state.selected;
  }

  // Find distinct values from `values` that sum exactly to `amount`. Returns array or null.
  function findExactCombination(values, amount) {
    if (amount === 0) return [];
    const reach = new Array(amount + 1).fill(-2); // -2 unreachable, -1 sum zero, else item index
    reach[0] = -1;
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      for (let s = amount; s >= v; s--) {
        if (reach[s] === -2 && reach[s - v] !== -2) reach[s] = i;
      }
    }
    if (reach[amount] === -2) return null;
    const picked = [];
    let s = amount;
    while (s > 0) {
      const i = reach[s];
      picked.push(values[i]);
      s -= values[i];
    }
    return picked.sort((a, b) => a - b);
  }

  // Leftover rule: a single matching open target first; otherwise an exact combination; otherwise null (becomes bonus).
  function distribute(open, remainder) {
    if (remainder === 0) return [];
    if (open.indexOf(remainder) !== -1) return [remainder];
    return findExactCombination(open, remainder);
  }

  function deposit(state, amount, meta) {
    meta = meta || {};
    if (!Number.isInteger(amount) || amount <= 0) throw new Error('Enter a whole-rupee amount greater than zero.');
    if (!meta.id) throw new Error('Transaction id required.');
    const S = state.selected;
    if (!Number.isInteger(S)) throw new Error('Pick a target first.');
    if (isCompleted(state, S)) throw new Error('This target is already completed.');
    if (amount < S) throw new Error('Deposit must be at least Rs. ' + S + '.');

    const remainder = amount - S;
    const open = remainingTargets(state).filter(t => t !== S);
    const combo = distribute(open, remainder);
    const extra = combo || [];
    const bonus = combo ? 0 : remainder;
    const completedTargets = [S].concat(extra);

    for (const t of completedTargets) state.completed[String(t)] = meta.id;

    const tx = {
      id: meta.id,
      date: meta.date || null,
      time: meta.time || null,
      amount: amount,
      selected: S,
      extraTargets: extra,
      completedTargets: completedTargets,
      bonus: bonus,
      targetValue: completedTargets.reduce((a, b) => a + b, 0)
    };
    state.transactions.push(tx);
    state.selected = null;
    return tx;
  }

  // Reverses a transaction: frees exactly the targets it completed. Bonus disappears with it.
  function deleteTransaction(state, id) {
    const idx = state.transactions.findIndex(t => t.id === id);
    if (idx === -1) throw new Error('Transaction not found.');
    for (const k of Object.keys(state.completed)) {
      if (state.completed[k] === id) delete state.completed[k];
    }
    state.transactions.splice(idx, 1);
  }

  function totals(state) {
    let deposited = 0, bonus = 0;
    for (const tx of state.transactions) { deposited += tx.amount; bonus += tx.bonus; }
    const keys = Object.keys(state.completed);
    let completedValue = 0;
    for (const k of keys) completedValue += Number(k);
    return {
      goal: TOTAL_GOAL,
      deposited: deposited,
      bonus: bonus,
      completedCount: keys.length,
      completedValue: completedValue,
      remainingValue: TOTAL_GOAL - completedValue,
      progressPct: keys.length / MAX_TARGET * 100,
      allDone: keys.length === MAX_TARGET
    };
  }

  // Returns a list of problems. Empty list means the accounting is sound.
  function checkInvariants(state) {
    const problems = [];
    const seen = {};
    let deposited = 0, bonus = 0;
    for (const tx of state.transactions) {
      deposited += tx.amount;
      bonus += tx.bonus;
      if (tx.targetValue + tx.bonus !== tx.amount) problems.push('Transaction ' + tx.id + ' does not add up.');
      for (const t of tx.completedTargets) {
        if (seen[t]) problems.push('Target ' + t + ' counted twice.');
        seen[t] = tx.id;
        if (state.completed[String(t)] !== tx.id) problems.push('Target ' + t + ' ownership mismatch.');
      }
    }
    const keys = Object.keys(state.completed);
    if (keys.length !== Object.keys(seen).length) problems.push('Completed list does not match transactions.');
    let completedValue = 0;
    for (const k of keys) completedValue += Number(k);
    if (deposited !== completedValue + bonus) problems.push('Deposits do not equal completed value plus bonus.');
    return problems;
  }

  const api = {
    MAX_TARGET, TOTAL_GOAL, createState, isCompleted, remainingTargets, pickRandom,
    findExactCombination, deposit, deleteTransaction, totals, checkInvariants
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SaveItCore = api;
})(typeof window !== 'undefined' ? window : globalThis);
