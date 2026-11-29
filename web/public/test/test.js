import * as pdfjsLib from './vendor/pdf.min.mjs';
pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.mjs';

const $ = id => document.getElementById(id);
const FORMS = {};              // dir -> { name, items, options, qpages }
let CFG = null;                // active form config
let N = 0;

// Pacing grounded in NBME self-assessment rules: standard-paced 1h15m per
// 50-item block; self-paced is 4x standard (5h).
// https://www.nbme.org/common-questions/examinees-self-assessments/
const MODES = { timed: 75 * 60, paced: 5 * 3600 };

// Source pages are app screenshots carrying their own frozen chrome (navy title
// bar with a static clock, fake nav buttons, watermark). Pixel-audited across
// all 151 pages: chrome is rows 0-49 and 701-751; every question, figure and
// choice sits inside rows 50-700. Crop to that band so only live controls remain.
const CROP_TOP = 50 / 752, CROP_BOT = 701 / 752;

// ---------- storage ----------
function idbOpen() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('vm-test', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbSet(k, v) {
  const db = await idbOpen();
  return new Promise((res, rej) => {
    const t = db.transaction('kv', 'readwrite');
    t.objectStore('kv').put(v, k);
    t.oncomplete = () => res(); t.onerror = () => rej(t.error);
  });
}
async function idbGet(k) {
  const db = await idbOpen();
  return new Promise((res, rej) => {
    const r = db.transaction('kv').objectStore('kv').get(k);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}

const SKEY = 'vm-test-session-v3';
function blankSession() {
  return {
    status: 'idle', mode: 'timed', dir: null, current: 1,
    answers: {}, marked: [], notes: {}, struck: {}, hl: {},
    elapsed: 0, perItem: {}, score: null, submittedAt: null,
    settings: { zoom: 100, theme: 'default', showStrikeout: false }
  };
}
function loadSession() {
  try {
    let rawText = localStorage.getItem(SKEY);
    if (!rawText) {
      // Migrate a session saved by the pre-split build (key vm-test-session-v1)
      // so existing progress is not silently discarded.
      const legacy = localStorage.getItem('vm-test-session-v1');
      if (legacy) {
        localStorage.setItem(SKEY, legacy);
        localStorage.removeItem('vm-test-session-v1');
        rawText = legacy;
      }
    }
    const raw = JSON.parse(rawText || '{}');
    const s = Object.assign(blankSession(), raw);
    s.settings = Object.assign(blankSession().settings, raw.settings || {});
    return s;
  } catch { return blankSession(); }
}
let S = loadSession();
function save() { localStorage.setItem(SKEY, JSON.stringify(S)); }
function markDirty() { save(); }

// ---------- pdf docs ----------
let qDoc = null, aDoc = null, keyCache = null, aPagesCache = null;
async function openDocs() {
  const qb = await idbGet('qpdf');
  if (qb) qDoc = await pdfjsLib.getDocument({ data: await qb.arrayBuffer() }).promise;
  const ab = await idbGet('apdf');
  if (ab) aDoc = await pdfjsLib.getDocument({ data: await ab.arrayBuffer() }).promise;
  keyCache = await idbGet('key') || null;
  aPagesCache = await idbGet('amap') || null;
}

async function renderPages(doc, pageNums, container) {
  container.innerHTML = '';
  const width = Math.min(container.clientWidth || container.parentElement.clientWidth || 900, 1000);
  for (const pn of pageNums) {
    const page = await doc.getPage(pn);
    const base = page.getViewport({ scale: 1 });
    const scale = (width / base.width) * (window.devicePixelRatio || 1) * 1.5;
    const vp = page.getViewport({ scale });
    const off = document.createElement('canvas');
    off.width = vp.width; off.height = vp.height;
    await page.render({ canvasContext: off.getContext('2d'), viewport: vp }).promise;
    const sy = Math.round(off.height * CROP_TOP);
    const sh = Math.round(off.height * CROP_BOT) - sy;
    const c = document.createElement('canvas');
    c.width = off.width; c.height = sh;
    c.style.width = '100%';
    c.getContext('2d').drawImage(off, 0, sy, off.width, sh, 0, 0, off.width, sh);
    container.appendChild(c);
  }
}

// ---------- theme + resize (NBME mechanism: class on <html>) ----------
function applyTheme() {
  const el = document.documentElement;
  el.classList.toggle('default', S.settings.theme === 'default');
  el.classList.toggle('white-on-black', S.settings.theme !== 'default');
}
function applyResize() {
  // The stem is a rendered PDF image, so text resize is applied by widening the
  // zoom container rather than changing font-size.
  $('zoom').style.width = S.settings.zoom + '%';
  const f = S.settings.zoom / 100;
  for (const b of document.querySelectorAll('#choices .choice')) b.style.fontSize = (16 * f) + 'px';
}

// ---------- views ----------
function show(name) {
  for (const v of ['home', 'exam', 'overview', 'done', 'review']) $(v).classList.toggle('hidden', v !== name);
}

// ---------- rotation + form picker ----------
let CATALOG = { rotations: [] };
async function loadCatalog() {
  try {
    const r = await fetch('forms.json');
    CATALOG = await r.json();
  } catch {
    CATALOG = { rotations: [{ id: 'familymedicine', name: 'Family Medicine',
      forms: [{ n: 3, dir: 'fm-shelf-3', items: 50, loaded: true, size_mb: 69.7 }] }] };
  }
}

function renderPicker() {
  const sel = $('rotSel');
  sel.innerHTML = CATALOG.rotations.map(r =>
    `<option value="${r.id}">${r.name}</option>`).join('');
  sel.onchange = renderForms;
  renderForms();
}

function renderForms() {
  const rot = CATALOG.rotations.find(r => r.id === $('rotSel').value) || CATALOG.rotations[0];
  const list = $('formList');
  list.innerHTML = '';
  if (!rot.forms.length) {
    list.innerHTML = `<p class="muted">No forms hosted for ${rot.name} yet. Drop questions.pdf and answers.pdf into <code>test/forms/</code> and add an entry to <code>forms.json</code>.</p>`;
    $('formStatus').innerHTML = '';
    return;
  }
  for (const f of rot.forms) {
    const active = S.dir === f.dir;
    const status = S.status === 'finished'
      ? 'Finished' + (S.score ? ` - ${S.score.correct}/${S.score.total} (${S.score.pct}%)` : '')
      : (S.status === 'active' || S.status === 'paused')
        ? `In progress (${S.mode === 'paced' ? 'self-paced' : 'standard-paced'}) - item ${S.current} of ${N}, ${fmtClock(remaining())} left`
        : (active ? 'On this device - not started' : 'Not on this device');
    const btn = document.createElement('button');
    btn.className = 'btn' + (active && S.status !== 'idle' ? ' secondary' : '');
    btn.textContent = active && S.status !== 'idle' ? 'Resume' : `Form ${f.n} - load on this device`;
    btn.onclick = () => {
      if (S.dir === f.dir && qDoc && (S.status === 'active' || S.status === 'paused')) { startExam(true); return; }
      loadForm(f);
    };
    const wrap = document.createElement('div');
    wrap.className = 'row';
    wrap.style.marginBottom = '8px';
    wrap.innerHTML = `<span class="pill">${f.items} items</span> <span class="pill">~${f.size_mb} MB</span> <span class="muted">${status}</span>`;
    wrap.prepend(btn);
    list.appendChild(wrap);
    if (active) {
      const extra = document.createElement('div');
      extra.className = 'row';
      extra.innerHTML = `<button class="btn small secondary" id="hRetake">Retake (clears answers)</button>
        <button class="btn small secondary" id="hReview">Review</button>`;
      list.appendChild(extra);
      const bind = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
      bind('hRetake', () => {
        if (confirm('Clear your answers and retake? The stored PDFs stay.')) {
          S = blankSession(); S.dir = f.dir; save(); homeView();
        }
      });
      bind('hReview', () => doneView());
    }
  }
  $('formStatus').innerHTML = `<p class="fineprint"><a href="#" id="hClear" style="color:var(--vm-muted)">Clear stored form and session from this device</a></p>`;
  $('hClear').onclick = () => {
    if (confirm('Remove the stored PDFs and all exam progress from this device?')) {
      indexedDB.deleteDatabase('vm-test');
      localStorage.removeItem(SKEY);
      location.reload();
    }
  };
}

async function loadForm(f) {
  if (S.dir === f.dir && qDoc) { showOverview(); return; }
  const cfg = FORMS[f.dir];
  if (!cfg) {
    $('fetchProg').classList.remove('hidden');
    $('fetchMsg').textContent = 'No page map for this form yet - form-config.js needs an entry for ' + f.dir;
    return;
  }
  CFG = cfg; N = cfg.items; S.dir = f.dir;
  $('fetchProg').classList.remove('hidden');
  const msg = $('fetchMsg'), bar = $('fetchBar');
  try {
    const files = [['qpdf', `forms/${f.dir}/questions.pdf`], ['apdf', `forms/${f.dir}/answers.pdf`]];
    let got = 0;
    const blobs = [];
    for (const [key, url] of files) {
      const r = await fetch(url);
      if (!r.ok || !r.body) throw new Error('fetch failed: ' + url);
      const reader = r.body.getReader();
      const chunks = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); got += value.length;
        bar.value = Math.min(99, Math.round(100 * got / (f.size_mb * 1e6)));
        msg.textContent = `Downloading... ${(got / 1e6).toFixed(0)} MB of ~${f.size_mb} MB`;
      }
      blobs.push([key, new Blob(chunks, { type: 'application/pdf' })]);
    }
    msg.textContent = 'Saving to this device...';
    for (const [key, blob] of blobs) await idbSet(key, blob);
    await idbSet('key', null); await idbSet('amap', null);
    S = blankSession(); S.dir = f.dir; save();
    await openDocs();
    homeView();
  } catch (e) {
    bar.value = 0;
    msg.textContent = 'Download failed - check your connection and try again.';
  }
}

function homeView() {
  show('home');
  applyTheme();
  if (qDoc && CFG) {
    $('uploadTitle').textContent = 'Replace the stored form';
    renderPicker();
  } else {
    $('uploadTitle').textContent = 'Or load a form from files';
    renderPicker();
  }
}

function showOverview() {
  show('overview');
  applyTheme(); applyResize();
  $('ovName').textContent = CFG.name;
  const rows = (CFG.blocks || [{ name: 'Block 1', items: N }])
    .map((b, i) => `<tr><td>${b.name || 'Block ' + (i + 1)}</td><td>Standard-Paced</td><td>${b.items}</td></tr>`).join('');
  $('ovTable').innerHTML = '<tr><th>Block</th><th>Style</th><th>Number of Items</th></tr>' + rows;
}

// ---------- clock ----------
let ticking = null, hlMode = false;

function remaining() { return Math.max(0, (MODES[S.mode] || MODES.timed) - S.elapsed); }
function fmtClock(sec) {
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
function paintClocks() {
  $('timerText').textContent = fmtClock(remaining());
  $('dayTimerText').textContent = fmtClock(remaining());
}
function tick() {
  if (S.status !== 'active') return;
  S.elapsed += 1;
  S.perItem[S.current] = (S.perItem[S.current] || 0) + 1;
  paintClocks();
  if (S.elapsed % 5 === 0) save();
  if (remaining() <= 0) { clearInterval(ticking); save(); openGrid(true); }
}

// ---------- Question Status Panel ----------
const FLAG_SVG = '<svg viewBox="0 0 16 16"><path d="M0.5 0.75a.5.5 0 0 1 .5-.58 1 1 0 0 1 .989.752.5.5 0 0 1-.491.548L1.25 8.511a1 1 0 0 0 .499.662 9 9 0 0 0 2.187.516.5.5 0 0 1 .442.491c.012.187.143.312.296.384A12.7 12.7 0 0 0 8 10.511c.013.02.028.039.045.057.048.05.107.112.19.169.205.135.48.248.86.302.512.072 1.075.143 1.672.143a.5.5 0 0 1 .01 1.002A10 10 0 0 1 1 11.511.5.5 0 0 1 .5 11.012 1 1 0 0 0 1.25 8.511z"></path></svg>';
const PENCIL_SVG = '<svg viewBox="0 0 16 16"><path d="M12.854.146a.5.5 0 0 0-.707 0L10.5 1.793 14.207 5.5l1.647-1.646a.5.5 0 0 0 0-.708z"></path></svg>';

function paintNav() {
  const list = $('navList');
  list.innerHTML = '';
  const ov = document.createElement('li');
  ov.className = 'tutorial' + (S.status === 'idle' ? ' selected' : '');
  ov.tabIndex = 0;
  ov.innerHTML = '<div title="Overview"><nobr>Overview</nobr></div>';
  ov.onclick = showOverview;
  list.appendChild(ov);

  for (let i = 1; i <= N; i++) {
    const li = document.createElement('li');
    li.className = 'itemset sequential' + (S.answers[i] ? '' : ' unanswered')
      + (i === S.current && S.status !== 'idle' ? ' selected' : '');
    li.tabIndex = 0;
    li.id = 'Question_' + i;
    let html = '<div title="Question ' + i + '"><span class="navseq">' + i + '</span>';
    if (S.marked.includes(i)) html += '<span class="navmark">' + FLAG_SVG + '</span>';
    if (S.notes[i]) html += '<span class="navnotes">' + PENCIL_SVG + '</span>';
    html += '</div>';
    li.innerHTML = html;
    li.onclick = () => showItem(i);
    list.appendChild(li);
  }
}

// ---------- exam ----------
function blockOf(n) {
  const blocks = CFG.blocks || [{ items: N }];
  let start = 1;
  for (let i = 0; i < blocks.length; i++) {
    if (n >= start && n < start + blocks[i].items) return i + 1;
    start += blocks[i].items;
  }
  return 1;
}
function blockCount() { return (CFG.blocks || [{ items: N }]).length; }

async function startExam(resume, mode) {
  if (!resume || S.status === 'idle') { S.status = 'active'; S.current = 1; if (mode) S.mode = mode; }
  if (S.status === 'paused') S.status = 'active';
  save();
  show('exam');
  applyTheme(); applyResize();
  $('formName').textContent = CFG.name;
  await showItem(S.current);
  clearInterval(ticking);
  ticking = setInterval(tick, 1000);
}

async function showItem(n) {
  S.current = n; markDirty();
  $('ItemQuestionNumber').textContent = 'Item: ' + n + ' of ' + N;
  document.querySelector('.BlockNumber').textContent = 'Block: ' + blockOf(n) + ' of ' + blockCount();
  $('PosInd').textContent = n + ' / ' + N;
  paintClocks(); paintNav();
  $('Mark').classList.toggle('on', S.marked.includes(n));
  $('Previous').disabled = n <= 1;
  const pages = CFG.qpages[String(n)];
  await renderPages(qDoc, pages, $('pages'));
  drawHl();
  renderChoices();
  applyResize();
  $('qview').dataset.item = n;
  window.scrollTo(0, 0);
}

// ---------- options: select, strikeout, keyboard ----------
let lastFocusedOption = null;

function renderChoices() {
  const n = S.current;
  const letters = (CFG.options[String(n)] || 'ABCDE').split('');
  const box = $('choices');
  box.innerHTML = '';
  for (const L of letters) {
    const b = document.createElement('button');
    b.className = 'choice'
      + (S.answers[n] === L ? ' sel' : '')
      + ((S.struck[n] || []).includes(L) ? ' struck' : '');
    b.textContent = L;
    b.title = 'Right-click to strike out / un-strike';
    b.onfocus = () => { lastFocusedOption = L; };
    // NBME rule: an answer can be changed until the block ends, but an answered
    // item can never be returned to its unanswered state.
    b.onclick = () => { S.answers[n] = L; lastFocusedOption = L; markDirty(); renderChoices(); paintNav(); };
    b.oncontextmenu = (e) => {
      e.preventDefault();
      const arr = S.struck[n] || [];
      const i = arr.indexOf(L);
      if (i >= 0) arr.splice(i, 1); else arr.push(L);
      S.struck[n] = arr; lastFocusedOption = L;
      markDirty(); renderChoices();
    };
    box.appendChild(b);
  }
}

function strikeFocused() {
  if (!lastFocusedOption) return;
  const n = S.current;
  const arr = S.struck[n] || [];
  const i = arr.indexOf(lastFocusedOption);
  if (i >= 0) arr.splice(i, 1); else arr.push(lastFocusedOption);
  S.struck[n] = arr;
  markDirty(); renderChoices();
}

// ---------- highlighting on the question image ----------
function drawHl() {
  const layer = $('hlayer');
  layer.innerHTML = '';
  for (const r of (S.hl[S.current] || [])) {
    const d = document.createElement('div');
    d.className = 'hlrect';
    d.style.left = (r.x * 100) + '%'; d.style.top = (r.y * 100) + '%';
    d.style.width = (r.w * 100) + '%'; d.style.height = (r.h * 100) + '%';
    // NBME: single click on a highlight removes it.
    d.onpointerdown = (e) => {
      if (!hlMode) return;
      e.stopPropagation();
      const arr = S.hl[S.current] || [];
      arr.splice(arr.indexOf(r), 1);
      markDirty(); drawHl();
    };
    layer.appendChild(d);
  }
}
let drag = null;
$('hlayer').addEventListener('pointerdown', e => {
  if (!hlMode) return;
  const b = $('zoom').getBoundingClientRect();
  drag = { x0: (e.clientX - b.left) / b.width, y0: (e.clientY - b.top) / b.height, el: null };
  $('hlayer').setPointerCapture(e.pointerId);
});
$('hlayer').addEventListener('pointermove', e => {
  if (!drag) return;
  const b = $('zoom').getBoundingClientRect();
  const x1 = (e.clientX - b.left) / b.width, y1 = (e.clientY - b.top) / b.height;
  if (!drag.el) { drag.el = document.createElement('div'); drag.el.className = 'hlrect'; $('hlayer').appendChild(drag.el); }
  drag.el.style.left = (Math.min(drag.x0, x1) * 100) + '%';
  drag.el.style.top = (Math.min(drag.y0, y1) * 100) + '%';
  drag.el.style.width = (Math.abs(x1 - drag.x0) * 100) + '%';
  drag.el.style.height = (Math.abs(y1 - drag.y0) * 100) + '%';
  drag.cur = { x: Math.min(drag.x0, x1), y: Math.min(drag.y0, y1), w: Math.abs(x1 - drag.x0), h: Math.abs(y1 - drag.y0) };
});
$('hlayer').addEventListener('pointerup', () => {
  if (!drag) return;
  if (drag.cur && drag.cur.w > 0.01 && drag.cur.h > 0.005) {
    (S.hl[S.current] = S.hl[S.current] || []).push(drag.cur);
    markDirty();
  }
  drag = null; drawHl();
});

// ---------- right drawer: lab values / notes / calculator ----------
const LAB_TABS = [
  ['Serum', ['Serum']],
  ['Cerebrospinal', ['Cerebrospinal']],
  ['Blood', ['Hematologic', 'Gases']],
  ['Urine and BMI', ['Urine', 'Body Mass']]
];
let labTab = 'Serum';

function openDrawer(kind) {
  const d = $('drawer');
  ['LabValues', 'Note', 'Calculator'].forEach(b => $(b).classList.toggle('on', b === kind));
  $('shell').classList.add('drawer-open');
  d.classList.remove('hidden');
  if (kind === 'LabValues') renderLabs();
  if (kind === 'Note') renderNotes();
  if (kind === 'Calculator') renderCalc();
}
function closeDrawer() {
  $('drawer').classList.add('hidden');
  $('shell').classList.remove('drawer-open');
  ['LabValues', 'Note', 'Calculator'].forEach(b => $(b).classList.remove('on'));
}
const X_SVG = '<svg class="bi bi-x-square-fill" viewBox="0 0 16 16"><path d="M2 0a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V2a2 2 0 0 0-2-2zm3.354 4.646L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 1 1 .708-.708"></path></svg>';
function drawerHead(title) {
  return `<div class="top"><h3>${title}</h3><button class="closeButton" id="drawerX" title="Close" aria-label="Close">${X_SVG}</button></div>`;
}

function renderLabs() {
  const d = $('drawer');
  d.innerHTML = drawerHead('Lab Values')
    + '<input type="search" id="labSearch" placeholder="Search lab values">'
    + '<label class="si"><input type="checkbox" id="labSI"> SI Reference Intervals</label>'
    + '<div class="tabs">' + LAB_TABS.map(([t]) =>
        `<button data-tab="${t}" class="${t === labTab ? 'on' : ''}">${t}</button>`).join('') + '</div>'
    + '<div style="overflow:auto"><table id="labTable"></table></div>';
  d.querySelector('#drawerX').onclick = closeDrawer;
  $('labSearch').oninput = () => paintLabTable();
  $('labSI').onchange = () => paintLabTable();
  d.querySelectorAll('.tabs button').forEach(b =>
    b.onclick = () => { labTab = b.dataset.tab; renderLabs(); paintLabTable(); });
  paintLabTable();
  $('labSearch').focus();
}

function paintLabTable() {
  const f = ($('labSearch').value || '').toLowerCase();
  const showSI = $('labSI').checked;
  const prefixes = (LAB_TABS.find(t => t[0] === labTab) || ['', []])[1];
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  let html = `<tr><th>${labTab}</th><th>Reference Range</th>${showSI ? '<th>SI</th>' : ''}</tr>`;
  let lastS = null;
  for (const r of window.LAB_ROWS) {
    if (prefixes.length && !prefixes.some(p => r.s.startsWith(p))) continue;
    if (f && !(r.n.toLowerCase().includes(f) || r.s.toLowerCase().includes(f))) continue;
    if (r.s !== lastS) {
      lastS = r.s;
      html += `<tr class="sect"><td colspan="${showSI ? 3 : 2}">${esc(r.s)}</td></tr>`;
    }
    html += `<tr><td>${esc(r.n)}</td><td>${esc(r.r)}</td>${showSI ? `<td>${esc(r.si)}</td>` : ''}</tr>`;
  }
  $('labTable').innerHTML = html;
}

function renderNotes() {
  const d = $('drawer');
  d.innerHTML = drawerHead('Notes - Item ' + S.current)
    + '<div class="notesBox"><textarea id="noteText" placeholder="Note for item ' + S.current + '"></textarea></div>'
    + '<div class="row" style="margin-top:8px"><button class="btn small" id="noteSave">Save note</button></div>';
  d.querySelector('#drawerX').onclick = closeDrawer;
  $('noteText').value = S.notes[S.current] || '';
  $('noteSave').onclick = () => {
    const v = $('noteText').value.trim();
    if (v) S.notes[S.current] = v; else delete S.notes[S.current];
    markDirty(); paintNav();
    $('noteSave').textContent = 'Saved';
  };
  $('noteText').focus();
}

let calcDisplay = '0';
function renderCalc() {
  const d = $('drawer');
  d.innerHTML = drawerHead('Calculator') + '<div id="calc">'
    + `<div class="disp" id="calcDisp">${calcDisplay}</div><div class="keys">`
    + ['7','8','9','/','4','5','6','*','1','2','3','-','0','.','+','C'].map(k =>
        `<button class="${/[\/\*\-\+C]/.test(k) ? 'op' : ''}" data-k="${k}">${k}</button>`).join('')
    + '</div><button class="btn small" id="calcEq" style="margin-top:6px">=</button></div>';
  d.querySelector('#drawerX').onclick = closeDrawer;
  d.querySelectorAll('#calc .keys button').forEach(b => b.onclick = () => calcKey(b.dataset.k));
  $('calcEq').onclick = () => calcKey('=');
}
function calcKey(k) {
  if (k === 'C') calcDisplay = '0';
  else if (k === '=') {
    try { calcDisplay = String(Function('"use strict";return(' + calcDisplay + ')')()); }
    catch { calcDisplay = 'Error'; }
  } else calcDisplay = (calcDisplay === '0' ? k : calcDisplay + k);
  $('calcDisp').textContent = calcDisplay;
}

// ---------- Settings menu (NBME tools menu) ----------
function paintTools() {
  const st = S.settings;
  $('tools-zoom-menu1').querySelectorAll('li').forEach(li => {
    const v = Number(li.dataset.action.replace('zoom', ''));
    li.classList.toggle('active', v === st.zoom);
  });
  $('tools-colorscheme-menu1').querySelectorAll('li').forEach(li =>
    li.classList.toggle('active', (li.dataset.action === 'colorscheme-default') === (st.theme === 'default')));
}
$('Tools').onclick = () => {
  const m = $('tools-menu1');
  m.classList.toggle('hidden');
  $('Tools').setAttribute('aria-expanded', m.classList.contains('hidden') ? 'false' : 'true');
  if (!m.classList.contains('hidden')) paintTools();
};
$('tools-zoom-menu1').querySelectorAll('li').forEach(li =>
  li.onclick = () => { S.settings.zoom = Number(li.dataset.action.replace('zoom', '')); markDirty(); applyResize(); paintTools(); });
$('tools-colorscheme-menu1').querySelectorAll('li').forEach(li =>
  li.onclick = () => { S.settings.theme = li.dataset.action === 'colorscheme-white-on-black' ? 'dark' : 'default'; markDirty(); applyTheme(); paintTools(); });
$('tools-strikeout').onclick = () => {
  S.settings.showStrikeout = !S.settings.showStrikeout;
  markDirty();
  $('tools-strikeout').classList.toggle('active', S.settings.showStrikeout);
  syncStrikeout();
};
$('tools-help').onclick = () => {
  $('tools-menu1').classList.add('hidden');
  alert('Keyboard controls\n'
    + 'A, B, C ... selects the answer option with that letter\n'
    + 'Arrow keys move through the option list\n'
    + 'Tab / Shift+Tab moves between controls\n'
    + 'Enter or Space activates the focused control\n'
    + 'Control (Command) +/- enlarges or reduces\n'
    + 'Esc closes an open panel or menu\n'
    + 'Right-click an option to strike it out; right-click again to remove it.');
};

function syncStrikeout() {
  const existing = $('StrikeoutBtn');
  if (S.settings.showStrikeout) {
    if (!existing) {
      const b = document.createElement('button');
      b.id = 'StrikeoutBtn'; b.className = 'cpButton'; b.title = 'Strike out the focused option';
      b.innerHTML = '<div class="cpButtonIcon"><svg viewBox="0 0 16 16" style="height:26px;width:26px;fill:currentColor"><path d="M2 8h12M2 8v.5h12V8" stroke="currentColor" stroke-width="1.5"></path><path d="M1.5 3.5h13v10h-13z" fill="none" stroke="currentColor"></path></svg></div><div class="cpButtonText">Strikeout</div>';
      b.onclick = strikeFocused;
      $('Tools').parentNode.insertBefore(b, $('Tools'));
    }
  } else if (existing) existing.remove();
}

// ---------- grid / submit ----------
function openGrid(timeUp) {
  $('gridOverlay').classList.remove('hidden');
  const cells = $('gridCells');
  cells.innerHTML = '';
  const unans = [];
  for (let i = 1; i <= N; i++) {
    const c = document.createElement('button');
    c.className = 'cell' + (S.answers[i] ? ' ans' : '') + (S.marked.includes(i) ? ' mark' : '');
    c.textContent = i;
    c.onclick = () => { $('gridOverlay').classList.add('hidden'); showItem(i); };
    if (!S.answers[i]) unans.push(i);
    cells.appendChild(c);
  }
  $('gridWarn').innerHTML = timeUp
    ? '<div class="note-box">Time is up. Submit to see your score, or review what you have.</div>'
    : (unans.length ? `<div class="note-box">${unans.length} unanswered item${unans.length > 1 ? 's' : ''}: ${unans.join(', ')}</div>` : '');
}
$('EndBlockComplete').onclick = () => openGrid(false);
$('EndBlockIncomplete').onclick = () => openGrid(false);
$('gridClose').onclick = () => $('gridOverlay').classList.add('hidden');
$('endExamBtn').onclick = () => {
  $('gridOverlay').classList.add('hidden');
  const unans = [];
  for (let i = 1; i <= N; i++) if (!S.answers[i]) unans.push(i);
  $('confirmText').textContent = unans.length
    ? `You still have ${unans.length} unanswered item${unans.length > 1 ? 's' : ''}. After you end the block you cannot change answers, and the key and explanations unlock.`
    : 'After you end the block you cannot change answers, and the key and explanations unlock.';
  $('confirmOverlay').classList.remove('hidden');
};
$('confirmNo').onclick = () => $('confirmOverlay').classList.add('hidden');
$('confirmYes').onclick = async () => {
  $('confirmOverlay').classList.add('hidden');
  clearInterval(ticking);
  S.status = 'finished';
  S.submittedAt = new Date().toISOString();
  save();
  await scoreNow();
  doneView();
};

// ---------- scoring ----------
async function ensureKey() {
  if (keyCache) return keyCache;
  if (!aDoc) return null;
  const map = {}, key = {};
  let cur = null;
  for (let p = 1; p <= aDoc.numPages; p++) {
    const page = await aDoc.getPage(p);
    const tc = await page.getTextContent();
    const text = tc.items.map(i => i.str).join(' ');
    // Do not hardcode the item count: match any "Item N of M" heading.
    const m = text.match(/Item\s+(\d+)\s+of\s+\d+/);
    if (m) cur = parseInt(m[1], 10);
    if (cur) (map[cur] = map[cur] || []).push(p);
    const k = text.match(/Correct Answer:\s*([A-H])/);
    if (k && cur && !key[cur]) key[cur] = k[1];
  }
  keyCache = key; aPagesCache = map;
  await idbSet('key', key); await idbSet('amap', map);
  return key;
}

async function scoreNow() {
  const key = await ensureKey();
  if (!key) { S.score = null; save(); return; }
  let correct = 0;
  for (let i = 1; i <= N; i++) if (S.answers[i] && S.answers[i] === key[String(i)]) correct++;
  S.score = { correct, total: N, pct: Math.round(1000 * correct / N) / 10 };
  save();
}

function doneView() {
  show('done');
  applyTheme();
  const sb = $('scoreBox');
  if (S.score) {
    sb.innerHTML = `<div class="score-big">${S.score.correct} / ${S.score.total}</div>
      <p class="muted">${S.score.pct}% correct (raw)</p>`;
  } else {
    sb.innerHTML = '<p class="muted">No answers PDF loaded, so no score.</p>';
  }
  $('reviewBtn').disabled = !S.score;
}

// ---------- review ----------
let revN = 1;
async function showReview(n) {
  revN = n;
  show('review');
  applyTheme();
  $('revInd').textContent = 'Review ' + n + ' of ' + N;
  const key = await ensureKey();
  const mine = S.answers[n], right = key && key[String(n)];
  const t = S.perItem[n] || 0;
  const timeTxt = '  (' + Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0') + ' spent)';
  const banner = $('revBanner');
  if (!key) { banner.className = 'rev-banner skip'; banner.textContent = 'No answer key loaded.'; }
  else if (!mine) { banner.className = 'rev-banner skip'; banner.textContent = 'Not answered. Correct answer: ' + right + '.' + timeTxt; }
  else if (mine === right) { banner.className = 'rev-banner ok'; banner.textContent = 'Correct - you chose ' + mine + '.' + timeTxt; }
  else { banner.className = 'rev-banner no'; banner.textContent = 'You chose ' + mine + '; correct answer: ' + right + '.' + timeTxt; }
  await renderPages(qDoc, CFG.qpages[String(n)], $('revQ'));
  const letters = (CFG.options[String(n)] || 'ABCDE').split('');
  const rc = $('revChoices');
  rc.innerHTML = '';
  for (const L of letters) {
    const b = document.createElement('button');
    b.className = 'choice'; b.textContent = L; b.disabled = true;
    if (key && L === right) { b.style.borderColor = '#1e7d32'; b.style.background = '#d7dcED'; }
    if (L === mine && mine !== right) { b.style.borderColor = '#c62828'; b.style.background = '#fdecea'; }
    rc.appendChild(b);
  }
  if (aDoc && aPagesCache && aPagesCache[n]) await renderPages(aDoc, aPagesCache[n], $('revExp'));
  else $('revExp').innerHTML = '<p class="muted" style="padding:0 10px">No explanation pages.</p>';
  $('revPrev').disabled = n <= 1;
  $('revNext').disabled = n >= N;
  window.scrollTo(0, 0);
}
$('reviewBtn').onclick = () => showReview(1);
$('revPrev').onclick = () => showReview(revN - 1);
$('revNext').onclick = () => showReview(revN + 1);
$('revDoneBtn').onclick = () => doneView();
$('homeBtn2').onclick = () => homeView();

// ---------- chrome events ----------
$('Mark').onclick = () => {
  const i = S.marked.indexOf(S.current);
  if (i >= 0) S.marked.splice(i, 1); else S.marked.push(S.current);
  markDirty(); paintNav();
  $('Mark').classList.toggle('on', i < 0);
};
$('Previous').onclick = () => { if (S.current > 1) showItem(S.current - 1); };
$('Next').onclick = () => { if (S.current >= N) openGrid(false); else showItem(S.current + 1); };
$('TestInfoDiv').onclick = showOverview;
$('Clock').onclick = showOverview;
$('Pause').onclick = () => {
  S.status = 'paused'; save();
  clearInterval(ticking);
  $('pauseCover').classList.remove('hidden');
};
$('resumeBtn').onclick = () => {
  S.status = 'active'; save();
  $('pauseCover').classList.add('hidden');
  clearInterval(ticking);
  ticking = setInterval(tick, 1000);
};
$('LabValues').onclick = () => openDrawer('LabValues');
$('Note').onclick = () => openDrawer('Note');
$('Calculator').onclick = () => openDrawer('Calculator');
$('ovStartTimed').onclick = () => startExam(false, 'timed');
$('ovStartPaced').onclick = () => startExam(false, 'paced');
$('ovHome').onclick = () => homeView();

// ---------- keyboard ----------
document.addEventListener('keydown', e => {
  if (S.status !== 'active') return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  if (e.key === 'Escape') { closeDrawer(); $('tools-menu1').classList.add('hidden'); return; }
  if (/^[A-Ha-h]$/.test(e.key)) {
    const L = e.key.toUpperCase();
    const letters = (CFG.options[String(S.current)] || 'ABCDE').split('');
    if (letters.includes(L)) {
      S.answers[S.current] = L;
      lastFocusedOption = L;
      markDirty(); renderChoices(); paintNav();
      e.preventDefault();
    }
  }
});

// ---------- manual file import ----------
$('loadBtn').onclick = async () => {
  const qf = $('qFile').files[0], af = $('aFile').files[0];
  if (!qf) { $('loadMsg').textContent = 'Pick the questions PDF first.'; return; }
  $('loadMsg').textContent = 'Saving...';
  await idbSet('qpdf', qf);
  if (af) await idbSet('apdf', af);
  await idbSet('key', null); await idbSet('amap', null);
  S = blankSession(); save();
  await openDocs();
  $('loadMsg').textContent = 'Saved on this device.';
  homeView();
};

window.addEventListener('beforeunload', () => { try { save(); } catch {} });

// ---------- boot ----------
(async () => {
  // form-config.js may define FORMS (keyed by dir) or a single FORM_CONFIG.
  if (window.FORMS) Object.assign(FORMS, window.FORMS);
  if (window.FORM_CONFIG && !FORMS['fm-shelf-3']) FORMS['fm-shelf-3'] = window.FORM_CONFIG;
  await loadCatalog();
  await openDocs();
  const dir = S.dir || 'fm-shelf-3';
  if (FORMS[dir]) { CFG = FORMS[dir]; N = CFG.items; S.dir = dir; }
  applyTheme();
  syncStrikeout();
  homeView();
})();