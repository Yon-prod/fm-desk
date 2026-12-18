'use strict';
/* FM Desk core: helpers, local database (IndexedDB), routine logic, document analyser. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const todayStr = () => ymd(new Date());
const daysBetween = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 864e5);
const money = n => (n === '' || n == null || isNaN(n)) ? '' : 'RM ' + Number(n).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = s => s ? parseYmd(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
const fmtSize = b => b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
const stripHtml = h => { const t = document.createElement('div'); t.innerHTML = h || ''; return (t.textContent || '').replace(/\s+/g, ' ').trim(); };

/* ---------- local database ---------- */
let _db;
const STORES = ['notes', 'routines', 'log', 'items', 'docs', 'blobs', 'kv'];
const KEYS = { log: 'key', kv: 'key' };
function openDB() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('fmdesk', 1);
    r.onupgradeneeded = () => { STORES.forEach(s => { if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: KEYS[s] || 'id' }); }); };
    r.onsuccess = () => { _db = r.result; res(); };
    r.onerror = () => rej(r.error);
  });
}
const tx = (s, m, f) => new Promise((res, rej) => {
  const t = _db.transaction(s, m); const rq = f(t.objectStore(s));
  t.oncomplete = () => res(rq && rq.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
});
const SYNCED = ['notes', 'routines', 'log', 'items', 'docs', 'blobs'];
const idOf = (s, o) => s === 'log' ? o.key : o.id;
let onLocalChange = null; // set by sync.js
const DB = {
  all: s => tx(s, 'readonly', st => st.getAll()),
  keys: s => tx(s, 'readonly', st => st.getAllKeys()),
  get: (s, k) => tx(s, 'readonly', st => st.get(k)),
  putRaw: (s, o) => tx(s, 'readwrite', st => st.put(o)),
  delRaw: (s, k) => tx(s, 'readwrite', st => st.delete(k)),
  async put(s, o) { await DB.putRaw(s, o); if (SYNCED.includes(s)) await DB.mark(s, idOf(s, o), 'put'); return o; },
  async del(s, k) { await DB.delRaw(s, k); if (SYNCED.includes(s)) await DB.mark(s, k, 'del'); },
  // outbox: remembers what changed locally so sync can push it later (works offline)
  async mark(s, id, op, t = Date.now()) { await DB.putRaw('kv', { key: `ob|${s}|${id}`, store: s, id, op, t }); if (onLocalChange) onLocalChange(); },
  async outbox() { return (await DB.all('kv')).filter(x => x.key.startsWith('ob|')); }
};

/* ---------- routines (recurring tick boxes) ---------- */
function occursOn(r, dateStr) {
  if (r.start && dateStr < r.start) return false;
  if (r.archived) return false;
  const d = parseYmd(dateStr);
  if (r.freq === 'daily') return true;
  if (r.freq === 'weekly') return (r.days || []).includes(d.getDay());
  if (r.freq === 'monthly') {
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    return d.getDate() === Math.min(Number(r.dom) || 1, last);
  }
  return false;
}
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function freqText(r) {
  if (r.freq === 'daily') return 'Every day';
  if (r.freq === 'weekly') return (r.days || []).length ? [...r.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(i => DOW[i]).join(' ') : 'Weekly';
  return `Monthly, day ${r.dom || 1}`;
}

/* ---------- tracker item types ---------- */
const TYPES = {
  bill:     { label: 'Bill',     tag: 'BILL', keyField: 'due',    keyLabel: 'Due date',    statuses: ['Unpaid', 'Submitted', 'Paid'],                           done: ['Paid'] },
  po:       { label: 'PO',       tag: 'PO',   keyField: 'due',    keyLabel: 'Delivery / due date', statuses: ['Draft', 'Issued', 'Delivered', 'Closed'],        done: ['Closed'] },
  inv:      { label: 'Invoice',  tag: 'INV',  keyField: 'due',    keyLabel: 'Payment due', statuses: ['Received', 'Verified', 'Submitted', 'Paid'],             done: ['Paid'] },
  defect:   { label: 'Defect',   tag: 'DEF',  keyField: 'due',    keyLabel: 'Target fix date', statuses: ['Open', 'Assigned', 'In progress', 'Done', 'Verified'], done: ['Done', 'Verified'] },
  job:      { label: 'Job',      tag: 'JOB',  keyField: 'due',    keyLabel: 'Due date',    statuses: ['To do', 'Doing', 'Done'],                                done: ['Done'] },
  contract: { label: 'Contract', tag: 'CON',  keyField: 'expiry', keyLabel: 'Expiry date', statuses: ['Active', 'Renewing', 'Terminated'],                      done: ['Terminated'] }
};
function urgency(it, today = todayStr()) {
  const T = TYPES[it.type];
  if (T.done.includes(it.status)) return { lvl: 'done', txt: it.status, d: null };
  const k = it[T.keyField];
  if (!k) return { lvl: 'none', txt: 'No date', d: null };
  const d = daysBetween(today, k);
  if (d < 0) return { lvl: 'over', d, txt: it.type === 'contract' ? `Expired ${-d}d ago` : `${-d}d overdue` };
  if (d === 0) return { lvl: 'today', d, txt: it.type === 'contract' ? 'Expires today' : 'Due today' };
  const soon = it.type === 'contract' ? 30 : 7, warn = it.type === 'contract' ? 90 : 14;
  return { lvl: d <= soon ? 'soon' : d <= warn ? 'warn' : 'ok', d, txt: `${d}d left` };
}

/* ---------- document analyser (text -> category + key details) ---------- */
const CATS = {
  'Contract':      [[/agreement|contract|tenancy|lease|licensor|licensee|renewal|term of/gi, 1], [/this agreement|tenancy agreement|service agreement|maintenance contract/gi, 4]],
  'Purchase Order':[[/purchase order|\bP\.?O\.? ?(no|number|#)/gi, 5], [/ship to|deliver to|order date/gi, 1]],
  'Invoice':       [[/tax invoice|\binvoice\b/gi, 4], [/inv\.? ?(no|number|#)|bill to|amount due|sst|gst|payment terms/gi, 1]],
  'Quotation':     [[/quotation|\bquote\b|proposal|estimate/gi, 4], [/valid for|validity/gi, 1]],
  'Utility Bill':  [[/tenaga|\btnb\b|syabas|air selangor|indah water|telekom|unifi|\btm\b net|statement of account|electricity|water bill|meter reading/gi, 4], [/\bbill\b|account no/gi, 1]],
  'Licence / Cert':[[/licen[cs]e|permit|certificate|\bcert\b|cert\.|\bCF\b|fire cert|dosh|jkkp|bomba|\bPMA\b|\bCCC\b|calibration/gi, 3], [/valid until|expiry|expires|renewal date/gi, 1]],
  'Insurance':     [[/insurance|policy no|takaful|sum insured|premium/gi, 4]],
  'Report':        [[/inspection report|service report|test report|job report|defect|punch list|rectification|maintenance report/gi, 3], [/\breport\b/gi, 1]]
};
function guessCategory(text, name = '') {
  const t = name + '\n' + text;
  let best = 'Other', top = 2;
  for (const [cat, rules] of Object.entries(CATS)) {
    let s = 0;
    for (const [re, w] of rules) { const m = t.match(re); if (m) s += Math.min(m.length, 4) * w; }
    if (s > top) { top = s; best = cat; }
  }
  return best;
}
function findDates(t) {
  const res = [], mon = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
  const M = s => 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(s.slice(0, 3).toLowerCase()) / 3 + 1;
  const rules = [
    [/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})/g, m => [m[3], m[2], m[1]]],
    [/(\d{4})-(\d{2})-(\d{2})/g, m => [m[1], m[2], m[3]]],
    [new RegExp(`(\\d{1,2})\\s*(${mon})[a-z]*\\.?,?\\s*(\\d{4})`, 'gi'), m => [m[3], M(m[2]), m[1]]],
    [new RegExp(`(${mon})[a-z]*\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})`, 'gi'), m => [m[3], M(m[1]), m[2]]]
  ];
  for (const [re, f] of rules) {
    let m;
    while ((m = re.exec(t))) {
      const [y, mo, d] = f(m).map(Number);
      if (y > 1990 && y < 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) res.push({ i: m.index, iso: `${y}-${pad(mo)}-${pad(d)}` });
    }
  }
  return res.sort((a, b) => a.i - b.i);
}
function dateAfter(t, kw, dates) {
  const re = new RegExp(kw, 'ig'); let m;
  while ((m = re.exec(t))) { const d = dates.find(x => x.i >= m.index && x.i - m.index < 90); if (d) return d.iso; }
  return '';
}
function findAmount(t) {
  const cur = /(?:RM|MYR|USD|\$)\s?(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+\.\d{1,2})/gi;
  const all = []; let m;
  while ((m = cur.exec(t))) all.push({ i: m.index, v: parseFloat(m[1].replace(/,/g, '')) });
  const tot = /(grand total|total amount|amount due|total due|balance due|total payable|net total|jumlah|total)/ig; let k, best = null;
  while ((k = tot.exec(t))) {
    const seg = t.slice(k.index, k.index + 70);
    const n = seg.match(/(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})/);
    if (n) { best = parseFloat(n[1].replace(/,/g, '')); if (/grand|amount due|total due|balance due|payable/i.test(k[1])) break; }
  }
  if (best != null) return best;
  return all.length ? Math.max(...all.map(x => x.v)) : null;
}
function findRef(t) {
  const kw = /invoice|\binv\b|purchase\s*order|\bp\.?o\.?\b|quotation|\bquote\b|contract|agreement|licen[cs]e|permit|certificate|\bcert\b|policy|\bref(?:erence)?\b|document|\bbill\b|account/i;
  const val = /(?:\bno\b\.?|number|\bnum\b|#|:)\s*([A-Z0-9][A-Z0-9\-\/]{3,24})/gi;
  for (const line of t.split('\n')) {
    if (!kw.test(line)) continue;
    val.lastIndex = 0; let m;
    while ((m = val.exec(line))) {
      const v = m[1];
      if (!/\d/.test(v)) continue;
      if (/^(19|20)\d{2}$/.test(v)) continue;
      if (/^\d{1,2}[\/\-]\d{1,2}([\/\-]\d{2,4})?$/.test(v)) continue;
      return v;
    }
  }
  return '';
}
function findVendor(t) {
  const lines = t.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 25);
  const co = lines.find(l => /(sdn\.? ?bhd|berhad|enterprise|trading|resources|engineering|services|\bltd\b|\bplt\b|\bbhd\b)/i.test(l) && l.length < 70);
  if (co) return co;
  const inText = t.match(/((?:[A-Z][A-Za-z0-9&.']*[ \t]+){1,5}(?:Sdn\.?[ \t]?Bhd\.?|Berhad))/);
  if (inText) return inText[1].trim();
  const first = lines[0];
  if (first && first.length >= 3 && first.length <= 60 && !/agreement|invoice|certificate|quotation|purchase order|statement|report|permit|licen[cs]e|policy|tax/i.test(first)) return first;
  return '';
}
function analyseText(text, name = '') {
  const dates = findDates(text);
  const out = {
    category: guessCategory(text, name),
    ref: findRef(text),
    vendor: findVendor(text),
    amount: findAmount(text),
    date: '', due: '', expiry: ''
  };
  out.expiry = dateAfter(text, 'expir|valid (?:until|till|to)|end date|renewal date|validity', dates);
  out.due = dateAfter(text, 'due date|payment due|pay by|due on|due:', dates);
  out.date = dateAfter(text, 'invoice date|date of issue|issued|order date|dated|start date|commencement|effective date', dates) || (dates[0] ? dates[0].iso : '');
  return out;
}
const CAT_TO_TYPE = { 'Contract': 'contract', 'Purchase Order': 'po', 'Invoice': 'inv', 'Utility Bill': 'bill', 'Quotation': 'job', 'Licence / Cert': 'contract', 'Insurance': 'contract', 'Report': 'defect', 'Other': 'job', 'Photo': 'defect' };

if (typeof module !== 'undefined') module.exports = { analyseText, guessCategory, findDates, findAmount, findRef, occursOn, urgency, TYPES, daysBetween, ymd, parseYmd };
