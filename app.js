'use strict';
/* FM Desk UI. Everything is stored on this device (IndexedDB); no server needed. */

const S = {
  tab: 'today', rv: 'day', date: todayStr(),
  notes: [], routines: [], logSet: new Set(), items: [], docs: [],
  q: { notes: '', items: '', vault: '' }, itemType: 'all', itemOpen: true, vaultCat: 'all'
};

const ICON = {
  today: '<svg viewBox="0 0 24 24"><path d="M5 4h14v16H5zM5 9h14M9 2v4M15 2v4"/></svg>',
  notes: '<svg viewBox="0 0 24 24"><path d="M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7"/></svg>',
  tracker: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h7M16 16l2.2 2.2 3.8-4.4"/></svg>',
  vault: '<svg viewBox="0 0 24 24"><path d="M3 7l2-3h14l2 3v13H3zM3 7h18M10 12h4"/></svg>',
  more: '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
  tick: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
};
const TABS = [['today', 'Today'], ['notes', 'Notes'], ['tracker', 'Tracker'], ['vault', 'Vault'], ['more', 'More']];
const CAT_LIST = ['Invoice', 'Purchase Order', 'Contract', 'Quotation', 'Utility Bill', 'Licence / Cert', 'Insurance', 'Report', 'Photo', 'Other'];

/* ---------- toast / overlays ---------- */
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2200); }

const ovStack = [];
function ov(html, cls = '', onclose) {
  const el = document.createElement('div');
  el.className = 'ov ' + cls; el.innerHTML = html; el._close = onclose;
  document.body.appendChild(el); ovStack.push(el);
  history.pushState({ ov: ovStack.length }, '');
  requestAnimationFrame(() => el.classList.add('show'));
  return el;
}
const closeTop = () => { if (ovStack.length) history.back(); };
window.addEventListener('popstate', () => {
  const depth = (history.state && history.state.ov) || 0;
  while (ovStack.length > depth) { const el = ovStack.pop(); try { el._close && el._close(); } catch (e) { console.error(e); } el.remove(); }
  if (!ovStack.length && reloadPending) { reloadPending = false; loadAll().then(render); }
});
let reloadPending = false;
function sheet(html, onclose) {
  const el = ov(`<div class="panel">${html}</div>`, 'sheet', onclose);
  el.addEventListener('click', e => { if (e.target === el) closeTop(); });
  return el;
}

/* ---------- load / shell ---------- */
async function loadAll() {
  const [notes, routines, log, items, docs] = await Promise.all(['notes', 'routines', 'log', 'items', 'docs'].map(s => DB.all(s)));
  S.notes = notes; S.routines = routines; S.logSet = new Set(log.map(x => x.key)); S.items = items; S.docs = docs;
}
function renderNav() {
  $('#nav').innerHTML = '<div class="brand">FM DESK</div>' + TABS.map(([k, l]) =>
    `<button data-act="tab" data-k="${k}" class="${S.tab === k ? 'on' : ''}" aria-label="${l}">${ICON[k]}<span>${l}</span></button>`).join('');
}
function render() {
  renderNav();
  ({ today: renderToday, notes: renderNotes, tracker: renderTracker, vault: renderVault, more: renderMore })[S.tab]();
}

/* =====================================================================
   TODAY: attention panel + routines (day / week / month tick boxes)
   ===================================================================== */
