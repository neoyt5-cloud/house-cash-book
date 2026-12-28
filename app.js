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
let knownMonths = [];                      // months that have records, newest first

// ---------- talking to the Google Sheet ----------
// The body is sent as plain text so the browser doesn't need an extra "preflight" request.
async function api(action, data, passcode) {
  const body = Object.assign({ passcode: passcode !== undefined ? passcode : local.get('passcode', ''), action }, data || {});
  let res;
  try { res = await fetch(API_URL, { method: 'POST', body: JSON.stringify(body) }); }
  catch (e) { const err = new Error('No internet connection'); err.offline = true; throw err; }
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

// ---------- the phone's own copy of the records ----------
// The app always reads this copy, so every screen opens at once, even without internet.
//   store.server : the records as the sheet had them at the last sync (null = never synced on this phone)
//   store.outbox : changes made on this phone that the sheet doesn't have yet, oldest first
// What you see = the sheet's copy with the outbox laid on top. syncNow() sends the outbox
// and brings back every record (your partner's, the 6am recurring items, hand edits in the sheet).
const store = {
  server: local.get('records', null),
  outbox: local.get('outbox', []),
  syncedAt: local.get('syncedAt', '')
};
// Records saved by the earlier offline queue move into the outbox.
(function () {
  const old = local.get('queue', []);
  if (old.length) { old.forEach(r => store.outbox.push({ op: 'add', record: r })); local.set('outbox', store.outbox); }
  local.del('queue');
})();

let view = null;   // allRecords() result, until something changes
const opId = o => String(o.op === 'delete' ? o.id : o.record.id);

function allRecords() {
  if (view) return view;
  const map = new Map((store.server || []).map(r => [String(r.id), r]));
  store.outbox.forEach(o => {
    const id = opId(o);
    if (o.op === 'delete') { map.delete(id); return; }
    map.set(id, Object.assign({}, map.get(id) || {}, o.record, o.error ? { _error: o.error } : { _pending: true }));
  });
  return (view = [...map.values()]);
}
const hasData = () => store.server !== null || store.outbox.length > 0;

// A record's time of day ("14:30"): the time typed on the record, or else the phone's
// local time when it was entered (older records, the 6am recurring items).
const nowTime = () => new Date().toTimeString().slice(0, 5);
const goodTime = t => /^\d{2}:\d{2}$/.test(String(t || ''));
function timeOf(r) {
  if (goodTime(r.time)) return r.time;
  const d = new Date(r.created_at || '');
  return isNaN(d) ? '' : d.toTimeString().slice(0, 5);
}
// The Time box is two pickers (hour 00–23, minute 00–59), so it is always 24-hour on every phone.
// "--" in either one means no time.
const pad2 = n => String(n).padStart(2, '0');
['c-', 'e-'].forEach(p => {
  const opts = n => '<option value="">--</option>' + Array.from({ length: n }, (_, i) => `<option>${pad2(i)}</option>`).join('');
  $(p + 'time-h').innerHTML = opts(24);
  $(p + 'time-m').innerHTML = opts(60);
});
function getTime(p) {
  const h = $(p + 'time-h').value, m = $(p + 'time-m').value;
  return h && m ? h + ':' + m : h ? h + ':00' : '';
}
function setTime(p, t) {
  const ok = goodTime(t);
  $(p + 'time-h').value = ok ? t.slice(0, 2) : '';
  $(p + 'time-m').value = ok ? t.slice(3, 5) : '';
}

// Oldest first: by date, then by time, then by when it was entered.
function dayOrder(a, b) {
  return String(a.date).localeCompare(String(b.date)) || timeOf(a).localeCompare(timeOf(b)) ||
    String(a.created_at || '').localeCompare(String(b.created_at || ''));
}

// One month, worked out on the phone (the same sums the sheet's "list" used to do).
function monthData(m) {
  const all = allRecords();
  const r2 = n => Math.round(n * 100) / 100;
  let openBalance = 0, openingIn = 0, cashIn = 0, spending = 0;
  const records = [];
  all.forEach(r => {
    const k = String(r.date).slice(0, 7);
    if (k < m) openBalance += sign(r);
    else if (k === m) records.push(r);
  });
  records.sort(dayOrder);
  records.forEach(r => {
    const a = Number(r.amount) || 0;
    if (r.type === 'expense') spending += a; else if (r.type === 'opening') openingIn += a; else cashIn += a;
  });
  knownMonths = [...new Set(all.map(r => String(r.date).slice(0, 7)))].filter(x => /^\d{4}-\d{2}$/.test(x)).sort().reverse();
  return { month: m, openBalance: r2(openBalance), openingIn: r2(openingIn), cashIn: r2(cashIn), spending: r2(spending),
    closingBalance: r2(openBalance + openingIn + cashIn - spending), records, months: knownMonths };
}
async function loadMonth(m) { return monthData(m); }

// A change made on this phone: shown at once, then sent to the sheet.
// Changes to the same record are merged while they wait, so the sheet gets as few as possible.
// Changes already on their way (inFlight) are left alone.
const inFlight = new Set();
function queueChange(o, quiet) {   // quiet: one of many; the caller saves and redraws once at the end
  const id = opId(o), waiting = x => !inFlight.has(x) && opId(x) === id;
  const ob = store.outbox;
  const add = ob.findIndex(x => x.op === 'add' && waiting(x));
  if (o.op === 'update') {
    const upd = ob.findIndex(x => x.op === 'update' && waiting(x));
    if (add >= 0) ob[add] = { op: 'add', record: Object.assign({}, ob[add].record, o.record) };
    else if (upd >= 0) ob[upd] = o;
    else ob.push(o);
  } else if (o.op === 'delete') {
    // Never reached the sheet: just forget it. Otherwise drop its waiting edits and send the delete.
    store.outbox = ob.filter(x => !(waiting(x) && (x.op === 'update' || (add >= 0 && x.op === 'add'))));
    if (add < 0) store.outbox.push(o);
  } else {
    // Adding back a record whose delete hasn't been sent (Undo): cancel the delete instead.
    const del = ob.findIndex(x => x.op === 'delete' && waiting(x));
    if (del >= 0) { ob.splice(del, 1); ob.push({ op: 'update', record: o.record }); }
    else ob.push(o);
  }
  if (quiet) return;
  saveOutbox();
  afterChange();
  syncSoon();
}
function queueChanges(list) {
  list.forEach(o => queueChange(o, true));
  saveOutbox(); afterChange(); syncSoon();
}
function saveOutbox() { view = null; local.set('outbox', store.outbox); showSyncBadge(); }

// Sends the outbox and brings back every record, in one call.
let syncing = false, syncAgain = false, syncError = '', syncTimer = null;
function syncSoon() { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 300); }
async function syncNow() {
  if (syncing) { syncAgain = true; return; }
  if (!navigator.onLine) { showSyncBadge(); return; }
  syncing = true; showSyncBadge();
  const sent = store.outbox.slice();
  sent.forEach(o => inFlight.add(o));
  try {
    const j = await api('sync', { ops: sent.map(o => o.op === 'delete' ? { op: 'delete', id: o.id }
      : { op: o.op, record: cleanRecord(o.record) }) });
    const failed = new Map();
    (j.results || []).forEach((res, i) => { if (res && res.error) failed.set(sent[i], res.error); });
    store.outbox = store.outbox.filter(o => !inFlight.has(o) || failed.has(o));
    store.outbox.forEach(o => { if (failed.has(o)) o.error = failed.get(o); });
    syncError = failed.size ? [...failed.values()][0] : '';
    if (failed.size) toast('Could not sync: ' + syncError);
    store.server = j.records || [];
    store.syncedAt = new Date().toISOString();
    local.set('records', store.server);
    local.set('syncedAt', store.syncedAt);
    saveOutbox();
    afterChange();
  } catch (e) {
    if (!e.offline) { syncError = e.message; toast('Could not sync: ' + e.message); }
  } finally {
    sent.forEach(o => inFlight.delete(o));
    syncing = false; showSyncBadge();
    if (syncAgain) { syncAgain = false; syncSoon(); }
  }
}
// Only the sheet's own fields are sent (not the phone's notes like the running balance).
function cleanRecord(r) {
  const c = Object.assign({}, r);
  ['bal', '_pending', '_error'].forEach(k => delete c[k]);
  return c;
}

