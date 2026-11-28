'use strict';
/* House cash book – the app (step 3: add form, records, setup, installable) */

// The Apps Script web app. Safe to be public: every call needs the family passcode.
const API_URL = 'https://script.google.com/macros/s/AKfycbyxWgckinBN1tqUFTmM03Tx_k5B2HTUdFBT9EC5WkXHloaTxnJpMGZNCHDU1SDgs0ZTmQ/exec';

const ICONS = { Food:'🍜', Grocery:'🛒', Transportation:'🚗', Household:'🏠', Bills:'🧾', 'Symphony Hills':'🏡', Clothes:'👕',
  Healths:'💊', Entertainment:'🎬', Alcohol:'🍷', Vacations:'✈️', Gift:'🎁', Wedding:'💍', 'Office (Mestron)':'💼',
  'Office (MPT)':'💼', 'Office (Monostech)':'💼', Investment:'📈', Others:'📦', cash_in:'💰', opening:'🏦' };
const PALETTE = ['#ff7b1c','#ff3d8b','#ffc93c','#2ec4b6','#3a86ff','#8b5cf6','#22c55e','#ef4444','#a8a0b0'];
const SOFT = c => c + '22';

// ---------- small helpers ----------
const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const rm = n => 'RM ' + Number(n || 0).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const thisMonth = () => today().slice(0, 7);
const monthLabel = m => new Date(m + '-01T00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const sign = r => r.type === 'expense' ? -Number(r.amount) : Number(r.amount);
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

// Things saved on this phone only.
const local = {
  get(k, d) { try { const v = localStorage.getItem('hcb.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { localStorage.setItem('hcb.' + k, JSON.stringify(v)); },
  del(k) { localStorage.removeItem('hcb.' + k); }
};

let config = local.get('config', null);   // categories, payment methods, members, quick buttons
const monthCache = {};                     // 'YYYY-MM' -> { openBalance, cashIn, spending, closingBalance, records, months }
let knownMonths = [];                      // months that have records, newest first

// ---------- talking to the Google Sheet ----------
// The body is sent as plain text so the browser doesn't need an extra "preflight" request.
async function api(action, data, passcode) {
  const body = Object.assign({ passcode: passcode !== undefined ? passcode : local.get('passcode', ''), action }, data || {});
  let res;
  try { res = await fetch(API_URL, { method: 'POST', body: JSON.stringify(body) }); }
  catch (e) { throw new Error('No internet connection'); }
  if (!res.ok) throw new Error('Server error ' + res.status);
  const j = await res.json();
  if (!j.ok) {
    if (j.error === 'Wrong passcode' && passcode === undefined) {
      local.del('passcode');
      showSetup('The passcode no longer works. Please type the new one.');
    }
    throw new Error(j.error || 'Something went wrong');
  }
  return j;
}

async function loadMonth(m, force) {
  if (!force && monthCache[m]) return monthCache[m];
  const j = await api('list', { month: m });
  monthCache[m] = j;
  knownMonths = j.months || [];
  return j;
}
function forgetMonths() { Object.keys(monthCache).forEach(k => delete monthCache[k]); }

// A month's records, oldest first, each with its running balance.
function withBalance(list) {
  let run = list.openBalance;
  return list.records.map(r => { run += sign(r); return Object.assign({}, r, { bal: run }); });
}

const names = list => (list || []).map(x => String(x.name));
const catNames = () => names(config && config.categories);
const payNames = () => names(config && config.paymentMethods);
const memberNames = () => names(config && config.members);
const catColor = c => PALETTE[Math.max(0, catNames().indexOf(c)) % PALETTE.length];

function fillSelect(sel, list, val, blank) {
  sel.innerHTML = (blank ? '<option value="">Choose…</option>' : '') +
    list.map(n => `<option value="${esc(n)}"${n === val ? ' selected' : ''}>${esc(n)}</option>`).join('');
  // Keep an old value that is no longer in the list (e.g. a hidden category).
  if (val && list.indexOf(val) < 0) sel.insertAdjacentHTML('beforeend', `<option value="${esc(val)}" selected>${esc(val)}</option>`);
}

// ---------- toast ----------
let toastTimer = null, toastUndo = null;
function toast(msg, undo) {
  $('toast-msg').textContent = msg;
  toastUndo = undo || null;
  $('toast-undo').classList.toggle('hidden', !undo);
  $('toast').style.display = 'flex';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').style.display = 'none'; }, undo ? 5000 : 3500);
}
$('toast-undo').onclick = async () => {
  $('toast').style.display = 'none';
  const fn = toastUndo; toastUndo = null;
  if (fn) { try { await fn(); } catch (e) { toast('Undo failed: ' + e.message); } }
};

// ---------- a record form (used by Add and by the editor) ----------
function makeForm(p) {
  const f = {
    type: 'expense',
    setType(t) {
      f.type = t;
      [...$(p + 'seg').children].forEach(b => {
        b.className = b.dataset.type === t ? 'on ' + (t === 'expense' ? 'exp' : 'cin') : '';
      });
      $(p + 'cat-field').classList.toggle('hidden', t !== 'expense');
    },
    fill(r) {
      f.setType(r.type || 'expense');
      $(p + 'date').value = r.date || today();
      $(p + 'item').value = r.item || '';
      $(p + 'amount').value = r.amount ? Number(r.amount).toFixed(2) : '';
      fillSelect($(p + 'pay'), payNames(), r.payment_method || '', true);
      fillSelect($(p + 'cat'), catNames(), r.category || '', true);
    },
    // Returns the record, or null (after saying what is missing).
    read() {
      const item = $(p + 'item').value.trim();
      const amount = Math.round(parseFloat($(p + 'amount').value.replace(/,/g, '')) * 100) / 100;
      const date = $(p + 'date').value;
      const category = f.type === 'expense' ? $(p + 'cat').value : '';
      if (!date) { alert('Please choose the date.'); return null; }
      if (!item) { alert('Please type the item.'); $(p + 'item').focus(); return null; }
      if (!(amount > 0)) { alert('Please type the amount.'); $(p + 'amount').focus(); return null; }
      if (f.type === 'expense' && !category) { alert('Please choose the expense type.'); return null; }
      return { type: f.type, date, item, amount, payment_method: $(p + 'pay').value, category };
    }
  };
  $(p + 'seg').onclick = e => {
    const b = e.target.closest('button');
    if (b && $(p + 'seg').children.length > 1) f.setType(b.dataset.type);
  };
  return f;
}

// ---------- Add screen ----------
const addForm = makeForm('c-');
function flash() { $('c-form').classList.add('flash'); setTimeout(() => $('c-form').classList.remove('flash'), 600); }

$('c-save').onclick = async () => {
  const r = addForm.read(); if (!r) return;
  r.id = newId();
  r.paid_by = local.get('me', '');
  const btn = $('c-save');
  btn.disabled = true; btn.textContent = 'Saving…';
  try {
    await api('add', { record: r });
    local.set('lastPay', r.payment_method);
    // Item and Amount clear; Date, Payment and the expense type stay.
    $('c-item').value = ''; $('c-amount').value = '';
    toast(`Saved ${r.item} · ${r.type === 'expense' ? '−' : '+'}${rm(r.amount)}`, async () => {
      await api('delete', { id: r.id });
      toast('Removed ' + r.item);
      afterChange();
    });
    afterChange();
  } catch (e) {
    alert('Not saved: ' + e.message);
  } finally {
    btn.disabled = false; btn.textContent = 'Save';
  }
};

// Quick buttons: tap fills the form (it does not save).
function renderPresets() {
  const list = (config && config.presets) || [];
  $('presets').innerHTML = list.map((q, i) => {
    const c = catColor(q.category);
    return `<button class="preset" data-i="${i}"><div class="ic" style="background:${SOFT(c)}">${ICONS[q.category] || '📦'}</div>` +
      `<b>${esc(q.label)}</b><span>${rm(q.amount)}</span></button>`;
  }).join('');
}
$('presets').onclick = e => {
  const b = e.target.closest('.preset[data-i]'); if (!b) return;
  const q = config.presets[b.dataset.i];
  addForm.fill({ type: q.type || 'expense', date: $('c-date').value, item: q.item || q.label, amount: q.amount,
    payment_method: q.payment_method, category: q.category });
  flash();
};

// ---------- balance + Home ----------
function showBalance(n) {
  document.querySelectorAll('[data-balance]').forEach(el => {
    const [a, b] = rm(n).split('.');
    el.innerHTML = `${a}.<span class="cents">${b}</span>`;
  });
}

function txRow(r) {
  const c = r.type === 'expense' ? catColor(r.category) : (r.type === 'cash_in' ? '#16a34a' : '#ff7b1c');
  const icon = r.type === 'expense' ? (ICONS[r.category] || '📦') : ICONS[r.type];
  const kind = r.type === 'opening' ? 'Open Balance' : r.type === 'cash_in' ? 'Cash In' : esc(r.category);
  const sub = kind + ' · ' + (r.payment_method ? esc(r.payment_method) : '<span class="out">no payment</span>');
  return `<div class="tx" data-id="${esc(r.id)}"><div class="ic" style="background:${SOFT(c)}">${icon}</div>
    <div class="mid"><div class="t">${esc(r.item)}</div><div class="s">${sub}</div></div>
    <div class="r"><div class="amt ${r.type === 'expense' ? 'out' : 'in'}">${r.type === 'expense' ? '−' : '+'}${rm(r.amount)}</div>
    ${r.bal !== undefined ? `<div class="bal">Bal ${rm(r.bal)}</div>` : ''}</div></div>`;
}

function renderHome(cur) {
  showBalance(cur.closingBalance);
  // An Open Balance record counts as the month's opening money, not as Cash In.
  const openings = cur.records.filter(r => r.type === 'opening').reduce((s, r) => s + Number(r.amount), 0);
  const cashIn = cur.cashIn - openings;
  const diff = cashIn - cur.spending;
  $('hero-sub').textContent = `${diff >= 0 ? '+' : '−'}${rm(Math.abs(diff))} this month`;
  $('open-bal').textContent = rm(cur.openBalance + openings);
  $('m-in').textContent = rm(cashIn);
  $('m-out').textContent = rm(cur.spending);
  const rows = withBalance(cur).reverse().slice(0, 10);
  $('recent').innerHTML = rows.map(txRow).join('') || '<div class="empty">No records this month yet.</div>';
}

async function refreshHome() {
  try { renderHome(await loadMonth(thisMonth(), true)); }
  catch (e) { toast('Could not load: ' + e.message); }
}

// After any add / edit / delete: reload what is on screen.
function afterChange() {
  forgetMonths();
  refreshHome();
  if (!$('screen-records').classList.contains('hidden')) renderRecords();
}

// ---------- Records ----------
let recMonth = thisMonth(), renderToken = 0;

function fillMonthPicker() {
  const months = Array.from(new Set([thisMonth(), recMonth].concat(knownMonths))).sort().reverse();
  $('rec-month').innerHTML = months.map(m => `<option value="${m}"${m === recMonth ? ' selected' : ''}>${monthLabel(m)}</option>`).join('');
}
$('rec-month').onchange = () => { recMonth = $('rec-month').value; $('search').value = ''; renderRecords(); };

let searchTimer = null;
$('search').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(renderRecords, 250); };

const spentOf = rows => rows.filter(r => r.type === 'expense').reduce((s, r) => s + Number(r.amount), 0);
const longDay = d => new Date(d + 'T00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDay = d => new Date(d + 'T00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

async function renderRecords() {
  const token = ++renderToken;
  const q = $('search').value.trim().toLowerCase();
  const box = $('records');
  try {
    if (!q) {
      $('search-info').classList.add('hidden');
      if (!monthCache[recMonth]) box.innerHTML = '<div class="empty">Loading…</div>';
      const list = await loadMonth(recMonth);
      if (token !== renderToken) return;
      fillMonthPicker();
      const rows = withBalance(list).reverse();
      const days = {};
      rows.forEach(r => (days[r.date] = days[r.date] || []).push(r));
      box.innerHTML = Object.keys(days).map(d => `
        <div class="day-head"><span>${longDay(d)}</span><span>Spent <b style="color:var(--text)">${rm(spentOf(days[d]))}</b></span></div>
        <div class="card" style="padding:4px 16px;margin-bottom:6px">${days[d].map(txRow).join('')}</div>`).join('')
        || '<div class="empty">No records in this month.</div>';
      return;
    }

    // Searching: look through every month, newest first, one section per month.
    $('search-info').classList.remove('hidden');
    $('search-info').textContent = '🔎 Searching all months…';
    const months = Array.from(new Set([thisMonth()].concat(knownMonths))).sort().reverse();
    const lists = await Promise.all(months.map(m => loadMonth(m)));
    if (token !== renderToken) return;
    const sections = [];
    let found = 0, spent = 0;
    lists.forEach((list, i) => {
      const rows = withBalance(list).reverse().filter(r =>
        [r.item, r.category, r.payment_method, r.note, r.tags].join(' ').toLowerCase().includes(q));
      if (!rows.length) return;
      found += rows.length; spent += spentOf(rows);
      sections.push(`
        <div class="month-head"><span>${monthLabel(months[i])}</span>
          <span class="muted">${rows.length} found · spent <b style="color:var(--text)">${rm(spentOf(rows))}</b></span></div>
        <div class="card" style="padding:4px 16px;margin-bottom:6px">${rows.map(r =>
          `<div class="tx-date">${shortDay(r.date)}</div>${txRow(r)}`).join('')}</div>`);
    });
    $('search-info').innerHTML = `🔎 Searching <b>all months</b> · ${found} found in ${sections.length} month${sections.length === 1 ? '' : 's'} · spent <b>${rm(spent)}</b>`;
    box.innerHTML = sections.join('') || '<div class="empty">No records found in any month.</div>';
  } catch (e) {
    if (token === renderToken) box.innerHTML = `<div class="empty">Could not load: ${esc(e.message)}</div>`;
  }
}

// ---------- Record editor (tap any record) ----------
const editForm = makeForm('e-');
let editing = null;

function findRecord(id) {
  for (const m of Object.keys(monthCache)) {
    const r = monthCache[m].records.find(x => String(x.id) === id);
    if (r) return r;
  }
  return null;
}
document.addEventListener('click', e => {
  const row = e.target.closest('.tx[data-id]');
  if (row) openEditor(findRecord(row.dataset.id));
});

function openEditor(r) {
  if (!r) return;
  editing = r;
  // Open Balance stays Open Balance; Spending and Cash In can be switched.
  $('e-seg').innerHTML = r.type === 'opening'
    ? '<button data-type="opening">Open Balance</button>'
    : '<button data-type="expense">Spending</button><button data-type="cash_in">Cash In</button>';
  $('e-seg').classList.toggle('single', r.type === 'opening');
  editForm.fill(r);
  $('emodal').classList.remove('hidden');
}
const closeEditor = () => { $('emodal').classList.add('hidden'); editing = null; };
$('e-cancel').onclick = closeEditor;
$('emodal').onclick = e => { if (e.target === $('emodal')) closeEditor(); };

$('e-save').onclick = async () => {
  const r = editForm.read(); if (!r || !editing) return;
  const rec = Object.assign({}, editing, r);
  delete rec.bal;
  const btn = $('e-save'); btn.disabled = true; btn.textContent = 'Saving…';
  try {
    await api('update', { record: rec });
    closeEditor(); toast('Saved changes to ' + rec.item); afterChange();
  } catch (e) { alert('Not saved: ' + e.message); }
  finally { btn.disabled = false; btn.textContent = 'Save'; }
};

$('e-delete').onclick = async () => {
  if (!editing) return;
  const r = editing;
  if (!confirm(`Delete "${r.item}" (${rm(r.amount)}) on ${r.date}?`)) return;
  const btn = $('e-delete'); btn.disabled = true;
  try {
    await api('delete', { id: r.id });
    closeEditor();
    // Undo puts the same record back.
    toast('Deleted ' + r.item, async () => {
      const back = Object.assign({}, r); delete back.bal;
      await api('add', { record: back });
      toast('Restored ' + r.item); afterChange();
    });
    afterChange();
  } catch (e) { alert('Not deleted: ' + e.message); }
  finally { btn.disabled = false; }
};

// ---------- Settings ----------
function applyTheme() {
  const dark = local.get('dark', false);
  document.documentElement.dataset.theme = dark ? 'dark' : '';
  $('theme').classList.toggle('on', dark);
}
$('theme').onclick = () => { local.set('dark', !local.get('dark', false)); applyTheme(); };
$('me').onchange = () => local.set('me', $('me').value);
$('forget').onclick = () => {
  if (!confirm('Forget the passcode on this phone? You will need to type it again.')) return;
  local.del('passcode');
  showSetup('Passcode forgotten. Type it again to reconnect.');
};

// ---------- Navigation ----------
function go(screen) {
  document.querySelectorAll('nav [data-screen]').forEach(x => x.classList.toggle('on', x.dataset.screen === screen));
  ['add', 'home', 'report', 'records', 'settings'].forEach(s => $('screen-' + s).classList.toggle('hidden', s !== screen));
  window.scrollTo(0, 0);
  if (screen === 'records') renderRecords();
}
$('nav').onclick = e => { const b = e.target.closest('[data-screen]'); if (b) go(b.dataset.screen); };
document.querySelectorAll('[data-goto]').forEach(el => el.onclick = () => go(el.dataset.goto));

// ---------- First-time setup ----------
function showSetup(msg) {
  $('app').classList.add('hidden'); $('nav').classList.add('hidden');
  $('screen-setup').classList.remove('hidden');
  $('s-me-box').classList.add('hidden');
  $('s-connect').classList.remove('hidden');
  if (msg) $('setup-msg').textContent = msg;
  $('s-pass').value = '';
}

$('s-connect').onclick = async () => {
  const pass = $('s-pass').value.trim();
  $('s-error').textContent = '';
  if (!pass) { $('s-error').textContent = 'Please type the passcode.'; return; }
  const btn = $('s-connect'); btn.disabled = true; btn.textContent = 'Connecting…';
  try {
    const j = await api('config', {}, pass);
    config = j.config; local.set('config', config);
    local.set('passcode', pass);
    fillSelect($('s-me'), memberNames(), local.get('me', '') || memberNames()[0]);
    btn.classList.add('hidden');
    $('s-me-box').classList.remove('hidden');
  } catch (e) {
    $('s-error').textContent = e.message === 'Wrong passcode' ? 'That passcode is not right. Please check it.' : e.message;
  } finally { btn.disabled = false; btn.textContent = 'Connect'; }
};
$('s-pass').onkeydown = e => { if (e.key === 'Enter') $('s-connect').click(); };
$('s-start').onclick = () => { local.set('me', $('s-me').value); start(); };

// ---------- Start ----------
function renderConfig() {
  renderPresets();
  // Refresh the dropdowns but keep whatever is already typed or chosen.
  if (!$('c-date').value) $('c-date').value = today();
  fillSelect($('c-pay'), payNames(), $('c-pay').value || local.get('lastPay', ''), true);
  fillSelect($('c-cat'), catNames(), $('c-cat').value, true);
  fillSelect($('me'), memberNames(), local.get('me', ''));
}

async function start() {
  $('screen-setup').classList.add('hidden');
  $('app').classList.remove('hidden'); $('nav').classList.remove('hidden');
  document.querySelectorAll('[data-today]').forEach(el => el.textContent = '📅 ' +
    new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
  go('add');
  if (config) renderConfig();          // show the saved lists straight away
  refreshHome();
  try {                                 // then get the latest lists from the sheet
    config = (await api('config')).config;
    local.set('config', config);
    renderConfig();
  } catch (e) { if (!config) toast('Could not load settings: ' + e.message); }
}

applyTheme();
if (local.get('passcode', '') && local.get('me', '')) start(); else showSetup();

// Makes the app installable and lets it open without internet.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