function attentionList() {
  const t = todayStr(), out = [];
  for (const it of S.items) {
    const u = urgency(it, t);
    if (['over', 'today', 'soon'].includes(u.lvl)) out.push({ kind: 'item', it, u, sort: u.d });
  }
  for (const d of S.docs) {
    const e = d.fields && d.fields.expiry;
    if (e && !d.linked) { const n = daysBetween(t, e); if (n <= 60) out.push({ kind: 'doc', d, u: { lvl: n < 0 ? 'over' : n <= 30 ? 'soon' : 'warn', txt: n < 0 ? `Expired ${-n}d ago` : `${n}d left`, d: n }, sort: n }); }
  }
  return out.sort((a, b) => a.sort - b.sort);
}
function renderToday() {
  const dt = parseYmd(S.date), isToday = S.date === todayStr();
  const att = attentionList();
  const items = S.items.map(i => ({ i, u: urgency(i) }));
  const overdue = items.filter(x => x.u.lvl === 'over').length;
  const week = items.filter(x => ['today', 'soon'].includes(x.u.lvl)).length;
  const exp = items.filter(x => x.i.type === 'contract' && x.u.d != null && x.u.d <= 90 && x.u.lvl !== 'done').length;
  const unpaid = S.items.filter(i => ['bill', 'inv'].includes(i.type) && !TYPES[i.type].done.includes(i.status)).reduce((a, i) => a + (Number(i.amount) || 0), 0);
  const head = `
    <div class="top"><div><div class="eyebrow">${isToday ? 'Today' : 'Viewing'}</div>
      <h1>${dt.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long' })}</h1></div>
      <div class="seg">${['day', 'week', 'month'].map(v => `<button data-act="rv" data-v="${v}" class="${S.rv === v ? 'on' : ''}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div></div>
    <div class="stats">
      <button class="stat ${overdue ? 'hot' : ''}" data-act="go-tracker" data-f="over"><b>${overdue}</b><span>Overdue</span></button>
      <button class="stat ${week ? 'amber' : ''}" data-act="go-tracker" data-f="soon"><b>${week}</b><span>Due in 7 days</span></button>
      <button class="stat ${exp ? 'amber' : ''}" data-act="go-tracker" data-f="contract"><b>${exp}</b><span>Contracts &le; 90d</span></button>
      <button class="stat" data-act="go-tracker" data-f="unpaid"><b class="mono" style="font-size:15px;padding-top:5px">${money(unpaid).replace('RM ', 'RM\u00a0')}</b><span>Unpaid bills + INV</span></button>
    </div>`;
  let body = '';
  if (S.rv === 'day') body = renderDay(att);
  else if (S.rv === 'week') body = renderWeek();
  else body = renderMonth();
  $('#view').innerHTML = head + body + `<button class="fab" data-act="routine-new" aria-label="New routine">+</button>`;
}
function dayNav(label) {
  return `<div class="row" style="margin-bottom:10px"><button class="iconbtn" data-act="dnav" data-n="-1">&lsaquo;</button><div class="grow" style="text-align:center;font-weight:600">${label}</div><button class="iconbtn" data-act="dnav" data-n="1">&rsaquo;</button><button class="btn sm" data-act="dnav" data-n="0">Today</button></div>`;
}
function renderDay(att) {
  const dt = parseYmd(S.date);
  const rs = S.routines.filter(r => occursOn(r, S.date)).sort((a, b) => a.title.localeCompare(b.title));
  const done = rs.filter(r => S.logSet.has(`${r.id}|${S.date}`)).length;
  let h = dayNav(S.date === todayStr() ? 'Today' : dt.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' }));
  if (S.date === todayStr() && att.length) {
    h += `<div class="eyebrow" style="margin:6px 0">Needs attention</div><div class="stack" style="margin-bottom:16px">` +
      att.slice(0, 6).map(a => a.kind === 'item'
        ? `<button class="item" data-act="item-open" data-id="${a.it.id}"><span class="tag t-${a.it.type}">${TYPES[a.it.type].tag}</span><span class="grow"><div class="ttl">${esc(a.it.title)}</div><div class="sm mut">${esc([a.it.ref, a.it.party].filter(Boolean).join(' · '))}</div></span><span class="tag u-${a.u.lvl}">${a.u.txt}</span></button>`
        : `<button class="item" data-act="doc-open" data-id="${a.d.id}"><span class="tag t-doc">DOC</span><span class="grow"><div class="ttl">${esc(a.d.name)}</div><div class="sm mut">${esc(a.d.category || '')} expiry ${fmtDate(a.d.fields.expiry)}</div></span><span class="tag u-${a.u.lvl}">${a.u.txt}</span></button>`).join('') + `</div>`;
  }
  h += `<div class="row" style="margin-bottom:8px"><div class="eyebrow grow">Routines ${rs.length ? `&middot; ${done}/${rs.length}` : ''}</div></div>`;
  if (rs.length) h += `<div class="bar" style="margin-bottom:10px"><i style="width:${rs.length ? (done / rs.length * 100) : 0}%"></i></div>`;
  if (!S.routines.length) {
    h += `<div class="empty"><b>No routines yet</b>Tick boxes that repeat daily, on set weekdays, or monthly.<div style="margin-top:14px" class="row"><button class="btn pri" data-act="routine-new" style="margin-left:auto">New routine</button><button class="btn" data-act="starter" style="margin-right:auto">Add facilities starter set</button></div></div>`;
  } else if (!rs.length) {
    h += `<div class="empty"><b>Nothing scheduled</b>No routines fall on this day.</div>`;
  } else {
    h += `<div class="stack">` + rs.map(r => {
      const on = S.logSet.has(`${r.id}|${S.date}`);
      return `<div class="rt ${on ? 'done' : ''}"><button class="chk ${on ? 'on' : ''}" data-act="tick" data-id="${r.id}" data-d="${S.date}" aria-label="Toggle">${ICON.tick}</button>
        <button class="grow" data-act="routine-edit" data-id="${r.id}" style="background:none;border:0;text-align:left;padding:0"><div class="tt">${esc(r.title)}</div><div class="sm mut">${freqText(r)}${r.note ? ' · ' + esc(r.note) : ''}</div></button></div>`;
    }).join('') + `</div>`;
  }
  const due = S.items.filter(i => { const T = TYPES[i.type]; return !T.done.includes(i.status) && i[T.keyField] === S.date; });
  if (due.length) h += `<div class="eyebrow" style="margin:18px 0 6px">Due this day</div><div class="stack">` + due.map(itemRow).join('') + `</div>`;
  return h;
}
function weekStart(dt) { return addDays(dt, -((dt.getDay() + 6) % 7)); }
function renderWeek() {
  const ws = weekStart(parseYmd(S.date)), days = [...Array(7)].map((_, i) => ymd(addDays(ws, i)));
  const label = `${ws.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${addDays(ws, 6).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
  let h = dayNav(label).replace(/data-n="(-?\d)"/g, (m, n) => `data-n="${n === '0' ? 0 : n * 7}"`);
  if (!S.routines.length) return h + `<div class="empty"><b>No routines yet</b>Add one with the + button.</div>`;
  h += `<table class="wk"><thead><tr><th></th>${days.map(d => `<th class="${d === todayStr() ? 'now' : ''}">${DOW[parseYmd(d).getDay()].toUpperCase()}<br>${parseYmd(d).getDate()}</th>`).join('')}</tr></thead><tbody>`;
  for (const r of S.routines.filter(x => !x.archived).sort((a, b) => a.title.localeCompare(b.title))) {
    h += `<tr><td class="nm" data-act="routine-edit" data-id="${r.id}">${esc(r.title)}</td>` + days.map(d => {
      if (!occursOn(r, d)) return `<td class="c na">&middot;</td>`;
      const on = S.logSet.has(`${r.id}|${d}`);
      return `<td class="c"><button class="chk ${on ? 'on' : ''}" data-act="tick" data-id="${r.id}" data-d="${d}">${ICON.tick}</button></td>`;
    }).join('') + `</tr>`;
  }
  return h + `</tbody></table>`;
}
function renderMonth() {
  const dt = parseYmd(S.date), first = new Date(dt.getFullYear(), dt.getMonth(), 1), last = new Date(dt.getFullYear(), dt.getMonth() + 1, 0);
  let h = dayNav(dt.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })).replace(/data-n="(-?\d)"/g, (m, n) => `data-n="${n === '0' ? 0 : n * 30}" data-m="${n === '0' ? 0 : n}"`);
  h += `<div class="cal">` + ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(x => `<div class="h">${x}</div>`).join('');
  const lead = (first.getDay() + 6) % 7;
  for (let i = 0; i < lead; i++) h += `<button class="off" disabled></button>`;
  for (let d = 1; d <= last.getDate(); d++) {
    const ds = ymd(new Date(dt.getFullYear(), dt.getMonth(), d));
    const rs = S.routines.filter(r => occursOn(r, ds)), done = rs.filter(r => S.logSet.has(`${r.id}|${ds}`)).length;
    const cls = [ds === todayStr() ? 'now' : '', rs.length && done === rs.length ? 'full' : done ? 'part' : ''].join(' ');
    h += `<button class="${cls}" data-act="pickday" data-d="${ds}">${d}<small>${rs.length ? done + '/' + rs.length : ''}</small></button>`;
  }
  return h + `</div>`;
}
async function toggleTick(id, date) {
  const key = `${id}|${date}`;
  if (S.logSet.has(key)) { S.logSet.delete(key); await DB.del('log', key); }
  else { S.logSet.add(key); await DB.put('log', { key, id, date }); }
  renderToday();
}
function routineSheet(id) {
  const r = S.routines.find(x => x.id === id) || { title: '', freq: 'daily', days: [1], dom: 1, start: todayStr(), note: '' };
  const el = sheet(`<h2>${id ? 'Edit routine' : 'New routine'}</h2>
    <form data-form="routine" class="stack"><input type="hidden" name="id" value="${id || ''}">
      <label class="f">Task<input type="text" name="title" value="${esc(r.title)}" required placeholder="e.g. Genset test run"></label>
      <div class="fgrid"><label class="f">Repeats<select name="freq"><option value="daily">Every day</option><option value="weekly">Certain weekdays</option><option value="monthly">Monthly on a date</option></select></label>
      <label class="f">Starts<input type="date" name="start" value="${r.start || todayStr()}"></label></div>
      <div id="wdbox"><div class="pills">${[1, 2, 3, 4, 5, 6, 0].map(i => `<label class="pill ${(r.days || []).includes(i) ? 'on' : ''}"><input type="checkbox" name="d" value="${i}" ${(r.days || []).includes(i) ? 'checked' : ''} hidden>${DOW[i]}</label>`).join('')}</div></div>
      <label class="f" id="dombox">Day of month (31 = last day when month is shorter)<input type="number" name="dom" min="1" max="31" value="${r.dom || 1}"></label>
      <label class="f">Note<input type="text" name="note" value="${esc(r.note || '')}" placeholder="optional"></label>
      <div class="row">${id ? `<button type="button" class="btn bad" data-act="routine-del" data-id="${id}">Delete</button>` : ''}<span class="grow"></span><button class="btn pri">Save</button></div></form>`);
  const f = $('form', el), sync = () => { $('#wdbox', el).hidden = f.freq.value !== 'weekly'; $('#dombox', el).hidden = f.freq.value !== 'monthly'; };
  f.freq.value = r.freq; sync(); f.freq.onchange = sync;
  $$('.pill input', el).forEach(i => i.onchange = () => i.parentElement.classList.toggle('on', i.checked));
}
async function saveRoutine(f) {
  const fd = new FormData(f), old = S.routines.find(x => x.id === fd.get('id'));
  const freq = fd.get('freq'), days = fd.getAll('d').map(Number);
  if (freq === 'weekly' && !days.length) return toast('Pick at least one weekday');
  const r = { ...(old || {}), id: old ? old.id : uid(), title: fd.get('title').trim(), freq, days, dom: Number(fd.get('dom')) || 1, start: fd.get('start') || todayStr(), note: fd.get('note').trim() };
  await DB.put('routines', r);
  S.routines = old ? S.routines.map(x => x.id === r.id ? r : x) : [...S.routines, r];
  closeTop(); renderToday();
}
async function addStarter() {
  const s = todayStr(), mk = (title, freq, extra = {}) => ({ id: uid(), title, freq, days: [], dom: 1, start: s, note: '', ...extra });
  const list = [
    mk('Walk-through inspection (common areas, perimeter)', 'daily'),
    mk('Genset test run and fuel level', 'weekly', { days: [1] }),
    mk('Water pump and tank check', 'weekly', { days: [5] }),
    mk('Fire extinguisher / hose reel visual check', 'monthly', { dom: 25 }),
    mk('Meter readings (TNB / water)', 'monthly', { dom: 1 }),
    mk('Review contracts expiring in 90 days', 'monthly', { dom: 1 }),
    mk('Chase open defects and pending POs', 'weekly', { days: [3] })
  ];
  for (const r of list) await DB.put('routines', r);
  S.routines.push(...list); renderToday(); toast('Starter routines added. Edit or delete any of them.');
}

/* =====================================================================
   NOTES: rich editor with tables, colours, tick lists, attachments
   ===================================================================== */