function showSyncBadge() {
  const n = store.outbox.length;
  const b = $('sync-badge');
  b.classList.toggle('hidden', !n);
  document.body.classList.toggle('has-queue', !!n);
  const bad = store.outbox.some(o => o.error) || (!!syncError && !!n);
  b.classList.toggle('err', bad);
  b.textContent = syncing ? `⏳ Syncing ${n}…` : bad ? `⚠️ ${n} not synced · tap` : `⏳ ${n} waiting to sync`;
  showSyncStatus();
}

// The small line under the balance on Home: when this phone last got the sheet's records.
function syncWhen(iso) {
  const d = new Date(iso);
  if (!iso || isNaN(d)) return '';
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const y = new Date(); y.setDate(y.getDate() - 1);
  if (ymd(d) === today()) return 'today, ' + time;
  if (ymd(d) === ymd(y)) return 'yesterday, ' + time;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) + ', ' + time;
}
function showSyncStatus() {
  const el = $('sync-status'); if (!el) return;
  const n = store.outbox.length, when = syncWhen(store.syncedAt);
  const last = when ? ' · last synced ' + when : '';
  const bad = store.outbox.some(o => o.error);
  let text;
  if (syncing) text = '↻ Syncing…';
  else if (bad) text = `⚠️ ${n} change${n > 1 ? 's' : ''} not synced`;
  else if (!navigator.onLine) text = '📴 Offline' + (n ? ` · ${n} waiting` : '') + last;
  else if (n) text = `⏳ ${n} waiting${last}`;
  else text = when ? '✓ Synced ' + when : 'Not synced yet';
  el.textContent = text;
  el.classList.toggle('warn', bad || !navigator.onLine);
}
$('sync-status').onclick = () => $('sync-badge').onclick ? $('sync-badge').onclick() : syncNow();
window.addEventListener('offline', showSyncStatus);
setInterval(showSyncStatus, 60000);   // keeps "today" / "yesterday" right

// A month's records, oldest first, each with its running balance.
function withBalance(list) {
  let run = list.openBalance;
  return list.records.map(r => { run += sign(r); return Object.assign({}, r, { bal: run }); });
}

const isHidden = v => v === true || String(v).toUpperCase() === 'TRUE';
const names = list => (list || []).map(x => String(x.name));
// Dropdowns show only items that are not hidden.
const visibleNames = list => names((list || []).filter(x => !isHidden(x.hidden)));
const catNames = () => visibleNames(config && config.categories);
const payNames = () => visibleNames(config && config.paymentMethods);
const memberNames = () => visibleNames(config && config.members);
const catColor = c => PALETTE[Math.max(0, names(config && config.categories).indexOf(c)) % PALETTE.length];
// An expense type's own icon (set in Settings), else the standard one, else 📦.
const catIcon = c => {
  const x = config && (config.categories || []).find(k => String(k.name) === c);
  return (x && x.icon) || ICONS[c] || '📦';
};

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

// ---------- amount boxes ----------
// A Chinese keyboard can type a dot that only looks like "." (60。90). parseFloat stops there and drops the sen.
const DOTS = '\u3002\uff0e\uff61\u00b7\u066b';
// { amount } when the text is clear, or { error } to show under the box. Never guesses and never rounds.
function readAmount(text) {
  const s = String(text).trim().replace(new RegExp('[' + DOTS + ']', 'g'), '.').replace(/,/g, '');
  if (!s) return { error: 'Please type the amount.' };
  if (/^\d*\.\d{3,}$/.test(s)) return { error: 'Use only 2 numbers after the dot, like 12.35.' };
  if (!/^(\d+\.?\d{0,2}|\.\d{1,2})$/.test(s)) return { error: 'Please check the amount. Type it like 60.90.' };
  const amount = Math.round(parseFloat(s) * 100) / 100;
  return amount > 0 ? { amount } : { error: 'Please type an amount more than 0.' };
}
function showAmountError(id, msg) {
  const field = $(id).closest('.field');
  let el = field.querySelector('.amt-error');
  if (!el) {
    el = document.createElement('div');
    el.className = 'amt-error'; el.id = id + '-error'; el.setAttribute('role', 'alert');
    field.appendChild(el);
    $(id).setAttribute('aria-describedby', el.id);
    $(id).addEventListener('input', () => showAmountError(id, ''));
  }
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
  field.classList.toggle('bad', !!msg);
}
// The amount in a box, or null (after saying under the box what is wrong).
function amountFrom(id) {
  const r = readAmount($(id).value);
  showAmountError(id, r.error || '');
  if (r.error) { $(id).focus(); return null; }
  return r.amount;
}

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
      // Add starts at the time now; the editor shows the record's own time (empty on older records).
      setTime(p, goodTime(r.time) ? r.time : p === 'c-' ? nowTime() : '');
      $(p + 'item').value = r.item || '';
      $(p + 'amount').value = r.amount ? Number(r.amount).toFixed(2) : '';
      showAmountError(p + 'amount', '');
      fillSelect($(p + 'pay'), payNames(), r.payment_method || '', true);
      fillSelect($(p + 'cat'), catNames(), r.category || '', true);
    },
    // Returns the record, or null (after saying what is missing).
    read() {
      const item = $(p + 'item').value.trim();
      const date = $(p + 'date').value;
      const category = f.type === 'expense' ? $(p + 'cat').value : '';
      if (!date) { alert('Please choose the date.'); return null; }
      if (!item) { alert('Please type the item.'); $(p + 'item').focus(); return null; }
      const amount = amountFrom(p + 'amount'); if (amount === null) return null;
      if (f.type === 'expense' && !category) { alert('Please choose the expense type.'); return null; }
      return { type: f.type, date, time: getTime(p), item, amount, payment_method: $(p + 'pay').value, category };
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

// Saving goes to the phone's copy at once; the sheet gets it in the background.
$('c-save').onclick = () => {
  const r = addForm.read(); if (!r) return;
  r.id = newId();
  r.paid_by = local.get('me', '');
  r.created_at = new Date().toISOString();
  queueChange({ op: 'add', record: r });
  local.set('lastPay', r.payment_method);
  // Item and Amount clear; Date, Payment and the expense type stay.
  $('c-item').value = ''; $('c-amount').value = ''; $('quick').value = '';
  setTime('c-', nowTime());
  toast(`Saved ${r.item} · ${r.type === 'expense' ? '−' : '+'}${rm(r.amount)}` +
    (navigator.onLine ? '' : ' · will sync when online'), () => {
    queueChange({ op: 'delete', id: r.id });
    toast('Removed ' + r.item);
  });
};

// When to sync: at start-up, when the phone is back online, when the app is opened again,
// every 2 minutes while it is open, and soon after every change. Tap the badge to try now.
$('sync-badge').onclick = () => {
  if (!navigator.onLine) { toast('Still offline. Your changes will sync when you are back online.'); return; }
  const bad = store.outbox.find(o => o.error);
  if (bad) toast(`"${(bad.record && bad.record.item) || 'A change'}" was not accepted: ${bad.error}. Tap the record to fix it.`);
  syncNow();
};
window.addEventListener('online', syncNow);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 120000);

// "Type it lazily": the AI reads one line and fills the form. Nothing is saved until Save.
$('quick-go').onclick = async () => {
  const text = $('quick').value.trim().replace(new RegExp('(\\d)[' + DOTS + '](?=\\d)', 'g'), '$1.');   // 60。90 -> 60.90
  if (!text) { $('quick').focus(); return; }
  const btn = $('quick-go');
  btn.disabled = true; btn.textContent = '…';
  try {
    const r = (await api('parse', { text, today: today() })).result;
    addForm.fill({ type: r.type, date: r.date || $('c-date').value, item: r.item, amount: r.amount,
      payment_method: r.payment_method || $('c-pay').value, category: r.category });
    flash();
    // Point at whatever still needs filling in.
    if (!r.amount) { $('c-amount').focus(); toast('Please type the amount'); }
    else if (r.type === 'expense' && !r.category) toast('Please choose the expense type');
  } catch (e) {
    toast('Could not fill: ' + e.message);
  } finally {
    btn.disabled = false; btn.textContent = 'Fill';
  }
};
$('quick').onkeydown = e => { if (e.key === 'Enter') $('quick-go').click(); };