const NOTE_COLORS = ['#f2a33a', '#ef6b5b', '#5fbf8f', '#6aa6f2', '#b58cf0', '#4fc3c9'];
const TEMPLATES = [
  ['Blank note', '', ''],
  ['Daily site handover', 'Site handover ' + '{date}', '<h2>Handover</h2><ul class="todo"><li>Common areas checked</li><li>Lifts / pumps / genset normal</li><li>Security briefed</li></ul><h2>Issues</h2><p><br></p><h2>Follow-up tomorrow</h2><ul class="todo"><li><br></li></ul>'],
  ['Defect log', 'Defect log {date}', '<table><tbody><tr><th>Location</th><th>Defect</th><th>Priority</th><th>Contractor</th><th>Status</th></tr><tr><td><br></td><td><br></td><td><br></td><td><br></td><td><br></td></tr></tbody></table><p><br></p>'],
  ['Bills to process', 'Bills {date}', '<table><tbody><tr><th>Ref</th><th>Vendor</th><th>Amount</th><th>Due</th><th>Status</th></tr><tr><td><br></td><td><br></td><td><br></td><td><br></td><td><br></td></tr></tbody></table><p><br></p>'],
  ['Meeting minutes', 'Meeting {date}', '<p><b>Attendees:</b> </p><h2>Discussion</h2><p><br></p><h2>Actions</h2><table><tbody><tr><th>Action</th><th>Owner</th><th>Due</th></tr><tr><td><br></td><td><br></td><td><br></td></tr></tbody></table><p><br></p>']
];
function noteSheet() {
  sheet(`<h2>New note</h2><div class="stack">${TEMPLATES.map((t, i) => `<button class="item" data-act="note-new" data-i="${i}"><span class="grow"><div class="ttl">${t[0]}</div></span></button>`).join('')}</div>`);
}
function renderNotes() {
  const q = S.q.notes.toLowerCase();
  let list = S.notes.filter(n => !q || (n.title + ' ' + stripHtml(n.html)).toLowerCase().includes(q));
  list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updated - a.updated);
  $('#view').innerHTML = `<div class="top"><h1>Notes</h1><span class="mut sm">${S.notes.length} saved</span></div>
    <input type="search" class="search" id="nsearch" placeholder="Search notes" value="${esc(S.q.notes)}">
    ${list.length ? `<div class="grid2">${list.map(n => `<button class="note" style="--nc:${n.color || 'var(--line)'}" data-act="note-open" data-id="${n.id}"><h3>${n.pinned ? '&#9733; ' : ''}${esc(n.title || 'Untitled')}</h3><p>${esc(stripHtml(n.html).slice(0, 220)) || '<i>Empty</i>'}</p><div class="foot">${new Date(n.updated).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</div></button>`).join('')}</div>`
      : `<div class="empty"><b>${S.notes.length ? 'No matches' : 'No notes yet'}</b>Tap + to start from a template or a blank page.</div>`}
    <button class="fab" data-act="note-sheet" aria-label="New note">+</button>`;
  const s = $('#nsearch'); s.oninput = () => { S.q.notes = s.value; const pos = s.selectionStart; renderNotes(); const n = $('#nsearch'); n.focus(); n.setSelectionRange(pos, pos); };
}
let curNote = null, saveT, savedRange = null, edEl = null;
function newNote(i) {
  const t = TEMPLATES[i], d = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const n = { id: uid(), title: t[1].replace('{date}', d), html: t[2], color: '', pinned: false, updated: Date.now() };
  S.notes.push(n); DB.put('notes', n); closeTop();
  setTimeout(() => openNote(n.id), 220);
}
function openNote(id) {
  const n = S.notes.find(x => x.id === id); if (!n) return; curNote = n;
  const el = ov(`
    <div class="bar2"><button class="iconbtn" data-act="back" aria-label="Back">&larr;</button><input class="title" id="ntitle" placeholder="Title" value="${esc(n.title)}">
      <span class="status" id="nstat">Saved</span><button class="iconbtn" data-act="note-pin" title="Pin">${n.pinned ? '&#9733;' : '&#9734;'}</button><button class="iconbtn" data-act="note-del" title="Delete">&#128465;</button></div>
    <div class="tb" id="tb1">
      <button data-cmd="bold"><b>B</b></button><button data-cmd="italic"><i>I</i></button><button data-cmd="underline"><u>U</u></button><button data-cmd="strikeThrough"><s>S</s></button><span class="sep"></span>
      <button data-cmd="formatBlock" data-v="h1">H1</button><button data-cmd="formatBlock" data-v="h2">H2</button><button data-cmd="formatBlock" data-v="p">&para;</button><span class="sep"></span>
      <button data-cmd="insertUnorderedList">&bull; List</button><button data-cmd="insertOrderedList">1. List</button><button data-act="todo">&#9745; Tick list</button><span class="sep"></span>
      <button data-act="colors">A&#9660; Colour</button><button data-act="table-ins">&#9638; Table</button><span class="sep"></span>
      <button data-act="attach">&#128206; Attach</button><button data-act="photo">&#128247; Photo</button><button data-act="linkitem">&#9635; Link item</button><button data-act="stamp">&#128337; Stamp</button><span class="sep"></span>
      <button data-cmd="undo">&#8630;</button><button data-cmd="redo">&#8631;</button><button data-cmd="removeFormat">Clear</button>
    </div>
    <div class="colors" id="colors" hidden>
      <div class="rowc"><span class="lbl">TEXT</span><span id="swt"></span><input type="color" id="ctext" value="#f2a33a" title="Custom text colour"><button class="btn sm" data-act="clr" data-m="foreColor" data-v="">Reset</button></div>
      <div class="rowc"><span class="lbl">HILITE</span><span id="swb"></span><input type="color" id="cback" value="#ffe066" title="Custom highlight"><button class="btn sm" data-act="clr" data-m="hiliteColor" data-v="transparent">None</button></div>
    </div>
    <div class="tb tbl" id="ttools" hidden>
      <button data-act="t" data-o="rowA">+ Row below</button><button data-act="t" data-o="rowB">+ Row above</button><button data-act="t" data-o="colR">+ Col right</button><button data-act="t" data-o="colL">+ Col left</button>
      <button data-act="t" data-o="rowD">- Row</button><button data-act="t" data-o="colD">- Col</button><button data-act="t" data-o="head">Header row</button><button data-act="t" data-o="sum">&Sigma; Sum column</button>
      <button data-act="t" data-o="cell">Cell colour</button><input type="color" id="cellc" value="#f2a33a" hidden><button data-act="t" data-o="tabD">Delete table</button>
    </div>
    <div class="editor" id="ed" contenteditable="true" spellcheck="true"></div>`, 'full', () => { flushNote(); curNote = null; renderNotes(); });
  edEl = $('#ed', el); edEl.innerHTML = n.html || '<p><br></p>';
  document.execCommand('styleWithCSS', false, true);
  const mkSw = (arr, mode) => arr.map(c => `<button type="button" class="sw" style="background:${c}" data-act="clr" data-m="${mode}" data-v="${c}"></button>`).join('');
  const base = ['#e8e6e1', '#ef6b5b', '#f2a33a', '#e9d44f', '#5fbf8f', '#4fc3c9', '#6aa6f2', '#b58cf0', '#ff7ab8', '#9aa3b0'];
  const rec = recentColors();
  $('#swt', el).innerHTML = mkSw(base.concat(rec), 'foreColor'); $('#swb', el).innerHTML = mkSw(['#ffe066', '#ffb3a7', '#b8f0c9', '#bfdcff', '#e3ccff', '#d0d4db'].concat(rec), 'hiliteColor');
  $('#ctext', el).onchange = e => { pushRecent(e.target.value); applyColor('foreColor', e.target.value); };
  $('#cback', el).onchange = e => { pushRecent(e.target.value); applyColor('hiliteColor', e.target.value); };
  $('#cellc', el).onchange = e => cellColor(e.target.value);
  $('#ntitle', el).oninput = () => queueSave();
  edEl.addEventListener('input', e => {
    if (e.inputType === 'insertParagraph') { const li = selNode() && selNode().closest && selNode().closest('li'); if (li) li.removeAttribute('data-done'); }
    queueSave();
  });
  edEl.addEventListener('click', e => {
    const li = e.target.closest && e.target.closest('ul.todo > li');
    if (li && e.target === li && e.offsetX < 30) { li.hasAttribute('data-done') ? li.removeAttribute('data-done') : li.setAttribute('data-done', ''); queueSave(); return; }
    const a = e.target.closest && e.target.closest('.att');
    if (a) { a.dataset.doc ? (S.docs.find(d => d.id === a.dataset.doc) ? openViewer(a.dataset.doc) : toast('That file was removed')) : a.dataset.item && (S.items.find(i => i.id === a.dataset.item) ? itemSheet(a.dataset.item) : toast('That item was removed')); }
  });
  edEl.addEventListener('paste', async e => {
    const f = [...(e.clipboardData?.files || [])];
    if (f.length) { e.preventDefault(); const ids = await addFiles(f, { analyse: false }); ids.forEach(insertDocChip); }
  });
  $('#tb1', el).addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); });
  $('#ttools', el).addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); });
  $('#colors', el).addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); });
}
document.addEventListener('selectionchange', () => {
  if (!edEl || !document.body.contains(edEl)) return;
  const s = getSelection();
  if (s.rangeCount && edEl.contains(s.anchorNode)) {
    savedRange = s.getRangeAt(0).cloneRange();
    const tt = $('#ttools'); if (tt) tt.hidden = !curCell();
  }
});
const selNode = () => { const s = getSelection(); const n = s.anchorNode; return n && (n.nodeType === 1 ? n : n.parentElement); };
function restoreSel() { if (!edEl) return; edEl.focus(); if (savedRange) { const s = getSelection(); s.removeAllRanges(); s.addRange(savedRange); } }
function curCell() { const n = savedRange ? savedRange.startContainer : selNode(); const el = n && (n.nodeType === 1 ? n : n.parentElement); return el && edEl && edEl.contains(el) ? el.closest('td,th') : null; }
function queueSave() { const st = $('#nstat'); if (st) st.textContent = 'Saving…'; clearTimeout(saveT); saveT = setTimeout(flushNote, 500); }
async function flushNote() {
  clearTimeout(saveT);
  if (!curNote || !edEl) return;
  curNote.title = ($('#ntitle') || {}).value ?? curNote.title; curNote.html = edEl.innerHTML; curNote.updated = Date.now();
  await DB.put('notes', curNote); const st = $('#nstat'); if (st) st.textContent = 'Saved';
}
function exec(cmd, v) { restoreSel(); document.execCommand(cmd, false, v || null); queueSave(); }
function recentColors() { try { return JSON.parse(localStorage.getItem('fm.colors') || '[]'); } catch { return []; } }
function pushRecent(c) { const r = [c, ...recentColors().filter(x => x !== c)].slice(0, 5); try { localStorage.setItem('fm.colors', JSON.stringify(r)); } catch { } }
function applyColor(mode, v) { restoreSel(); document.execCommand('styleWithCSS', false, true); if (mode === 'foreColor' && !v) document.execCommand('foreColor', false, getComputedStyle(edEl).color); else document.execCommand(mode, false, v); queueSave(); }
function insertHTML(h) { restoreSel(); document.execCommand('insertHTML', false, h); queueSave(); }
function toggleTodo() {
  restoreSel(); const n = selNode(), ul = n && n.closest('ul.todo');
  if (ul) { ul.classList.remove('todo'); ul.querySelectorAll('li').forEach(l => l.removeAttribute('data-done')); }
  else { document.execCommand('insertUnorderedList'); const u = selNode() && selNode().closest('ul'); if (u) u.classList.add('todo'); }
  queueSave();
}
function insertTable() {
  const el = sheet(`<h2>Insert table</h2><form data-form="table" class="stack"><div class="fgrid"><label class="f">Rows<input type="number" name="r" value="4" min="1" max="40"></label><label class="f">Columns<input type="number" name="c" value="4" min="1" max="12"></label></div><label class="row"><input type="checkbox" name="h" checked> First row is a header</label><button class="btn pri">Insert</button></form>`);
  el.querySelector('input').focus();
}
function doInsertTable(f) {
  const r = Math.min(40, +f.r.value || 3), c = Math.min(12, +f.c.value || 3), h = f.h.checked;
  let t = '<table><tbody>';
  for (let i = 0; i < r; i++) t += '<tr>' + [...Array(c)].map(() => (h && i === 0) ? '<th><br></th>' : '<td><br></td>').join('') + '</tr>';
  closeTop(); setTimeout(() => insertHTML(t + '</tbody></table><p><br></p>'), 220);
}
function tableOp(o) {
  const c = curCell(); if (!c) return toast('Tap inside a table first');
  const tr = c.parentElement, tbl = c.closest('table'), i = c.cellIndex;
  const mkc = tag => { const x = document.createElement(tag); x.innerHTML = '<br>'; return x; };
  if (o === 'rowA' || o === 'rowB') { const n = document.createElement('tr'); [...tr.cells].forEach(() => n.appendChild(mkc('td'))); o === 'rowA' ? tr.after(n) : tr.before(n); }
  else if (o === 'colR' || o === 'colL') [...tbl.rows].forEach(r => { const ref = r.cells[i], n = mkc(ref && ref.tagName === 'TH' ? 'th' : 'td'); ref ? (o === 'colR' ? ref.after(n) : ref.before(n)) : r.appendChild(n); });
  else if (o === 'rowD') { if (tbl.rows.length > 1) tr.remove(); else tbl.remove(); }
  else if (o === 'colD') { if (tr.cells.length > 1) [...tbl.rows].forEach(r => r.cells[i] && r.cells[i].remove()); else tbl.remove(); }
  else if (o === 'tabD') tbl.remove();
  else if (o === 'head') { const f = tbl.rows[0], th = f.cells[0].tagName === 'TH'; [...f.cells].forEach(x => { const n = mkc(th ? 'td' : 'th'); n.innerHTML = x.innerHTML; n.style.cssText = x.style.cssText; x.replaceWith(n); }); }
  else if (o === 'sum') {
    let sum = 0, cnt = 0;
    [...tbl.rows].forEach(r => { const x = r.cells[i]; if (!x || x.tagName === 'TH') return; const m = x.textContent.replace(/[, ]/g, '').match(/-?\d+(\.\d+)?/); if (m) { sum += parseFloat(m[0]); cnt++; } });
    const n = tbl.insertRow(-1); [...tbl.rows[0].cells].forEach((_, k) => { const x = mkc('td'); if (k === 0) x.innerHTML = '<b>Total</b>'; if (k === i) x.innerHTML = '<b>' + sum.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '</b>'; n.appendChild(x); });
    toast(`${cnt} numbers added`);
  }
  else if (o === 'cell') { $('#cellc').click(); return; }
  queueSave();
}
function cellColor(v) { const c = curCell(); if (c) { c.style.background = v; c.style.color = '#111'; queueSave(); } }
function insertDocChip(id) { const d = S.docs.find(x => x.id === id); if (d) insertHTML(`<span class="att" contenteditable="false" data-doc="${id}">${esc(d.name)}</span>&nbsp;`); }
function insertStamp() { insertHTML(`<b>${new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</b> – `); }
function linkItemSheet() {
  if (!S.items.length) return toast('No tracker items yet');
  sheet(`<h2>Link a tracker item</h2><div class="stack">${S.items.slice().sort((a, b) => b.updated - a.updated).slice(0, 40).map(i => `<button class="item" data-act="linkpick" data-id="${i.id}"><span class="tag t-${i.type}">${TYPES[i.type].tag}</span><span class="grow ttl">${esc(i.title)}<div class="sm mut">${esc(i.ref || '')}</div></span></button>`).join('')}</div>`);
}

/* =====================================================================
   TRACKER: bills, PO, invoices, defects, jobs, contract expiry
   ===================================================================== */
function itemRow(i) {
  const u = urgency(i), T = TYPES[i.type];
  return `<button class="item" data-act="item-open" data-id="${i.id}"><span class="tag t-${i.type}">${T.tag}</span>
    <span class="grow"><div class="ttl">${esc(i.title)}</div><div class="sm mut">${esc([i.ref, i.party, i.loc].filter(Boolean).join(' · '))}${i.amount ? ` <span class="amt">${money(i.amount)}</span>` : ''}</div>
    <div class="sm mut">${i.status}${i[T.keyField] ? ' · ' + T.keyLabel.split(' ')[0] + ' ' + fmtDate(i[T.keyField]) : ''}${(i.docs || []).length ? ' · &#128206;' + i.docs.length : ''}</div></span>
    <span class="tag u-${u.lvl}">${u.txt}</span></button>`;
}
function renderTracker() {
  const q = S.q.items.toLowerCase(), f = S.itemType;
  let list = S.items.filter(i => {
    const u = urgency(i);
    if (f === 'over' && u.lvl !== 'over') return false;
    if (f === 'soon' && !['today', 'soon', 'over'].includes(u.lvl)) return false;
    if (f === 'unpaid' && !(['bill', 'inv'].includes(i.type) && u.lvl !== 'done')) return false;
    if (TYPES[f] && i.type !== f) return false;
    if (S.itemOpen && u.lvl === 'done') return false;
    return !q || [i.title, i.ref, i.party, i.loc, i.notes].join(' ').toLowerCase().includes(q);
  });
  const rank = { over: 0, today: 1, soon: 2, warn: 3, ok: 4, none: 5, done: 6 };
  list.sort((a, b) => { const ua = urgency(a), ub = urgency(b); return rank[ua.lvl] - rank[ub.lvl] || (ua.d ?? 9e9) - (ub.d ?? 9e9); });
  const pills = [['all', 'All'], ...Object.entries(TYPES).map(([k, v]) => [k, v.label]), ['over', 'Overdue'], ['soon', 'Due soon'], ['unpaid', 'Unpaid']];
  $('#view').innerHTML = `<div class="top"><h1>Tracker</h1><label class="row sm mut"><input type="checkbox" id="openonly" ${S.itemOpen ? 'checked' : ''}> Open only</label></div>
    <input type="search" class="search" id="isearch" placeholder="Search ref, vendor, title, location" value="${esc(S.q.items)}">
    <div class="pills">${pills.map(([k, l]) => `<button class="pill ${f === k ? 'on' : ''}" data-act="ifilter" data-k="${k}">${l}</button>`).join('')}</div>
    ${list.length ? `<div class="stack">${list.map(itemRow).join('')}</div>` : `<div class="empty"><b>${S.items.length ? 'Nothing here' : 'Nothing tracked yet'}</b>Add bills, POs, invoices, defects, site jobs and contracts with their expiry dates.</div>`}
    <button class="fab" data-act="item-new" aria-label="Add item">+</button>`;
  const s = $('#isearch'); s.oninput = () => { S.q.items = s.value; const p = s.selectionStart; renderTracker(); const n = $('#isearch'); n.focus(); n.setSelectionRange(p, p); };
  $('#openonly').onchange = e => { S.itemOpen = e.target.checked; renderTracker(); };
}
let draftDocs = [];
function itemSheet(id, pre = {}) {
  const old = S.items.find(x => x.id === id);
  const it = old || { type: 'bill', status: '', title: '', ref: '', party: '', loc: '', amount: '', date: todayStr(), due: '', expiry: '', notes: '', docs: [], ...pre };
  draftDocs = [...(it.docs || [])];
  const el = sheet(`<h2>${old ? 'Edit item' : 'New item'}</h2>
    <form data-form="item" class="stack"><input type="hidden" name="id" value="${old ? old.id : ''}">
      <div class="fgrid"><label class="f">Type<select name="type">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label>
      <label class="f">Status<select name="status"></select></label>
      <label class="f full">Title<input type="text" name="title" value="${esc(it.title)}" required placeholder="e.g. TNB bill Nov / AC leak L2 unit 5"></label>
      <label class="f">Ref no.<input type="text" name="ref" value="${esc(it.ref)}" placeholder="INV / PO / contract no."></label>
      <label class="f"><span id="plabel">Vendor / tenant</span><input type="text" name="party" value="${esc(it.party)}"></label>
      <label class="f" id="locbox">Location / unit<input type="text" name="loc" value="${esc(it.loc || '')}"></label>
      <label class="f">Amount (RM)<input type="number" step="0.01" name="amount" value="${it.amount ?? ''}"></label>
      <label class="f"><span id="dlabel">Date</span><input type="date" name="date" value="${it.date || ''}"></label>
      <label class="f"><span id="klabel">Due date</span><input type="date" name="key" value="${it[TYPES[it.type].keyField] || ''}"></label>
      <label class="f full">Notes<textarea name="notes">${esc(it.notes || '')}</textarea></label></div>
      <div><div class="eyebrow" style="margin-bottom:6px">Attachments</div><div class="row" style="flex-wrap:wrap;gap:6px" id="dchips"></div>
      <div class="row" style="margin-top:8px"><button type="button" class="btn sm" data-act="item-attach">Attach file</button><button type="button" class="btn sm" data-act="item-photo">Take photo</button></div></div>
      <div class="row">${old ? `<button type="button" class="btn bad" data-act="item-del" data-id="${old.id}">Delete</button>` : ''}<span class="grow"></span><button class="btn pri">Save</button></div></form>`);
  const f = $('form', el);
  const sync = (keepStatus) => {
    const T = TYPES[f.type.value];
    f.status.innerHTML = T.statuses.map(s => `<option>${s}</option>`).join('');
    f.status.value = keepStatus && T.statuses.includes(it.status) ? it.status : T.statuses[0];
    $('#klabel', el).textContent = T.keyLabel; $('#dlabel', el).textContent = f.type.value === 'contract' ? 'Start date' : 'Issue date';
    $('#plabel', el).textContent = { defect: 'Reported by / contractor', job: 'Assigned to', contract: 'Counterparty (tenant / vendor)' }[f.type.value] || 'Vendor / tenant';
    $('#locbox', el).hidden = !['defect', 'job'].includes(f.type.value);
  };
  f.type.value = it.type; sync(true); f.type.onchange = () => sync(false);
  drawDraftChips();
}
function drawDraftChips() {
  const h = $('#dchips'); if (!h) return;
  h.innerHTML = draftDocs.map(id => { const d = S.docs.find(x => x.id === id); return d ? `<span class="row" style="gap:2px"><button type="button" class="chip att" data-act="doc-open" data-id="${id}">${esc(d.name)}</button><button type="button" class="iconbtn" style="width:26px;height:26px" data-act="draft-rm" data-id="${id}">&times;</button></span>` : ''; }).join('') || '<span class="mut sm">None</span>';
}
async function saveItem(f) {
  const fd = new FormData(f), old = S.items.find(x => x.id === fd.get('id')), type = fd.get('type'), T = TYPES[type];
  const it = { ...(old || {}), id: old ? old.id : uid(), type, status: fd.get('status'), title: fd.get('title').trim(), ref: fd.get('ref').trim(), party: fd.get('party').trim(), loc: fd.get('loc').trim(),
    amount: fd.get('amount') === '' ? '' : Number(fd.get('amount')), date: fd.get('date'), notes: fd.get('notes'), docs: [...draftDocs], updated: Date.now() };
  it.due = type === 'contract' ? '' : fd.get('key'); it.expiry = type === 'contract' ? fd.get('key') : '';
  await DB.put('items', it);
  S.items = old ? S.items.map(x => x.id === it.id ? it : x) : [...S.items, it];
  closeTop(); render();
}