// Quick buttons: tap fills the form (it does not save). Hold ~0.5 s to edit. The dashed ＋ adds one.
const presetIcon = q => q.type === 'cash_in' ? ICONS.cash_in : catIcon(q.category);
function renderPresets() {
  const list = (config && config.presets) || [];
  $('presets').innerHTML = list.map((q, i) => {
    const c = catColor(q.category);
    return `<button class="preset" data-i="${i}"><div class="ic" style="background:${SOFT(c)}">${presetIcon(q)}</div>` +
      `<b>${esc(q.label)}</b><span>${rm(q.amount)}</span></button>`;
  }).join('') + '<button class="preset add" id="preset-add" aria-label="Add quick button">＋<span>Add</span></button>';
}
let pressTimer = null, longPressed = false;
$('presets').addEventListener('pointerdown', e => {
  const b = e.target.closest('.preset[data-i]'); if (!b) return;
  longPressed = false;
  pressTimer = setTimeout(() => { longPressed = true; openPreset(+b.dataset.i); }, 500);
});
['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => $('presets').addEventListener(ev, () => clearTimeout(pressTimer)));
$('presets').addEventListener('contextmenu', e => { if (e.target.closest('.preset')) e.preventDefault(); });
$('presets').onclick = e => {
  if (e.target.closest('#preset-add')) { openPreset(null); return; }
  const b = e.target.closest('.preset[data-i]'); if (!b || longPressed) return;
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
  const icon = r.type === 'expense' ? catIcon(r.category) : ICONS[r.type];
  const kind = r.type === 'opening' ? 'Open Balance' : r.type === 'cash_in' ? 'Cash In' : esc(r.category);
  const sub = (goodTime(r.time) ? r.time + ' · ' : '') + kind + ' · ' + (r.payment_method ? esc(r.payment_method) : '<span class="out">no payment</span>') +
    (r.recurring_id ? ' · 🔁' : '') +
    (r._error ? ' · <span class="out">⚠️ not synced</span>' : r._pending ? ' · ⏳' : '');
  return `<div class="tx" data-id="${esc(r.id)}"><div class="ic" style="background:${SOFT(c)}">${icon}</div>
    <div class="mid"><div class="t">${esc(r.item)}</div><div class="s">${sub}</div></div>
    <div class="r"><div class="amt ${r.type === 'expense' ? 'out' : 'in'}">${r.type === 'expense' ? '−' : '+'}${rm(r.amount)}</div>
    ${r.bal !== undefined ? `<div class="bal">Bal ${rm(r.bal)}</div>` : ''}</div></div>`;
}

function renderHome(cur) {
  showBalance(cur.closingBalance);
  // An Open Balance record counts as the month's opening money, not as Cash In.
  const openings = cur.openingIn !== undefined ? cur.openingIn
    : cur.records.filter(r => r.type === 'opening').reduce((s, r) => s + Number(r.amount), 0);
  const cashIn = cur.openingIn !== undefined ? cur.cashIn : cur.cashIn - openings;
  $('open-bal').textContent = rm(cur.openBalance + openings);
  $('m-in').textContent = rm(cashIn);
  $('m-out').textContent = rm(cur.spending);
  const rows = withBalance(cur).reverse().slice(0, 10);
  $('recent').innerHTML = rows.map(txRow).join('') || '<div class="empty">No records this month yet.</div>';
}

// "2026-11" -> "2026-10"
function prevMonth(m) {
  const [y, mo] = m.split('-').map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${pad(mo - 1)}`;
}

// Today / this week (Monday to today) / this month.
async function renderHomeTotals(cur) {
  const t = today();
  const d = new Date(); d.setDate(d.getDate() - (d.getDay() + 6) % 7);
  const monday = ymd(d);
  let pool = cur.records;
  // A week that started last month needs last month's records too.
  if (monday.slice(0, 7) < cur.month) {
    try { pool = (await loadMonth(prevMonth(cur.month))).records.concat(pool); } catch (e) { /* show what we have */ }
  }
  const spent = rows => rows.filter(r => r.type === 'expense').reduce((s, r) => s + Number(r.amount), 0);
  $('p-today').textContent = rm(spent(pool.filter(r => r.date === t)));
  $('p-week').textContent = rm(spent(pool.filter(r => r.date >= monday && r.date <= t)));
  $('p-month').textContent = rm(cur.spending);
}

function refreshHome() {
  if (!hasData()) {   // a new phone that has never synced: nothing to show yet
    $('recent').innerHTML = `<div class="empty">${navigator.onLine ? 'Loading your records…' : 'Connect to the internet once to load your records.'}</div>`;
    return;
  }
  const cur = monthData(thisMonth());
  renderHome(cur);
  renderHomeTotals(cur);
  renderClaimsPill();
}

// After any change (here or from a sync): redraw what is on screen.
function afterChange() {
  view = null;
  refreshHome();
  if (!$('screen-records').classList.contains('hidden')) renderRecords();
  if (!$('screen-report').classList.contains('hidden')) renderReport();
  if (!$('screen-claims').classList.contains('hidden')) renderClaims();
}

// ---------- Office claims ----------
// Office records = "Office (X)" expense types, plus items like "Anthropic (Mestron)".
// A claimed record carries the tag "#claimed" (kept in the sheet's tags column, so both phones see it).
const CLAIMED = '#claimed';
let clCompany = '', clView = 'wait';
const clOpen = new Set();   // Claimed months the user has opened (stay open while the app is open)
function claimRow(r) {
  return `<div class="cl-row${r._pending ? ' pend' : ''}" data-id="${esc(r.id)}">
    <button class="cl-tick${isClaimed(r) ? ' on' : ''}" aria-label="${isClaimed(r) ? 'Mark as not claimed' : 'Mark as claimed'}">${isClaimed(r) ? '✓' : ''}</button>
    <div class="mid"><div class="t">${esc(r.item)}</div><div class="s">${shortDate(r.date)} · ${esc(r.payment_method || 'no payment')}${r._error ? ' · <span class="out">⚠️ not synced</span>' : r._pending ? ' · ⏳' : ''}</div></div>
    <b class="out">${rm(r.amount)}</b></div>`;
}
const tagList = r => String(r.tags || '').split(',').map(s => s.trim()).filter(Boolean);
const isClaimed = r => tagList(r).indexOf(CLAIMED) >= 0;
function officeCompanies() {
  return names(config && config.categories).map(n => (n.match(/^Office \((.+)\)$/) || [])[1]).filter(Boolean);
}
function companyOf(r, cos) {
  if (r.type !== 'expense') return '';
  const c = (String(r.category).match(/^Office \((.+)\)$/) || [])[1];
  if (c) return c;
  return cos.find(x => String(r.item).toLowerCase().includes('(' + x.toLowerCase() + ')')) || '';
}
function officeRecords() {
  const cos = officeCompanies(), out = {};
  allRecords().forEach(r => { const c = companyOf(r, cos); if (c) (out[c] = out[c] || []).push(r); });
  return out;
}
function setClaimed(list, on) {
  const ops = list.filter(r => isClaimed(r) !== on).map(r => {
    const tags = on ? tagList(r).concat(CLAIMED) : tagList(r).filter(t => t !== CLAIMED);
    return { op: 'update', record: cleanRecord(Object.assign({}, r, { tags: tags.join(', ') })) };
  });
  if (ops.length) queueChanges(ops);
  return ops.length;
}
function renderClaimsPill() {
  const by = officeRecords(), all = [].concat(...Object.values(by));
  $('claims-pill').classList.toggle('hidden', !all.length);
  const wait = all.filter(r => !isClaimed(r)).reduce((s, r) => s + Number(r.amount), 0);
  $('claims-sum').textContent = wait ? rm(wait) + ' waiting ›' : 'all claimed ✓';
}
function renderClaims() {
  const by = officeRecords();
  const cos = Object.keys(by).sort((a, b) => by[b].length - by[a].length);
  if (cos.indexOf(clCompany) < 0) clCompany = cos[0] || '';
  $('cl-co').innerHTML = cos.map(c => `<button data-c="${esc(c)}" class="${c === clCompany ? 'on' : ''}">${esc(c)}</button>`).join('');
  $('cl-co').classList.toggle('hidden', cos.length < 2);
  const recs = by[clCompany] || [];
  const sum = l => l.reduce((s, r) => s + Number(r.amount), 0);
  const wait = recs.filter(r => !isClaimed(r)), done = recs.filter(isClaimed);
  $('cl-wait').textContent = rm(sum(wait)); $('cl-wait-n').textContent = wait.length + ' record' + (wait.length === 1 ? '' : 's');
  $('cl-done').textContent = rm(sum(done)); $('cl-done-n').textContent = done.length + ' record' + (done.length === 1 ? '' : 's');
  document.querySelectorAll('#cl-view button').forEach(b => b.classList.toggle('on', b.dataset.v === clView));

  const shown = (clView === 'wait' ? wait : done)
    .sort((a, b) => dayOrder(b, a));
  const months = {};
  shown.forEach(r => (months[r.date.slice(0, 7)] = months[r.date.slice(0, 7)] || []).push(r));
  // Claimed: each month is one folded row (month · total · count); tap it to open its records.
  const fold = clView === 'done';
  $('cl-list').innerHTML = Object.keys(months).sort().reverse().map(m => fold ? `
    <div class="cl-fold${clOpen.has(m) ? ' open' : ''}" data-m="${m}">
      <button class="cl-fold-head"><span class="mid"><b>${monthLabel(m)}</b>
        <small>${months[m].length} record${months[m].length === 1 ? '' : 's'}</small></span>
        <b class="in">${rm(sum(months[m]))}</b><span class="chev">›</span></button>
      <div class="cl-fold-body">
        <div class="cl-card">${months[m].map(claimRow).join('')}</div>
        <button class="link" data-all="${m}">Undo all for ${monthLabel(m)}</button>
      </div></div>` : `
    <div class="cl-month"><h3>${monthLabel(m)} · ${rm(sum(months[m]))}</h3>
      <button class="link" data-all="${m}">Mark all claimed</button></div>
    <div class="card cl-card">${months[m].map(claimRow).join('')}</div>`).join('')
    || `<div class="card empty">${clView === 'wait' ? 'Nothing waiting. All claimed ✓' : 'Nothing claimed yet.'}</div>`;

  $('cl-list').querySelectorAll('.cl-fold-head').forEach(h => h.onclick = () => {
    const f = h.closest('.cl-fold'), m = f.dataset.m;
    if (clOpen.has(m)) clOpen.delete(m); else clOpen.add(m);
    f.classList.toggle('open', clOpen.has(m));
  });
  const byId = id => allRecords().find(r => String(r.id) === id);
  $('cl-list').querySelectorAll('.cl-row .cl-tick').forEach(b => b.onclick = () => {
    const r = byId(b.closest('.cl-row').dataset.id); if (!r) return;
    const on = !isClaimed(r);
    setClaimed([r], on);
    toast((on ? 'Claimed: ' : 'Not claimed: ') + r.item, () => setClaimed([byId(r.id)], !on));
  });
  $('cl-list').querySelectorAll('[data-all]').forEach(b => b.onclick = () => {
    const list = months[b.dataset.all].map(r => byId(String(r.id))).filter(Boolean);
    const on = clView === 'wait';
    const n = setClaimed(list, on);
    toast(`${on ? 'Marked' : 'Unmarked'} ${n} record${n === 1 ? '' : 's'} · ${monthLabel(b.dataset.all)}`,
      () => setClaimed(list.map(r => byId(String(r.id))).filter(Boolean), !on));
  });
}
$('cl-co').onclick = e => { const b = e.target.closest('[data-c]'); if (b) { clCompany = b.dataset.c; renderClaims(); } };
$('cl-view').onclick = e => { const b = e.target.closest('[data-v]'); if (b) { clView = b.dataset.v; renderClaims(); } };
$('claims-pill').onclick = () => go('claims');

// ---------- AI insight (Home) ----------
// This month (so far) · Last month · This year (so far). The sheet keeps each review,
// so opening one again costs nothing; Refresh makes a new one (one AI call).
let insPeriod = 'month', insToken = 0;
const insSaved = {};   // period -> last answer from the server, while the app is open

function insList(title, items) {
  return items && items.length
    ? `<div class="ins-h">${title}</div><ul>${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
}
function insWhen(g) {
  const d = new Date(String(g).replace(' ', 'T'));
  if (isNaN(d)) return 'Made ' + esc(g);
  return 'Made ' + d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ', ' +
    d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}
function renderInsight(j) {
  $('ins-refresh').disabled = false;
  if (j.error) {
    $('ins-body').innerHTML = `<div class="ins-wait"><div class="out">Could not get the review: ${esc(j.error)}</div></div>`;
    $('ins-when').textContent = ''; $('ins-refresh').textContent = '↻ Try again';
    return;
  }
  $('ins-refresh').textContent = '↻ Refresh';
  if (j.empty) {
    $('ins-body').innerHTML = `<div class="label">${esc(j.label)}</div><div class="ins-wait muted">No spending recorded for this period yet.</div>`;
    $('ins-when').textContent = '';
    return;
  }
  const r = j.review || {};
  $('ins-body').innerHTML = `<div class="label">${esc(j.label)}</div>` +
    insList('📌 Where the money went', r.observations) +
    insList('⚠️ Stands out', r.unusual) +
    insList('💡 Ways to save', r.tips);
  $('ins-when').textContent = insWhen(j.generated_at);
}
async function loadInsight(refresh) {
  const p = insPeriod, my = ++insToken;
  [...$('ins-seg').children].forEach(b => b.classList.toggle('on', b.dataset.p === p));
  if (!refresh && insSaved[p]) { renderInsight(insSaved[p]); return; }
  $('ins-refresh').disabled = true;
  $('ins-when').textContent = '';
  $('ins-body').innerHTML = `<div class="ins-wait muted">✨ ${refresh ? 'Writing a new review' : 'Getting your review'}… this can take about 15 seconds.</div>`;
  let j;
  try { j = await api('insight', { period: p, refresh: !!refresh, today: today() }); insSaved[p] = j; }
  catch (e) { j = { error: e.message }; }
  if (my === insToken) renderInsight(j);
}
$('insight-pill').onclick = () => {
  const box = $('insight-box');
  const open = box.classList.toggle('hidden') === false;
  $('insight-go').textContent = open ? 'Hide ⌄' : 'View ›';
  if (open) loadInsight(false);
};
$('ins-seg').onclick = e => {
  const b = e.target.closest('button[data-p]');
  if (!b || b.dataset.p === insPeriod) return;
  insPeriod = b.dataset.p;
  loadInsight(false);
};
// After an error, "Try again" first asks for the saved review; otherwise Refresh makes a new one.
$('ins-refresh').onclick = () => loadInsight(!(insSaved[insPeriod] === undefined && $('ins-refresh').textContent.includes('Try')));

// ---------- Report ----------
// Donut of the month's spending, then All Spending (by expense type) and By Payment Method.
// Report remembers its own month, separate from Records.
let repMonth = thisMonth(), reportToken = 0;
const rmBig = n => { const [a, b] = rm(n).split('.'); return `${a}.<span class="cents">${b}</span>`; };
const shortDate = d => new Date(d + 'T00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

$('rep-month').onchange = () => { repMonth = $('rep-month').value; renderReport(); };

function fillReportPicker() {
  const months = Array.from(new Set([thisMonth(), repMonth].concat(knownMonths))).sort().reverse();
  // Short names ("Nov 2026") so the month and the filters fit on one line.
  const short = m => new Date(m + '-01T00:00').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
  $('rep-month').innerHTML = months.map(m => `<option value="${m}"${m === repMonth ? ' selected' : ''}>${short(m)}</option>`).join('');
  pillText($('rep-month'));
}

// One list of pill buttons. The tinted fill shows each one's share; tap to open its records.
function groupButtons(el, groups, subLine) {
  el.innerHTML = groups.map(g => `
    <div class="grp" style="--c:${g.color}">
      <button class="grp-btn" style="background:linear-gradient(90deg, ${SOFT(g.color)} ${g.pct}%, var(--card) ${g.pct}%)">
        <span class="ic sm" style="background:${SOFT(g.color)}">${g.icon}</span>
        <span class="grp-name">${esc(g.name)}<small>${g.items.length} record${g.items.length === 1 ? '' : 's'} · ${g.pct.toFixed(1)}%</small></span>
        ${g.badge || ''}
        <b class="grp-amt">${rm(g.total)}</b>
        <span class="chev">›</span>
      </button>
      <div class="detail">${g.items.map(r => `<div class="sub-row"><span class="d">${shortDate(r.date)}</span>
        <span class="it">${esc(r.item)}<small>${esc(subLine(r))}</small></span><b class="out">−${rm(r.amount)}</b></div>`).join('')}</div>
    </div>`).join('');
  el.querySelectorAll('.grp').forEach(g => g.querySelector('.grp-btn').onclick = () => g.classList.toggle('open'));
}

// A filter pill shows the chosen option's text; the dropdown itself is invisible on top of it.
function pillText(sel) {
  const o = sel.options[sel.selectedIndex];
  sel.closest('.fpick').querySelector('.fval').textContent = o ? o.text : '';
}

// ----- Report filters: payment method, expense type, tag. They apply to the whole Report. -----
const repFilter = { pay: '', cat: '', tag: '' };
const filterOn = () => Object.values(repFilter).some(Boolean);
function passFilter(r) {
  if (repFilter.pay && (r.payment_method || '(not set)') !== repFilter.pay) return false;
  if (repFilter.cat && (r.category || 'Others') !== repFilter.cat) return false;
  if (repFilter.tag && tagList(r).indexOf(repFilter.tag) < 0) return false;
  return true;
}
function fillFilters() {
  const exp = allRecords().filter(r => r.type === 'expense');
  const uniq = f => [...new Set(exp.map(f))];
  const pays = uniq(r => r.payment_method || '(not set)').sort((a, b) => a.localeCompare(b));
  const cats = uniq(r => r.category || 'Others').sort((a, b) => a.localeCompare(b));
  // "#claimed" belongs to Office claims, not to Report: it never makes the tag filter appear.
  const tags = [...new Set([].concat(...exp.map(tagList)))].filter(t => t !== CLAIMED).sort();
  const fill = (id, all, list, key, label) => {
    const v = repFilter[key];
    if (v && list.indexOf(v) < 0) list = list.concat(v);
    $(id).innerHTML = `<option value="">${all}</option>` + list.map(n => `<option value="${esc(n)}"${n === v ? ' selected' : ''}>${esc(label ? label(n) : n)}</option>`).join('');
    $(id).closest('.fpick').classList.toggle('on', !!v);
    pillText($(id));
  };
  fill('f-pay', 'All payments', pays, 'pay');
  fill('f-cat', 'All types', cats, 'cat');
  fill('f-tag', 'All tags', tags, 'tag');
  // Only offer tags when there is something to choose.
  $('f-tag').closest('.fpick').classList.toggle('hidden', !tags.length && !repFilter.tag);
}
['pay', 'cat', 'tag'].forEach(k => $('f-' + k).onchange = () => { repFilter[k] = $('f-' + k).value; renderReport(); });
$('f-clear').onclick = () => { Object.keys(repFilter).forEach(k => repFilter[k] = ''); renderReport(); };

// ----- Monthly Trend: spending of the 12 months up to the selected one (fewer if the history is shorter) -----
const shortRM = n => n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(Math.round(n));
function renderTrend() {
  const byMonth = {};
  allRecords().forEach(r => {
    if (r.type !== 'expense' || !passFilter(r)) return;
    const m = String(r.date).slice(0, 7);
    byMonth[m] = (byMonth[m] || 0) + Number(r.amount);
  });
  const first = Object.keys(byMonth).sort()[0] || repMonth;
  // Normally the latest 12 months (the chart stays put while you tap around); an older month moves the window back.
  let end = thisMonth();
  for (let k = 0; k < 11; k++) end = prevMonth(end);
  end = repMonth < end ? repMonth : thisMonth();
  if (repMonth > end) end = repMonth;
  const months = [];
  for (let m = end; months.length < 12 && m >= first; m = prevMonth(m)) months.unshift(m);
  const vals = months.map(m => byMonth[m] || 0);
  const max = Math.max(...vals, 1);
  // The average uses finished months only (the current month is still running).
  const done = months.filter(m => m !== thisMonth());
  const avg = done.length ? done.reduce((s, m) => s + (byMonth[m] || 0), 0) / done.length : 0;

  const bars = months.map((m, i) => {
    const d = new Date(m + '-01T00:00');
    const mon = d.toLocaleDateString('en-GB', { month: 'short' });
    const yr = d.getMonth() === 0 || i === 0 ? `<i>'${String(d.getFullYear()).slice(2)}</i>` : '';
    return `<button class="tbar${m === repMonth ? ' on' : ''}" data-m="${m}" title="${monthLabel(m)}: ${rm(vals[i])}">
      <span class="tval">${vals[i] ? shortRM(vals[i]) : ''}</span>
      <span class="tcol"><span style="height:${(vals[i] / max * 100).toFixed(1)}%"></span></span>
      <span class="tmon">${mon}${yr}</span></button>`;
  }).join('');
  const avgLine = avg ? `<div class="tavg" style="bottom:calc(${(avg / max * 100).toFixed(1)} * var(--th) / 100 + var(--tb))"><span>avg</span></div>` : '';
  $('trend').innerHTML = avgLine + bars;
  $('trend').querySelectorAll('.tbar').forEach(b => b.onclick = () => { repMonth = b.dataset.m; renderReport(); });

  const cur = byMonth[repMonth] || 0;
  let note = avg ? `Avg RM ${Math.round(avg).toLocaleString('en-MY')}` : '';
  if (avg && cur && done.length >= 2) {   // the selected month vs the average
    const p = Math.round((cur - avg) / avg * 100);
    note += ` · <span class="${p > 0 ? 'out' : 'in'}" title="${monthLabel(repMonth)} vs the average">${p > 0 ? '▲' : '▼'}${Math.abs(p)}%</span>`;
  }
  $('trend-note').innerHTML = note;
}

async function renderReport() {
  const token = ++reportToken;
  fillReportPicker();
  let list, prev;
  try {
    [list, prev] = await Promise.all([loadMonth(repMonth), loadMonth(prevMonth(repMonth))]);
  } catch (e) {
    $('cat-list').innerHTML = `<div class="empty">Could not load: ${esc(e.message)}</div>`;
    return;
  }
  if (token !== reportToken) return;
  fillReportPicker();

  fillFilters();
  const exp = list.records.filter(r => r.type === 'expense' && passFilter(r));
  const out = exp.reduce((s, r) => s + Number(r.amount), 0);
  if (filterOn()) {
    const all = list.records.filter(r => r.type === 'expense').reduce((s, r) => s + Number(r.amount), 0);
    $('f-info-text').innerHTML = `Filtered · ${exp.length} record${exp.length === 1 ? '' : 's'} · ${rm(out)}` +
      (all ? ` = <b>${(out / all * 100).toFixed(1)}%</b> of all spending in ${monthLabel(repMonth)}` : '');
  }
  $('f-info').classList.toggle('hidden', !filterOn());
  const newestFirst = (a, b) => dayOrder(b, a);
  const catOf = r => r.category || 'Others';

  const byCat = {};
  exp.forEach(r => byCat[catOf(r)] = (byCat[catOf(r)] || 0) + Number(r.amount));
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const lastMonth = {};
  prev.records.filter(r => r.type === 'expense' && passFilter(r)).forEach(r => lastMonth[catOf(r)] = (lastMonth[catOf(r)] || 0) + Number(r.amount));

  // ----- donut: solid ring, segments touch, grey halo and grey centre disc -----
  const ring = cats.slice(0, 6);
  const rest = cats.slice(6).reduce((s, c) => s + c[1], 0);
  if (rest) ring.push(['Rest', rest]);
  const OUTER = 56, INNER = 37, R = (OUTER + INNER) / 2, W = OUTER - INNER, C = 2 * Math.PI * R;
  let off = 0;
  let svg = '<circle cx="60" cy="60" r="59.5" fill="var(--donut-halo)"/>';
  const segs = [];
  if (!out) svg += `<circle cx="60" cy="60" r="${R}" fill="none" stroke="var(--line)" stroke-width="${W}"/>`;
  ring.forEach(([n, v], i) => {
    const len = v / out * C;
    const col = n === 'Rest' ? '#d4d2e0' : PALETTE[i % PALETTE.length];
    segs.push({ name: n, value: v, mid: (off + len / 2) / C * 2 * Math.PI - Math.PI / 2 });
    svg += `<g class="seg" data-i="${i}"><circle cx="60" cy="60" r="${R}" fill="none" stroke="${col}" stroke-width="${W}"
      stroke-dasharray="${len} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 60 60)"/></g>`;
    off += len;
  });
  svg += `<circle cx="60" cy="60" r="${INNER}" fill="var(--donut-hole)" pointer-events="none"/>`;
  $('donut').innerHTML = svg;
  $('donut-total').innerHTML = rmBig(out);

  // Point at or tap a segment: it pops out, the others fade, and a label shows type, % and amount.
  const box = document.querySelector('.donut-box'), tip = $('donut-tip'), scale = 260 / 120;
  function focusSeg(i) {
    document.querySelectorAll('#donut .seg').forEach(g => {
      g.classList.toggle('dim', i !== null && +g.dataset.i !== i);
      g.classList.toggle('on', +g.dataset.i === i);
    });
    document.querySelectorAll('#cat-list .grp').forEach((c, k) => c.classList.toggle('hl', i !== null && segs[i].name !== 'Rest' && k === i));
    if (i === null) { tip.classList.remove('show'); return; }
    const s = segs[i];
    const label = s.name === 'Rest' ? `📦 ${cats.length - 6} smaller types` : `${catIcon(s.name)} ${esc(s.name)}`;
    tip.innerHTML = `<span>${label}</span><b>${(s.value / out * 100).toFixed(1)}%</b><small>${rm(s.value)}</small>`;
    tip.style.left = (60 + R * Math.cos(s.mid)) * scale + 'px';
    tip.style.top = (60 + R * Math.sin(s.mid)) * scale + 'px';
    tip.classList.add('show');
  }
  document.querySelectorAll('#donut .seg').forEach(g => {
    g.onpointerenter = () => focusSeg(+g.dataset.i);
    g.onclick = e => { e.stopPropagation(); focusSeg(+g.dataset.i); };
  });
  box.onpointerleave = e => { if (e.pointerType === 'mouse') focusSeg(null); };
  window.donutUnfocus = () => focusSeg(null);
  if (!window.donutClickBound) {   // tap anywhere else to clear the focus
    window.donutClickBound = true;
    document.addEventListener('click', e => { if (!e.target.closest('.donut-box') && window.donutUnfocus) window.donutUnfocus(); });
  }

  renderTrend();

  // ----- All Spending: one button per expense type, with ▲▼ vs the month before -----
  $('all-total').innerHTML = `Total <b style="color:var(--text)">${rm(out)}</b>`;
  groupButtons($('cat-list'), cats.map(([n, v], i) => {
    const lm = lastMonth[n];
    let badge = '';
    if (lm) {
      const p = Math.round((v - lm) / lm * 100);
      badge = p === 0 ? '<span class="badge same" title="vs last month">= 0%</span>'
        : `<span class="badge ${p > 0 ? 'up' : 'down'}" title="vs last month">${p > 0 ? '▲' : '▼'}${Math.abs(p)}%</span>`;
    }
    return { name: n, total: v, pct: v / out * 100, color: i < 6 ? PALETTE[i] : '#b8b5c9', icon: catIcon(n), badge,
      items: exp.filter(r => catOf(r) === n).sort(newestFirst) };
  }), r => r.payment_method || 'no payment');
  if (!cats.length) $('cat-list').innerHTML = '<div class="card empty">No spending in this month.</div>';

  // ----- By Payment Method -----
  const byPay = {};
  exp.forEach(r => (byPay[r.payment_method || '(not set)'] = byPay[r.payment_method || '(not set)'] || []).push(r));
  const payGroups = Object.entries(byPay)
    .map(([n, items]) => ({ name: n, items: items.sort(newestFirst), total: items.reduce((s, r) => s + Number(r.amount), 0) }))
    .sort((a, b) => b.total - a.total)
    .map((g, i) => Object.assign(g, { pct: g.total / out * 100, icon: g.name === '(not set)' ? '❔' : '💳', color: PALETTE[(i + 3) % PALETTE.length] }));
  groupButtons($('by-pay'), payGroups, r => r.category || 'Others');
  $('pay-total').textContent = `${payGroups.length} method${payGroups.length === 1 ? '' : 's'}`;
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
      const list = await loadMonth(recMonth);
      if (token !== renderToken) return;
      fillMonthPicker();
      const rows = withBalance(list).reverse();
      const days = {};
      rows.forEach(r => (days[r.date] = days[r.date] || []).push(r));
      box.innerHTML = Object.keys(days).map(d => `
        <div class="day-head"><span>${longDay(d)}</span><span>Spent <b style="color:var(--text)">${rm(spentOf(days[d]))}</b></span></div>
        <div class="card" style="padding:4px 16px;margin-bottom:6px">${days[d].map(swipeRow).join('')}</div>`).join('')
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
          `<div class="tx-date">${shortDay(r.date)}</div>${swipeRow(r)}`).join('')}</div>`);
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
  return allRecords().find(x => String(x.id) === id) || null;
}
document.addEventListener('click', e => {
  const row = e.target.closest('.tx[data-id]');
  if (row && Date.now() - swipedAt > 400) openEditor(findRecord(row.dataset.id));
});

function openEditor(r) {
  if (!r) return;
  editing = r;
  // Open Balance stays Open Balance; Spending and Cash In can be switched.
  $('e-seg').innerHTML = r.type === 'opening'
    ? '<button data-type="opening">Open Balance</button>'
    : '<button data-type="expense">Spending</button><button data-type="cash_in">Cash In</button>';
  $('e-seg').classList.toggle('single', r.type === 'opening');
  $('e-copy').classList.toggle('hidden', r.type === 'opening');
  editForm.fill(r);
  $('emodal').classList.remove('hidden');
}
const closeEditor = () => { $('emodal').classList.add('hidden'); editing = null; };
$('e-cancel').onclick = closeEditor;
$('emodal').onclick = e => { if (e.target === $('emodal')) closeEditor(); };

$('e-save').onclick = () => {
  const r = editForm.read(); if (!r || !editing) return;
  const rec = cleanRecord(Object.assign({}, editing, r));
  closeEditor();
  queueChange({ op: 'update', record: rec });
  toast('Saved changes to ' + rec.item);
};

// Copy: opens Add with the same item, amount, payment and type, dated today. Nothing is saved until Save.
$('e-copy').onclick = () => {
  if (!editing) return;
  const r = editing;
  closeEditor();
  go('add');
  addForm.fill({ type: r.type, date: today(), item: r.item, amount: r.amount,
    payment_method: r.payment_method, category: r.category });
  flash();
  toast('Copied ' + r.item + ' · check it and press Save');
};

// Asks first, then deletes. Undo puts the same record back. Returns true if deleted.
function askDelete(rec) {
  const r = cleanRecord(rec);
  if (!confirm(`Delete "${r.item}" (${rm(r.amount)}) on ${r.date}?`)) return false;
  queueChange({ op: 'delete', id: String(r.id) });
  toast('Deleted ' + r.item, () => { queueChange({ op: 'add', record: r }); toast('Restored ' + r.item); });
  return true;
}
$('e-delete').onclick = () => {
  if (!editing) return;
  const r = editing;
  closeEditor();
  askDelete(r);
};

// ---------- Records: swipe right to edit, left to delete ----------
// A short drag only moves the row; past SWIPE_AT pixels, letting go does the action.
// Up-and-down drags are left to the page, so scrolling still works.
const SWIPE_AT = 80;
const swipeRow = r => `<div class="swipe"><div class="swipe-bg"><span class="l">✏️ Edit</span><span class="r">🗑️ Delete</span></div>${txRow(r)}</div>`;
let sw = null, swipedAt = 0;
$('records').addEventListener('pointerdown', e => {
  const row = e.target.closest('.swipe > .tx');
  if (!row || (e.pointerType === 'mouse' && e.button !== 0)) return;
  sw = { row, box: row.parentElement, x: e.clientX, y: e.clientY, dx: 0, id: e.pointerId, on: false };
});
$('records').addEventListener('pointermove', e => {
  if (!sw || e.pointerId !== sw.id) return;
  const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
  if (!sw.on) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) { sw = null; return; }   // scrolling
    if (Math.abs(dx) < 10) return;
    sw.on = true;
    sw.row.classList.add('dragging');
    try { sw.row.setPointerCapture(e.pointerId); } catch (err) { /* fine without */ }
  }
  sw.dx = Math.max(-140, Math.min(140, dx));
  sw.row.style.transform = `translateX(${sw.dx}px)`;
  sw.box.classList.toggle('go-edit', sw.dx > 0);
  sw.box.classList.toggle('go-del', sw.dx < 0);
  sw.box.classList.toggle('ready', Math.abs(sw.dx) >= SWIPE_AT);
});
function endSwipe(e) {
  if (!sw || (e && e.pointerId !== sw.id)) return;
  const { row, box, dx, on } = sw;
  sw = null;
  if (!on) return;                       // just a tap: the editor opens as usual
  swipedAt = Date.now();                 // don't treat the end of a swipe as a tap
  row.classList.remove('dragging');
  row.style.transform = '';
  setTimeout(() => box.classList.remove('go-edit', 'go-del', 'ready'), 200);
  if (Math.abs(dx) < SWIPE_AT || (e && e.type === 'pointercancel')) return;
  const r = findRecord(row.dataset.id);
  if (!r) return;
  local.set('swiped', true); $('swipe-hint').classList.add('hidden');
  if (dx > 0) openEditor(r);
  else askDelete(r);
}
$('records').addEventListener('pointerup', endSwipe);
$('records').addEventListener('pointercancel', endSwipe);
if (local.get('swiped', false)) $('swipe-hint').classList.add('hidden');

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

// The three editable lists in Settings.
const LISTS = {
  cats:    { tab: 'Categories',     key: 'categories',     el: 's-cats',    word: 'expense type',   icon: n => catIcon(n) },
  pays:    { tab: 'PaymentMethods', key: 'paymentMethods', el: 's-pays',    word: 'payment method', icon: () => '💳' },
  members: { tab: 'Members',        key: 'members',        el: 's-members', word: 'person',         icon: () => '👤' }
};

function settingsRow(kind, i, icon, color, title, sub, faded) {
  return `<div class="set-row"${faded ? ' style="opacity:.5"' : ''}><span class="row" style="min-width:0">
      <span class="ic sm" style="background:${SOFT(color)}">${icon}</span>
      <span style="min-width:0">${title}${sub ? `<br><small class="muted">${sub}</small>` : ''}</span></span>
    <span class="row" style="gap:12px;flex-shrink:0"><button class="mini" data-kind="${kind}" data-up="${i}"${i === 0 ? ' disabled' : ''} aria-label="Move up">↑</button>
      <button class="link-btn" data-kind="${kind}" data-edit="${i}">Edit</button></span></div>`;
}

function renderSettings() {
  if (!config) return;
  Object.keys(LISTS).forEach(kind => {
    const L = LISTS[kind];
    $(L.el).innerHTML = (config[L.key] || []).map((x, i) => {
      const n = String(x.name), hid = isHidden(x.hidden);
      return settingsRow(kind, i, L.icon(n), kind === 'cats' ? catColor(n) : '#ff7b1c', esc(n), hid ? 'hidden' : '', hid);
    }).join('');
  });
  $('s-rec').innerHTML = (config.recurring || []).map((r, i) => {
    const c = r.type === 'cash_in' ? '#16a34a' : catColor(r.category);
    const icon = r.type === 'cash_in' ? ICONS.cash_in : catIcon(r.category);
    return `<div class="set-row"${isHidden(r.paused) ? ' style="opacity:.5"' : ''}><span class="row" style="min-width:0">
        <span class="ic sm" style="background:${SOFT(c)}">${icon}</span>
        <span style="min-width:0">${esc(r.item)} · ${rm(r.amount)}<br><small class="muted">${ordinal(r.day_of_month)} monthly · ${esc(r.payment_method || 'no payment')}${isHidden(r.paused) ? ' · paused' : ''}</small></span></span>
      <button class="link-btn" data-rec-edit="${i}">Edit</button></div>`;
  }).join('') || '<div class="empty">No recurring items yet.</div>';
  $('s-presets').innerHTML = (config.presets || []).map((q, i) =>
    settingsRow('presets', i, presetIcon(q), catColor(q.category), `${esc(q.label)} · ${rm(q.amount)}`,
      `${esc(q.type === 'cash_in' ? 'Cash In' : q.category)} · ${esc(q.payment_method || 'no payment')}`, false)
  ).join('') || '<div class="empty">No quick buttons yet.</div>';
}

// Sends a change to the sheet, then shows the saved lists everywhere.
async function saveSettings(action, data, btn) {
  if (btn) btn.disabled = true;
  try {
    config = (await api(action, data)).config;
    local.set('config', config);
    renderConfig();
    return true;
  } catch (e) {
    alert('Not saved: ' + e.message);
    return false;
  } finally { if (btn) btn.disabled = false; }
}

// The list as it is now. Expense types always send their icon, so it survives a rename.
const listItems = kind => (config[LISTS[kind].key] || []).map(x => ({
  name: String(x.name), oldName: String(x.name), group: x.group || '', hidden: isHidden(x.hidden),
  icon: kind === 'cats' ? catIcon(String(x.name)) : ''
}));

$('screen-settings').addEventListener('click', async e => {
  const add = e.target.closest('[data-add]');
  const up = e.target.closest('[data-up]');
  const ed = e.target.closest('[data-edit]');
  if (add) { add.dataset.add === 'presets' ? openPreset(null) : openListItem(add.dataset.add, null); }
  if (ed) { ed.dataset.kind === 'presets' ? openPreset(+ed.dataset.edit) : openListItem(ed.dataset.kind, +ed.dataset.edit); }
  if (up) {
    const i = +up.dataset.up, kind = up.dataset.kind;
    if (kind === 'presets') {
      const list = config.presets.slice(); [list[i - 1], list[i]] = [list[i], list[i - 1]];
      await saveSettings('savePresets', { presets: list }, up);
    } else {
      const items = listItems(kind); [items[i - 1], items[i]] = [items[i], items[i - 1]];
      await saveSettings('saveList', { tab: LISTS[kind].tab, items }, up);
    }
  }
});

// ----- editor for an expense type / payment method / person -----
let editingList = null;   // { kind, i }  (i = null for a new one)
function openListItem(kind, i) {
  editingList = { kind, i };
  const item = i === null ? { name: '', hidden: false } : listItems(kind)[i];
  $('lm-title').textContent = (i === null ? 'New ' : 'Edit ') + LISTS[kind].word;
  $('lm-name').value = item.name;
  $('lm-icon').value = item.icon || '';
  $('lm-icon-field').classList.toggle('hidden', kind !== 'cats');
  $('lm-hidden').classList.toggle('on', item.hidden);
  $('lmodal').classList.remove('hidden');
  setTimeout(() => $('lm-name').focus(), 50);
}
const closeListItem = () => { $('lmodal').classList.add('hidden'); editingList = null; };
$('lm-cancel').onclick = closeListItem;
$('lmodal').onclick = e => { if (e.target === $('lmodal')) closeListItem(); };
$('lm-hidden').onclick = () => $('lm-hidden').classList.toggle('on');
$('lm-name').onkeydown = e => { if (e.key === 'Enter') $('lm-save').click(); };
$('lm-save').onclick = async () => {
  if (!editingList) return;
  const { kind, i } = editingList;
  const name = $('lm-name').value.trim();
  if (!name) { alert('Please type a name.'); return; }
  const items = listItems(kind);
  const hidden = $('lm-hidden').classList.contains('on');
  const icon = kind === 'cats' ? ($('lm-icon').value.trim() || '📦') : '';
  let oldName = '';
  if (i === null) items.push({ name, oldName: '', group: '', hidden, icon });
  else { oldName = items[i].oldName; Object.assign(items[i], { name, hidden, icon }); }
  if (await saveSettings('saveList', { tab: LISTS[kind].tab, items }, $('lm-save'))) {
    // Renaming the person on this phone: remember the new name.
    if (kind === 'members' && oldName && oldName === local.get('me', '')) { local.set('me', name); renderConfig(); }
    if (oldName && oldName !== name) syncNow();   // the sheet renamed old records: fetch them
    closeListItem();
    toast('Saved ' + name);
  }
};

// ----- quick button editor -----
let editingPreset = null;   // index, or null for a new one
function openPreset(i) {
  editingPreset = i;
  const q = i === null ? { label: '', item: '', amount: '', category: '', payment_method: $('c-pay').value || local.get('lastPay', '') }
                       : config.presets[i];
  $('pm-title').textContent = i === null ? 'New quick button' : 'Edit quick button';
  $('pm-label').value = q.label || '';
  $('pm-item').value = q.item && q.item !== q.label ? q.item : '';
  showAmountError('pm-amount', '');
  $('pm-amount').value = q.amount ? Number(q.amount).toFixed(2) : '';
  fillSelect($('pm-pay'), payNames(), q.payment_method || '', true);
  fillSelect($('pm-cat'), catNames(), q.category || '', true);
  $('pm-delete').classList.toggle('hidden', i === null);
  $('pmodal').classList.remove('hidden');
  setTimeout(() => $('pm-label').focus(), 50);
}
const closePreset = () => { $('pmodal').classList.add('hidden'); editingPreset = null; };
$('pm-cancel').onclick = closePreset;
$('pmodal').onclick = e => { if (e.target === $('pmodal')) closePreset(); };
$('pm-save').onclick = async () => {
  const label = $('pm-label').value.trim();
  if (!label) { alert('Please type a button name.'); return; }
  const amount = amountFrom('pm-amount'); if (amount === null) return;
  if (!$('pm-cat').value) { alert('Please choose the expense type.'); return; }
  const list = config.presets.slice();
  const old = editingPreset === null ? {} : list[editingPreset];
  const q = Object.assign({}, old, { label, amount, item: $('pm-item').value.trim() || label,
    category: $('pm-cat').value, payment_method: $('pm-pay').value, type: old.type || 'expense' });
  if (editingPreset === null) list.push(q); else list[editingPreset] = q;
  if (await saveSettings('savePresets', { presets: list }, $('pm-save'))) { closePreset(); toast('Saved quick button ' + label); }
};
$('pm-delete').onclick = async () => {
  if (editingPreset === null) return;
  const q = config.presets[editingPreset];
  if (!confirm(`Delete the "${q.label}" quick button?`)) return;
  const list = config.presets.filter((_, k) => k !== editingPreset);
  if (await saveSettings('savePresets', { presets: list }, $('pm-delete'))) { closePreset(); toast('Deleted quick button ' + q.label); }
};

// ----- recurring item editor -----
const ordinal = n => { n = Number(n); const s = (n % 100 >= 11 && n % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'); return n + s; };
let editingRec = null;   // index, or null for a new one
let recType = 'expense';
function setRecType(t) {
  recType = t;
  [...$('rm-seg').children].forEach(b => { b.className = b.dataset.type === t ? 'on ' + (t === 'expense' ? 'exp' : 'cin') : ''; });
  $('rm-cat-field').classList.toggle('hidden', t !== 'expense');
}
$('rm-seg').onclick = e => { const b = e.target.closest('button'); if (b) setRecType(b.dataset.type); };
function openRec(i) {
  editingRec = i;
  const r = i === null ? { type: 'expense', item: '', amount: '', day_of_month: '', payment_method: '', category: '', paused: false }
                       : config.recurring[i];
  $('rm-title').textContent = i === null ? 'New recurring item' : 'Edit recurring item';
  setRecType(r.type === 'cash_in' ? 'cash_in' : 'expense');
  $('rm-item').value = r.item || '';
  showAmountError('rm-amount', '');
  $('rm-amount').value = r.amount ? Number(r.amount).toFixed(2) : '';
  $('rm-day').value = r.day_of_month || '';
  fillSelect($('rm-pay'), payNames(), r.payment_method || '', true);
  fillSelect($('rm-cat'), catNames(), r.category || '', true);
  $('rm-paused').classList.toggle('on', isHidden(r.paused));
  $('rm-delete').classList.toggle('hidden', i === null);
  $('rmodal').classList.remove('hidden');
}
const closeRec = () => { $('rmodal').classList.add('hidden'); editingRec = null; };
$('s-rec-add').onclick = () => openRec(null);
$('s-rec').onclick = e => { const b = e.target.closest('[data-rec-edit]'); if (b) openRec(+b.dataset.recEdit); };
$('rm-cancel').onclick = closeRec;
$('rmodal').onclick = e => { if (e.target === $('rmodal')) closeRec(); };
$('rm-paused').onclick = () => $('rm-paused').classList.toggle('on');
$('rm-save').onclick = async () => {
  const item = $('rm-item').value.trim();
  const day = parseInt($('rm-day').value, 10);
  if (!item) { alert('Please type the item.'); return; }
  const amount = amountFrom('rm-amount'); if (amount === null) return;
  if (!(day >= 1 && day <= 31)) { alert('Please type a day of the month from 1 to 31.'); return; }
  if (recType === 'expense' && !$('rm-cat').value) { alert('Please choose the expense type.'); return; }
  const list = (config.recurring || []).slice();
  const old = editingRec === null ? { paid_by: local.get('me', '') } : list[editingRec];
  const r = Object.assign({}, old, { type: recType, item, amount, day_of_month: day,
    payment_method: $('rm-pay').value, category: recType === 'expense' ? $('rm-cat').value : '',
    paused: $('rm-paused').classList.contains('on') });
  if (editingRec === null) list.push(r); else list[editingRec] = r;
  if (await saveSettings('saveRecurring', { rules: list }, $('rm-save'))) { closeRec(); toast('Saved ' + item); }
};
$('rm-delete').onclick = async () => {
  if (editingRec === null) return;
  const r = config.recurring[editingRec];
  if (!confirm(`Delete the recurring item "${r.item}"? Records it already added stay.`)) return;
  const list = config.recurring.filter((_, k) => k !== editingRec);
  if (await saveSettings('saveRecurring', { rules: list }, $('rm-delete'))) { closeRec(); toast('Deleted ' + r.item); }
};

// ---------- Navigation ----------
function go(screen) {
  document.querySelectorAll('nav [data-screen]').forEach(x => x.classList.toggle('on', x.dataset.screen === screen));
  ['add', 'home', 'report', 'records', 'settings', 'claims'].forEach(s => $('screen-' + s).classList.toggle('hidden', s !== screen));
  window.scrollTo(0, 0);
  if (screen === 'records') renderRecords();
  if (screen === 'report') renderReport();
  if (screen === 'claims') renderClaims();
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
  if (!getTime('c-')) setTime('c-', nowTime());
  fillSelect($('c-pay'), payNames(), $('c-pay').value || local.get('lastPay', ''), true);
  fillSelect($('c-cat'), catNames(), $('c-cat').value, true);
  fillSelect($('me'), memberNames(), local.get('me', ''));
  renderSettings();
}

async function start() {
  $('screen-setup').classList.add('hidden');
  $('app').classList.remove('hidden'); $('nav').classList.remove('hidden');
  document.querySelectorAll('[data-today]').forEach(el => el.textContent = '📅 ' +
    new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
  go('add');
  if (config) renderConfig();          // show the saved lists straight away
  refreshHome();                        // from the phone's copy: instant
  showSyncBadge();
  syncNow();                            // then send changes and get the latest from the sheet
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