/* =====================================================================
   VAULT: attach documents, view PDFs offline, auto-categorise
   ===================================================================== */
async function pdfText(blob, maxPages = 12) {
  const pdf = await pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;
  let out = '';
  for (let i = 1; i <= Math.min(pdf.numPages, maxPages); i++) {
    const c = await (await pdf.getPage(i)).getTextContent(); let last = null, line = '';
    for (const it of c.items) { const y = it.transform[5]; if (last !== null && Math.abs(y - last) > 3) { out += line.trim() + '\n'; line = ''; } line += it.str + ' '; last = y; }
    out += line.trim() + '\n';
  }
  return { text: out, pages: pdf.numPages };
}
async function addFiles(files, { analyse = true } = {}) {
  const ids = [];
  for (const file of files) {
    const id = uid(), isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name), isImg = file.type.startsWith('image/');
    const d = { id, name: file.name || (isImg ? 'Photo ' + new Date().toLocaleString('en-GB') : 'File'), mime: file.type || (isPdf ? 'application/pdf' : ''), size: file.size, added: Date.now(), category: isImg ? 'Photo' : 'Other', fields: {}, text: '' };
    if (isPdf && analyse) {
      try { const r = await pdfText(file); d.pages = r.pages; d.text = r.text.slice(0, 40000); if (r.text.trim().length > 20) { const a = analyseText(r.text, d.name); d.category = a.category; d.fields = { ref: a.ref, vendor: a.vendor, amount: a.amount, date: a.date, due: a.due, expiry: a.expiry }; } else d.scanned = true; }
      catch (e) { console.warn('PDF analyse failed', e); }
    }
    await DB.put('blobs', { id, blob: file }); await DB.put('docs', d); S.docs.push(d); ids.push(id);
  }
  return ids;
}
function pickFiles({ accept = '', capture = false, multiple = true } = {}) {
  return new Promise(res => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = multiple; if (capture) i.capture = 'environment';
    i.onchange = () => res([...i.files]); i.click();
  });
}
async function uploadFlow(opts, after) {
  const files = await pickFiles(opts); if (!files.length) return;
  toast('Reading…'); const ids = await addFiles(files); toast(files.length + ' file(s) added'); after && after(ids);
}
function renderVault() {
  const q = S.q.vault.toLowerCase(), cats = ['all', ...new Set(S.docs.map(d => d.category))];
  const list = S.docs.filter(d => (S.vaultCat === 'all' || d.category === S.vaultCat) && (!q || (d.name + ' ' + (d.text || '') + ' ' + Object.values(d.fields || {}).join(' ')).toLowerCase().includes(q))).sort((a, b) => b.added - a.added);
  $('#view').innerHTML = `<div class="top"><h1>Vault</h1><span class="mut sm">${S.docs.length} files</span></div>
    <input type="search" class="search" id="vsearch" placeholder="Search names and text inside PDFs" value="${esc(S.q.vault)}">
    <div class="pills">${cats.map(c => `<button class="pill ${S.vaultCat === c ? 'on' : ''}" data-act="vcat" data-k="${esc(c)}">${c === 'all' ? 'All' : esc(c)}</button>`).join('')}</div>
    ${list.length ? `<div class="stack">${list.map(d => {
      const f = d.fields || {}, n = f.expiry ? daysBetween(todayStr(), f.expiry) : null;
      return `<button class="item" data-act="doc-open" data-id="${d.id}"><span class="tag t-doc">${esc((d.category || 'Other').toUpperCase().slice(0, 7))}</span><span class="grow"><div class="ttl">${esc(d.name)}</div>
        <div class="hl">${f.ref ? `<span>${esc(f.ref)}</span>` : ''}${f.vendor ? `<span>${esc(f.vendor.slice(0, 28))}</span>` : ''}${f.amount ? `<span>${money(f.amount)}</span>` : ''}${f.expiry ? `<span class="${n != null && n < 60 ? 'u-over tag' : ''}">exp ${fmtDate(f.expiry)}</span>` : ''}${d.scanned ? '<span>scanned, no text</span>' : ''}</div>
        <div class="sm mut" style="margin-top:4px">${fmtSize(d.size)} · ${new Date(d.added).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</div></span></button>`;
    }).join('')}</div>` : `<div class="empty"><b>${S.docs.length ? 'No matches' : 'Vault is empty'}</b>Add PDFs or photos. PDFs are read on your device to detect the type, reference, amount and expiry.</div>`}
    <div class="row" style="margin-top:14px"><button class="btn pri" data-act="vault-add">Add files</button><button class="btn" data-act="vault-photo">Take photo</button></div>`;
  const s = $('#vsearch'); s.oninput = () => { S.q.vault = s.value; const p = s.selectionStart; renderVault(); const n = $('#vsearch'); n.focus(); n.setSelectionRange(p, p); };
}
let viewerUrl = null, viewerZoom = 1;
async function openViewer(id) {
  const d = S.docs.find(x => x.id === id); if (!d) return;
  viewerZoom = 1;
  const el = ov(`<div class="bar2"><button class="iconbtn" data-act="back">&larr;</button><div class="grow ttl" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(d.name)}</div>
    <button class="iconbtn" data-act="zoom" data-z="-0.25">&minus;</button><button class="iconbtn" data-act="zoom" data-z="0.25">+</button><button class="btn sm" data-act="doc-details" data-id="${id}">Details</button></div>
    <div class="vbody" id="vb"><div class="empty">Loading…</div></div>`, 'full', () => { if (viewerUrl) { URL.revokeObjectURL(viewerUrl); viewerUrl = null; } });
  el.dataset.doc = id;
  let rec = await DB.get('blobs', id);
  if (!rec) { $('#vb', el).innerHTML = '<div class="empty"><b>Downloading…</b></div>'; rec = await Sync.fetchBlob(id); }
  if (!rec) { $('#vb', el).innerHTML = '<div class="empty"><b>File is not on this device yet</b>Connect to the internet and sign in to download it.</div>'; return; }
  const host = $('#vb', el); host._blob = rec.blob;
  if (d.mime === 'application/pdf' || /\.pdf$/i.test(d.name)) await drawPdf(host);
  else if (d.mime.startsWith('image/')) { viewerUrl = URL.createObjectURL(rec.blob); host.innerHTML = `<img src="${viewerUrl}" alt="">`; host._img = true; }
  else { viewerUrl = URL.createObjectURL(rec.blob); host.innerHTML = `<div class="empty"><b>No in-app preview for this file type</b><a class="btn pri" href="${viewerUrl}" download="${esc(d.name)}">Download</a></div>`; }
}
async function drawPdf(host) {
  try {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
    const pdf = await pdfjsLib.getDocument({ data: await host._blob.arrayBuffer() }).promise;
    const w = Math.max(280, Math.min(host.clientWidth - 20, 1000)) * viewerZoom, p1 = await pdf.getPage(1), v1 = p1.getViewport({ scale: 1 });
    host.innerHTML = '';
    const io = new IntersectionObserver(es => es.forEach(async en => {
      if (!en.isIntersecting) return; const wrap = en.target; io.unobserve(wrap);
      const pg = await pdf.getPage(+wrap.dataset.i), v = pg.getViewport({ scale: 1 }), sc = w / v.width, dpr = Math.min(window.devicePixelRatio || 1, 2), vp = pg.getViewport({ scale: sc * dpr });
      const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; c.style.width = w + 'px'; c.style.height = (vp.height / dpr) + 'px';
      await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise; wrap.style.height = ''; wrap.appendChild(c);
    }), { root: host, rootMargin: '800px' });
    for (let i = 1; i <= pdf.numPages; i++) { const wrap = document.createElement('div'); wrap.className = 'pg'; wrap.dataset.i = i; wrap.style.height = (w * v1.height / v1.width) + 'px'; wrap.style.width = w + 'px'; host.appendChild(wrap); io.observe(wrap); }
  } catch (e) { console.error(e); host.innerHTML = '<div class="empty"><b>Could not display this PDF</b>It may be damaged or password-protected. You can still download it from Details.</div>'; }
}
function docDetails(id) {
  const d = S.docs.find(x => x.id === id); if (!d) return; const f = d.fields || {};
  const el = sheet(`<h2>Details</h2><form data-form="doc" class="stack"><input type="hidden" name="id" value="${id}">
    <div class="sm mut">${d.scanned ? 'This looks like a scanned image PDF, so no text could be read. Fill the fields by hand.' : d.category !== 'Photo' && d.text ? 'Detected from the document text. Correct anything that is off.' : ''}</div>
    <label class="f">File name<input type="text" name="name" value="${esc(d.name)}"></label>
    <div class="fgrid"><label class="f">Category<select name="category">${CAT_LIST.map(c => `<option ${c === d.category ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
    <label class="f">Reference no.<input type="text" name="ref" value="${esc(f.ref || '')}"></label>
    <label class="f full">Vendor / party<input type="text" name="vendor" value="${esc(f.vendor || '')}"></label>
    <label class="f">Amount (RM)<input type="number" step="0.01" name="amount" value="${f.amount ?? ''}"></label>
    <label class="f">Doc date<input type="date" name="date" value="${f.date || ''}"></label>
    <label class="f">Due date<input type="date" name="due" value="${f.due || ''}"></label>
    <label class="f">Expiry date<input type="date" name="expiry" value="${f.expiry || ''}"></label></div>
    <div class="row" style="flex-wrap:wrap"><button class="btn pri">Save</button><button type="button" class="btn" data-act="doc-to-item" data-id="${id}">Create tracker item</button><button type="button" class="btn" data-act="doc-dl" data-id="${id}">Download</button><span class="grow"></span><button type="button" class="btn bad" data-act="doc-del" data-id="${id}">Delete</button></div></form>`);
  return el;
}
async function saveDoc(f) {
  const fd = new FormData(f), d = S.docs.find(x => x.id === fd.get('id')); if (!d) return;
  d.name = fd.get('name').trim() || d.name; d.category = fd.get('category');
  d.fields = { ref: fd.get('ref').trim(), vendor: fd.get('vendor').trim(), amount: fd.get('amount') === '' ? null : Number(fd.get('amount')), date: fd.get('date'), due: fd.get('due'), expiry: fd.get('expiry') };
  await DB.put('docs', d); closeTop(); render(); toast('Saved');
}
function docToItem(id) {
  const d = S.docs.find(x => x.id === id), f = d.fields || {}, type = CAT_TO_TYPE[d.category] || 'job';
  if (ovStack.length) history.go(-ovStack.length);
  setTimeout(() => itemSheet(null, { type, title: [d.category, f.vendor].filter(Boolean).join(' · ') || d.name, ref: f.ref || '', party: f.vendor || '', amount: f.amount ?? '', date: f.date || todayStr(), due: type === 'contract' ? '' : (f.due || ''), expiry: type === 'contract' ? (f.expiry || '') : '', docs: [id] }), 300);
}

/* =====================================================================
   MORE: theme, backup, storage
   ===================================================================== */
function renderMore() {
  const theme = localStorage.getItem('fm.theme') || 'auto';
  $('#view').innerHTML = `<div class="top"><h1>More</h1></div><div class="stack">
    <div class="card"><div class="eyebrow">Appearance</div><div class="seg" style="margin-top:8px">${['auto', 'dark', 'light'].map(t => `<button data-act="theme" data-v="${t}" class="${theme === t ? 'on' : ''}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div></div>
    ${syncCard()}
    <div class="card"><div class="eyebrow">Backup</div><p class="sm mut" style="margin:6px 0 10px">Everything lives on this device. Export a backup file regularly and keep it somewhere safe (also how you move to a new phone).</p>
      <div class="row" style="flex-wrap:wrap"><button class="btn pri" data-act="export">Export backup</button><button class="btn" data-act="import">Import backup</button></div></div>
    <div class="card"><div class="eyebrow">Storage</div><div id="stor" class="sm mut" style="margin:6px 0 10px">Checking…</div><button class="btn" data-act="persist">Ask the browser to keep my data</button></div>
    <div class="card"><div class="eyebrow">App version</div><p class="sm mut" style="margin:6px 0 10px">Version <span class="mono" id="swv">…</span>. After new changes are pushed to GitHub, tap the button to load them.</p><button class="btn pri" data-act="check-update">Check for update</button></div>
    <div class="card"><div class="eyebrow">About</div><p class="sm mut" style="margin:6px 0 0">FM Desk works offline once opened. Install it from your browser menu (Add to Home Screen). Notes ${S.notes.length} · Routines ${S.routines.length} · Items ${S.items.length} · Files ${S.docs.length}</p></div></div>`;
  askVersion().then(v => { const e = $('#swv'); if (e) e.textContent = (v || 'dev').replace('fmdesk-', ''); });
  if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then(e => { const s = $('#stor'); if (s) s.textContent = `Using ${fmtSize(e.usage || 0)} of about ${fmtSize(e.quota || 0)}.`; });
}
function syncCard() {
  if (!Sync.available()) return '';
  const u = Sync.user(), i = Sync.info;
  const state = i.error ? `<span style="color:var(--bad)">Sync problem: ${esc(i.error)}</span>`
    : i.busy ? 'Syncing…' : !navigator.onLine ? `Offline. ${i.pending} change(s) waiting.`
    : i.last ? `Synced ${new Date(i.last).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}${i.pending ? ` · ${i.pending} waiting` : ''}` : 'Not synced yet';
  if (u) return `<div class="card"><div class="eyebrow">Cloud sync</div><p class="sm" style="margin:6px 0 2px">Signed in as <b>${esc(u.email)}</b></p><p class="sm mut" style="margin:0 0 10px">${state}</p>
    <div class="row" style="flex-wrap:wrap"><button class="btn pri" data-act="sync-now">Sync now</button><button class="btn" data-act="sign-out">Sign out</button></div>
    <p class="sm mut" style="margin:10px 0 0">Works offline. Changes are queued and sent automatically when you are online. Signing out keeps the data on this device.</p></div>`;
  return `<div class="card"><div class="eyebrow">Cloud sync (optional)</div><p class="sm mut" style="margin:6px 0 10px">Sign in to keep your phone and computer in step. Your data stays on this device either way.</p>
    <form data-form="auth" class="stack"><input type="text" name="email" inputmode="email" autocomplete="username" placeholder="Email" required><input type="password" name="password" autocomplete="current-password" placeholder="Password (6+ characters)" required>
    <div class="row"><button class="btn pri" name="mode" value="in">Sign in</button><button class="btn" name="mode" value="up">Create account</button></div></form></div>`;
}
async function doAuth(f, submitter) {
  const email = f.email.value.trim(), pw = f.password.value, mode = submitter && submitter.value;
  if (pw.length < 6) return toast('Password needs 6+ characters');
  toast(mode === 'up' ? 'Creating account…' : 'Signing in…');
  if (mode === 'up') {
    const r = await Sync.signUp(email, pw);
    if (r.error) return toast(r.error.message);
    toast(r.needsConfirm ? 'Check your email to confirm, then sign in' : 'Account created');
  } else {
    const r = await Sync.signIn(email, pw);
    if (r.error) return toast(r.error.message);
    toast('Signed in. Syncing…');
  }
  renderMore();
}
let swVersion = '';
async function askVersion() {
  try {
    const c = navigator.serviceWorker && navigator.serviceWorker.controller; if (!c) return '';
    return await new Promise(res => { const ch = new MessageChannel(); ch.port1.onmessage = e => res(e.data); c.postMessage('version', [ch.port2]); setTimeout(() => res(''), 1500); });
  } catch { return ''; }
}
async function checkUpdate() {
  if (!('serviceWorker' in navigator)) return toast('Updates not supported in this browser');
  if (!navigator.onLine) return toast('You are offline. Connect to check for updates.');
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return toast('Not ready yet. Reload the page once and try again.');
  toast('Checking for updates…');
  let found = false; const onFound = () => { found = true; };
  reg.addEventListener('updatefound', onFound);
  try { await reg.update(); } catch (e) { reg.removeEventListener('updatefound', onFound); return toast('Could not reach the server'); }
  await new Promise(r => setTimeout(r, 1200));
  reg.removeEventListener('updatefound', onFound);
  if (found || reg.installing || reg.waiting) { toast('New version found. Updating…'); return; } // page reloads itself when it takes over
  toast('You are on the latest version');
}
const blobToB64 = b => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
async function exportAll() {
  toast('Preparing backup…');
  const out = { app: 'fmdesk', v: 1, at: new Date().toISOString() };
  for (const s of ['notes', 'routines', 'log', 'items', 'docs']) out[s] = await DB.all(s);
  out.blobs = []; for (const b of await DB.all('blobs')) out.blobs.push({ id: b.id, data: await blobToB64(b.blob) });
  const url = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = `fm-desk-backup-${todayStr()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast('Backup downloaded');
}
async function importAll() {
  const [f] = await pickFiles({ accept: '.json,application/json', multiple: false }); if (!f) return;
  try {
    const j = JSON.parse(await f.text()); if (j.app !== 'fmdesk') throw new Error('Not an FM Desk backup');
    for (const s of ['notes', 'routines', 'log', 'items', 'docs']) for (const o of (j[s] || [])) await DB.put(s, o);
    for (const b of (j.blobs || [])) await DB.put('blobs', { id: b.id, blob: await (await fetch(b.data)).blob() });
    await loadAll(); render(); toast('Backup restored (merged with existing data)');
  } catch (e) { toast('Import failed: ' + e.message); }
}

/* =====================================================================
   events
   ===================================================================== */
const A = {
  tab: t => { S.tab = t.dataset.k; render(); window.scrollTo(0, 0); },
  rv: t => { S.rv = t.dataset.v; renderToday(); },
  dnav: t => {
    const n = +t.dataset.n; if (n === 0) S.date = todayStr();
    else if (S.rv === 'month') { const d = parseYmd(S.date); d.setDate(1); d.setMonth(d.getMonth() + (n < 0 ? -1 : 1)); S.date = ymd(d); }
    else S.date = ymd(addDays(parseYmd(S.date), n));
    renderToday();
  },
  pickday: t => { S.date = t.dataset.d; S.rv = 'day'; renderToday(); },
  tick: t => toggleTick(t.dataset.id, t.dataset.d),
  'routine-new': () => routineSheet(null),
  'routine-edit': t => routineSheet(t.dataset.id),
  'routine-del': async t => { if (!confirm('Delete this routine and its tick history?')) return; const id = t.dataset.id; await DB.del('routines', id); S.routines = S.routines.filter(r => r.id !== id); for (const k of [...S.logSet]) if (k.startsWith(id + '|')) { S.logSet.delete(k); await DB.del('log', k); } closeTop(); renderToday(); },
  starter: addStarter,
  'go-tracker': t => { S.itemType = t.dataset.f; S.itemOpen = true; S.tab = 'tracker'; render(); },
  back: () => closeTop(),
  'note-sheet': noteSheet, 'note-new': t => newNote(+t.dataset.i), 'note-open': t => openNote(t.dataset.id),
  'note-pin': t => { curNote.pinned = !curNote.pinned; t.innerHTML = curNote.pinned ? '&#9733;' : '&#9734;'; queueSave(); },
  'note-del': async () => { if (!confirm('Delete this note?')) return; const id = curNote.id; clearTimeout(saveT); curNote = null; await DB.del('notes', id); S.notes = S.notes.filter(n => n.id !== id); closeTop(); },
  todo: toggleTodo, colors: () => { const c = $('#colors'); c.hidden = !c.hidden; },
  clr: t => { applyColor(t.dataset.m, t.dataset.v); },
  'table-ins': insertTable, t: t => tableOp(t.dataset.o),
  attach: () => pickerSheet(ids => ids.forEach(insertDocChip)),
  photo: () => uploadFlow({ accept: 'image/*', capture: true, multiple: false }, ids => ids.forEach(insertDocChip)),
  stamp: insertStamp, linkitem: linkItemSheet,
  linkpick: t => { const i = S.items.find(x => x.id === t.dataset.id); closeTop(); setTimeout(() => insertHTML(`<span class="att item" contenteditable="false" data-item="${i.id}">${esc(i.title)}</span>&nbsp;`), 220); },
  'item-new': () => itemSheet(null), 'item-open': t => itemSheet(t.dataset.id),
  ifilter: t => { S.itemType = t.dataset.k; renderTracker(); },
  'item-del': async t => { if (!confirm('Delete this item?')) return; const id = t.dataset.id; await DB.del('items', id); S.items = S.items.filter(i => i.id !== id); closeTop(); render(); },
  'item-attach': () => pickerSheet(ids => { draftDocs.push(...ids.filter(i => !draftDocs.includes(i))); drawDraftChips(); }),
  'item-photo': () => uploadFlow({ accept: 'image/*', capture: true, multiple: false }, ids => { draftDocs.push(...ids); drawDraftChips(); }),
  'draft-rm': t => { draftDocs = draftDocs.filter(i => i !== t.dataset.id); drawDraftChips(); },
  'vault-add': () => uploadFlow({ accept: '.pdf,image/*,.doc,.docx,.xls,.xlsx', multiple: true }, renderVault),
  'vault-photo': () => uploadFlow({ accept: 'image/*', capture: true, multiple: false }, renderVault),
  vcat: t => { S.vaultCat = t.dataset.k; renderVault(); },
  'doc-open': t => openViewer(t.dataset.id), 'doc-details': t => docDetails(t.dataset.id),
  zoom: async t => { viewerZoom = Math.min(3, Math.max(0.5, viewerZoom + +t.dataset.z)); const h = $('#vb', ovStack[ovStack.length - 1]) || $('#vb'); if (h && h._blob) await drawPdf(h); else if (h && h._img) { const im = $('img', h); im.style.maxWidth = 'none'; im.style.width = (viewerZoom * 100) + '%'; } },
  'doc-to-item': t => docToItem(t.dataset.id),
  'doc-dl': async t => { const d = S.docs.find(x => x.id === t.dataset.id), r = (await DB.get('blobs', d.id)) || (await Sync.fetchBlob(d.id)); if (!r) return toast('File not available offline'); const u = URL.createObjectURL(r.blob), a = document.createElement('a'); a.href = u; a.download = d.name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 5000); },
  'doc-del': async t => { if (!confirm('Delete this file from the vault?')) return; const id = t.dataset.id; await DB.del('docs', id); await DB.del('blobs', id); S.docs = S.docs.filter(d => d.id !== id); if (ovStack.length) history.go(-ovStack.length); setTimeout(render, 250); },
  pick: t => { const id = t.dataset.id; closeTop(); const cb = pickCb; setTimeout(() => cb && cb([id]), 220); },
  'pick-upload': () => { const cb = pickCb; closeTop(); setTimeout(() => uploadFlow({ accept: '.pdf,image/*', multiple: true }, cb), 220); },
  theme: t => { localStorage.setItem('fm.theme', t.dataset.v); applyTheme(); renderMore(); },
  export: exportAll, import: importAll,
  'check-update': checkUpdate,
  'sync-now': () => { toast('Syncing…'); Sync.syncNow(); },
  'sign-out': async () => { await Sync.signOut(); renderMore(); },
  persist: async () => { const ok = navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false; toast(ok ? 'Storage will be kept' : 'Browser declined. Keep regular backups.'); }
};
let pickCb = null;
function pickerSheet(cb) {
  pickCb = cb;
  sheet(`<h2>Attach a file</h2><button class="btn pri" data-act="pick-upload" style="width:100%;margin-bottom:12px">Upload from device</button>
    <div class="eyebrow" style="margin-bottom:6px">Or pick from the vault</div><div class="stack">${S.docs.slice().sort((a, b) => b.added - a.added).slice(0, 30).map(d => `<button class="item" data-act="pick" data-id="${d.id}"><span class="tag t-doc">${esc((d.category || '').slice(0, 7).toUpperCase())}</span><span class="grow ttl">${esc(d.name)}</span></button>`).join('') || '<div class="mut sm">Vault is empty</div>'}</div>`);
}
document.addEventListener('click', e => {
  const t = e.target.closest('[data-act]'); if (t && A[t.dataset.act]) { e.preventDefault(); A[t.dataset.act](t); return; }
  const c = e.target.closest('[data-cmd]'); if (c) { e.preventDefault(); exec(c.dataset.cmd, c.dataset.v); }
});
document.addEventListener('submit', e => {
  const f = e.target.closest('[data-form]'); if (!f) return; e.preventDefault();
  ({ routine: saveRoutine, item: saveItem, doc: saveDoc, table: doInsertTable, auth: f => doAuth(f, e.submitter) })[f.dataset.form](f);
});
function applyTheme() { const t = localStorage.getItem('fm.theme') || 'auto'; if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t; }
document.addEventListener('visibilitychange', () => { if (document.hidden) flushNote(); else if (S.tab === 'today' && !ovStack.length) { if (S.date !== todayStr() && S.rv === 'day' && false) S.date = todayStr(); renderToday(); } });

(async function init() {
  applyTheme();
  try { await openDB(); await loadAll(); } catch (e) { $('#view').innerHTML = '<div class="empty"><b>Storage unavailable</b>This browser blocked local storage (private mode?). Open FM Desk in a normal window.</div>'; return; }
  render();
  Sync.onStatus = () => { if (S.tab === 'more' && !ovStack.length && !document.activeElement.closest?.('form')) renderMore(); };
  Sync.onChanged = async () => { if (ovStack.length) { reloadPending = true; return; } await loadAll(); render(); };
  Sync.init().catch(e => console.warn('sync init', e));
  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller; let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', async () => {
      if (!hadController || reloading) return; reloading = true;
      try { await flushNote(); } catch { }
      toast('Updated. Reloading…'); setTimeout(() => location.reload(), 600);
    });
    navigator.serviceWorker.register('sw.js').then(r => { r.update().catch(() => { }); }).catch(() => { });
  }
})();
