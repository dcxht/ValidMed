import * as pdfjsLib from './vendor/pdf.min.mjs';
pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.mjs';

const $ = id => document.getElementById(id);
const FORMS = {};              // dir -> { name, items, options, qpages }
let CFG = null;                // active form config
let N = 0;

// Pacing grounded in NBME self-assessment rules: standard-paced 90 seconds
// per item (1h15m per 50-item block); self-paced is 4x standard.
// https://www.nbme.org/common-questions/examinees-self-assessments/
const PACE_SEC_PER_ITEM = 90;
function modeSeconds(mode, items) { return PACE_SEC_PER_ITEM * items * (mode === 'paced' ? 4 : 1); }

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
    answers: {}, marked: [], notes: {}, struck: {}, hl: {}, thl: {},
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
// Sessions are per form: SKEY always holds the ACTIVE form's session (boot
// continuity, and where an in-progress attempt lives), and switching forms
// stashes the current one under SKEY:dir so a paused or finished attempt on
// another form survives. v3 sessions saved before this split load exactly as
// before - the active form's slot is created on the first switch.
function sessionKey(dir) { return SKEY + ':' + dir; }
function readSessionSlot(dir) {
  try {
    const raw = localStorage.getItem(sessionKey(dir));
    if (!raw) return null;
    const s = Object.assign(blankSession(), JSON.parse(raw));
    s.settings = Object.assign(blankSession().settings, (JSON.parse(raw)).settings || {});
    return s.status && s.status !== 'idle' ? s : null;
  } catch { return null; }
}
function switchSessionTo(dir) {
  if (S.dir && S.dir !== dir && S.status !== 'idle') {
    localStorage.setItem(sessionKey(S.dir), JSON.stringify(S));
  }
  S = readSessionSlot(dir) || (() => { const b = blankSession(); b.dir = dir; return b; })();
  S.dir = dir;
  save();
}

// ---------- pdf docs ----------
let qDoc = null, aDoc = null, keyCache = null, aPagesCache = null;

// ---------- structured (JSON-rendered) forms ----------
// A catalog form with "structured": "data/<key>" renders questions from
// extracted JSON instead of hosted PDF pages. The answers JSON carries the
// key and explanations and is fetched ONLY after the whole test is submitted.
let QJ = null, AJ = null, AJdir = null;
function structuredCfg(entry, qj) {
  const options = {};
  for (const it of qj.items) options[String(it.number)] = it.choices.map(c => c.letter).join('');
  return { name: entry.name || qj.title, items: qj.items.length, options,
           structured: entry.structured, answers_revision: entry.answers_revision, unscored_note: entry.unscored_note || null,
           independent_answer_count: entry.independent_answer_count || 0,
           blocks: [{ name: 'Block 1', items: qj.items.length }] };
}
async function loadStructured(entry) {
  if (QJ && CFG && CFG.structured === entry.structured) return;
  // Version the question cache independently from saved attempts and answer keys.
  const revision = entry.questions_revision;
  const suffix = revision ? ':' + revision : '';
  const query = revision ? '?v=' + encodeURIComponent(revision) : '';
  const cacheKey = 'sqjson:' + entry.dir + suffix;
  let qj = await idbGet(cacheKey).catch(() => null);
  if (!qj || !qj.items) {
    const r = await fetch(entry.structured + '/questions.json' + query);
    if (!r.ok) throw new Error('fetch failed: questions.json');
    qj = await r.json();
    void idbSet(cacheKey, qj).catch(() => {});
  }
  QJ = qj;
  CFG = structuredCfg(entry, qj);
  N = CFG.items;
  S.dir = entry.dir;
}

// Renders one item as structured content: stem, optional figure, and inline
// option rows. Selection shows ONLY as the filled radio - no row tinting in
// any state, before or after submission (review adds marks, never washes).
function renderStructured(n, container, opts) {
  const it = QJ.items[n - 1];
  container.innerHTML = '';
  container.dataset.item = n;
  const wrap = document.createElement('div');
  wrap.className = 'qitem';
  const figs = (it.figures && it.figures.length) ? it.figures : (it.figure ? [it.figure] : []);
  const figAbove = figs.length > 0 && figs.every(f => /above/i.test(f.caption || ''));
  const figRight = figs.length > 0 && figs.every(f => /right of/i.test(f.caption || ''));
  const addFig = () => {
    // Right-floated figures stack right-to-left; reverse DOM order so the
    // source's left-to-right figure order is preserved on screen.
    const ordered = figRight ? [...figs].reverse() : figs;
    for (const fig of ordered) {
      const img = document.createElement('img');
      img.className = 'qfig' + (figRight ? ' qfig-right' : '') + (figRight && figs.length > 1 ? ' qfig-multi' : '');
      img.src = CFG.structured + '/' + fig.file;
      img.alt = fig.caption || ('Figure for item ' + n);
      img.title = 'Click to view full size';
      img.addEventListener('click', () => {
        const zoomed = img.classList.toggle('qfig-zoom');
        img.title = zoomed ? 'Click to return to fit size' : 'Click to view full size';
      });
      wrap.appendChild(img);
    }
  };
  if (it.linked_set && it.linked_set.header) {
    const h = document.createElement('div');
    h.className = 'qset';
    for (const line of it.linked_set.header) {
      const p = document.createElement('p');
      p.textContent = line;
      h.appendChild(p);
    }
    wrap.appendChild(h);
  }
  if (figAbove) addFig();
  const stem = document.createElement('div');
  stem.className = 'qstem';
  if (it.blocks) {
    // Structured stem blocks (paragraphs and typed tables, e.g. lab panels).
    for (const b of it.blocks) {
      if (b.type === 'table') {
        const t = document.createElement('table');
        for (const row of b.rows) {
          const tr = document.createElement('tr');
          const last = row[row.length - 1];
          const sub = typeof last === 'number' ? last : 0;
          for (const cell of row) {
            if (typeof cell !== 'string') continue;
            const td = document.createElement('td');
            if (sub && tr.childNodes.length === 0) td.className = sub >= 2 ? 'sub2' : 'sub';
            td.textContent = cell;
            tr.appendChild(td);
          }
          t.appendChild(tr);
        }
        stem.appendChild(t);
      } else {
        const p = document.createElement('p');
        p.textContent = b.text;
        stem.appendChild(p);
      }
    }
  } else {
    for (const para of String(it.stem).split(/\n+/)) {
      const p = document.createElement('p');
      p.textContent = para;
      stem.appendChild(p);
    }
  }
  if (figRight) addFig();
  wrap.appendChild(stem);
  if (figs.length && !figAbove && !figRight) addFig();
  if (it.choice_columns && !it.choices.every(c => (c.text.includes('|') && c.text.split('|').length === it.choice_columns.length) || it.choice_columns.every(col => c.text.includes(col + ':')))) {
    const c = document.createElement('div');
    c.className = 'qcols';
    c.textContent = it.choice_columns.join('  |  ');
    wrap.appendChild(c);
  }
  // Captured client option markup (question-frame-live.html): its-item-table >
  // ITSMCOptionMarkerCell(native radio) + label-box > ITSMCOptionACCLabel(letter/sep/text cells).
  // pool_styles.css / itd-inline-styles-all.css drive the look; radios stay native (dot-in-ring).
  const ol = document.createElement('div');
  ol.className = 'optionOutline';
  let seq = 0;
  for (const c of it.choices) {
    seq++;
    const L = c.letter;
    const k = seq;
    const tbl = document.createElement('div');
    tbl.id = 'mctbl' + n + k;
    tbl.className = 'its-item-table ITSMCOptionTable'
      + (S.answers[n] === L ? ' ITSMCOptionTableOn' : '')
      + ((S.struck[n] || []).includes(L) ? ' struck' : '');
    tbl.setAttribute('itemSeq', n);
    tbl.setAttribute('keySeq', k);
    tbl.dataset.letter = L;
    tbl.title = 'Choice ' + L + ' - right-click to strike out';
    const tr = document.createElement('div');
    tr.id = 'mctr' + n + k;
    tr.className = 'its-item-tr';
    const markerCell = document.createElement('span');
    markerCell.className = 'its-item-td ITSMCOptionMarkerCell';
    const radio = document.createElement('input');
    radio.id = 'chk' + n + k;
    radio.className = 'ITSMCOptionMarker';
    radio.type = 'radio';
    radio.name = 'I' + n;
    radio.value = k;
    radio.setAttribute('seq', k);
    radio.setAttribute('itemSeq', n);
    radio.checked = S.answers[n] === L;
    if (!(opts && opts.interactive)) radio.disabled = true;
    markerCell.appendChild(radio);
    const labelBox = document.createElement('div');
    labelBox.className = 'label-box';
    const label = document.createElement('label');
    label.htmlFor = radio.id;
    label.className = 'ITSMCOptionACCLabel';
    label.id = 'itdacc' + n + k;
    const cell = (cellCls, innerCls, text) => {
      const s = document.createElement('span');
      s.className = 'its-item-td ' + cellCls;
      const i2 = document.createElement('span');
      i2.className = innerCls;
      i2.textContent = text;
      s.appendChild(i2);
      return s;
    };
    label.appendChild(cell('ITSMCOptionLabelTextCell', 'ITSMCOptionLabelText', L));
    label.appendChild(cell('ITSMCOptionLabelSeparatorCell', 'ITSMCOptionLabelSeparator', '.'));
    const textCell = cell('ITSMCOptionTextCell', 'ITSMCOptionText', c.text);
    const fields = it.choice_columns && c.text.includes('|') ? c.text.split('|').map(x => x.trim()) : [];
    if (fields.length && fields.length === it.choice_columns.length) {
      const values = textCell.firstElementChild;
      values.textContent = fields.map((value, i) => it.choice_columns[i] + ': ' + value).join('; ');
    }
    label.appendChild(textCell);
    labelBox.appendChild(label);
    tr.appendChild(markerCell);
    tr.appendChild(labelBox);
    tbl.appendChild(tr);
    if (opts && opts.interactive) {
      tbl.onclick = (e) => {
        if (e.target.closest('.hltext') || selectedRangeIn(container)) { e.preventDefault(); return; }
        if (e.target !== radio) radio.checked = true;
        selectAnswer(L);
      };
      radio.onchange = () => selectAnswer(L);
      tbl.oncontextmenu = (e) => { e.preventDefault(); toggleStrike(L); };
      radio.onfocus = () => { lastFocusedOption = L; };
    }
    ol.appendChild(tbl);
  }
  wrap.appendChild(ol);
  container.appendChild(wrap);
  paintTextHl(container, n);
}
function paintStructured() {
  const n = S.current;
  for (const t of document.querySelectorAll('#pages .ITSMCOptionTable')) {
    const L = t.dataset.letter;
    const on = S.answers[n] === L;
    t.classList.toggle('ITSMCOptionTableOn', on);
    t.classList.toggle('struck', (S.struck[n] || []).includes(L));
    const r = t.querySelector('.ITSMCOptionMarker');
    if (r) r.checked = on;
  }
}
async function openDocs() {
  const qb = await idbGet('qpdf');
  if (qb) qDoc = await pdfjsLib.getDocument({ data: await qb.arrayBuffer() }).promise;
  const ab = await idbGet('apdf');
  if (ab) aDoc = await pdfjsLib.getDocument({ data: await ab.arrayBuffer() }).promise;
  else aDoc = null;
  keyCache = (CFG && CFG.structured) ? null : (await idbGet('key') || null);
  aPagesCache = await idbGet('amap') || null;
}

async function renderPages(doc, pageNums, container, opts) {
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
    const wrap = document.createElement('div');
    wrap.className = 'pwrap';
    const c = document.createElement('canvas');
    c.width = off.width; c.height = sh;
    c.style.width = '100%';
    c.getContext('2d').drawImage(off, 0, sy, off.width, sh, 0, 0, off.width, sh);
    wrap.appendChild(c);
    if (opts && opts.interactive) await addHotspots(page, vp, off.width, sy, sh, wrap);
    container.appendChild(wrap);
  }
}

// ---------- clickable answer choices on the question image ----------
// The question pages carry a real text layer (verified on fm-shelf-3), so the
// choice rows ("A) ...") can be located exactly and overlaid with transparent
// buttons. This makes the choices in the image itself clickable/tappable, like
// the real examinee app, instead of only the separate letter buttons below.
async function addHotspots(page, vp, pageW, sy, sh, wrap) {
  const letters = (CFG.options[String(S.current)] || 'ABCDE').split('');
  let tc;
  try { tc = await page.getTextContent(); } catch { return; }
  const cands = [];
  for (const it of tc.items) {
    // Choice rows render as "<radio glyph> A) text" or "A) text".
    const m = it.str.match(/^\s*(?:[0OoQq\u25cb\u25cf]?\s*)?([A-M])\s*[).]/);
    if (!m) continue;
    const tx = pdfjsLib.Util.transform(vp.transform, it.transform);
    cands.push({ L: m[1], x: tx[4], y: tx[5], h: Math.hypot(tx[2], tx[3]), used: false });
  }
  cands.sort((a, b) => a.y - b.y || a.x - b.x);
  // Radio glyphs (the empty circles left of each letter) so a selected choice
  // can show the NBME filled-radio dot exactly on the circle in the image.
  const glyphs = [];
  for (const it of tc.items) {
    const s = it.str.trim();
    if (s.length !== 1 || /[A-Ma-m0-9]/.test(s) && s !== '0' && s !== 'O' && s !== 'o') continue;
    const tx = pdfjsLib.Util.transform(vp.transform, it.transform);
    glyphs.push({ x: tx[4], y: tx[5], h: Math.hypot(tx[2], tx[3]), w: (it.width || 0) * vp.scale });
  }
  let lastY = -Infinity;
  for (const L of letters) {
    // Walk the expected letters in order, top to bottom, so a stray "A)" in a
    // stem or figure cannot steal a hotspot from the real choice list.
    const c = cands.find(c => !c.used && c.L === L && c.y > lastY + 2);
    if (!c) continue;
    c.used = true; lastY = c.y;
    // Box is symmetric around the text midline (baseline - 0.38em), which is
    // where the printed radio circle is centered; the selected dot and the
    // strikeout line (both at top:50%) then land exactly on the circle /
    // text midline instead of above it.
    const midY = c.y - 0.38 * c.h;
    const nxt = cands.find(x => !x.used && x.y > c.y + 2);
    const nxtMid = nxt ? nxt.y - 0.38 * nxt.h : Infinity;
    const rowH = Math.max(0.6 * c.h, Math.min(1.62 * c.h, nxtMid - midY - 1));
    const thisTop = midY - rowH / 2;
    if (c.y < sy || c.y > sy + sh) continue; // outside the cropped content band
    const left = Math.max(0, c.x - 1.6 * c.h);
    const hw = pageW * 0.97 - left;
    const g = glyphs.find(g => Math.abs(g.y - c.y) < c.h && g.x < c.x - 0.2 * c.h && g.x > c.x - 8 * c.h);
    // Dot anchor measured against the rendered fm-shelf-3 pages: the printed
    // circle's ink center sits 0.33em above the circle glyph's baseline and
    // right of its advance center; constants are in glyph units so they hold
    // at every zoom level.
    const dotCX = g ? g.x + g.w * 0.72 : c.x - 0.85 * c.h;
    const dotCY = g ? g.y - 0.33 * g.h : c.y - 0.15 * c.h;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'hotspot';
    b.dataset.letter = L;
    b.title = 'Choice ' + L + ' - right-click to strike out';
    b.setAttribute('aria-label', 'Choice ' + L);
    b.style.left = (left / pageW * 100) + '%';
    b.style.top = ((thisTop - sy) / sh * 100) + '%';
    b.style.width = (hw / pageW * 100) + '%';
    b.style.height = (rowH / sh * 100) + '%';
    b.style.setProperty('--dotx', ((dotCX - left) / hw * 100) + '%');
    b.style.setProperty('--doty', ((dotCY - thisTop) / rowH * 100) + '%');
    b.style.setProperty('--midy', ((midY - thisTop) / rowH * 100) + '%');
    b.onclick = () => selectAnswer(L);
    b.oncontextmenu = (e) => { e.preventDefault(); toggleStrike(L); };
    wrap.appendChild(b);
  }
}
function paintHotspots() {
  const n = S.current;
  for (const b of document.querySelectorAll('#pages .hotspot')) {
    const L = b.dataset.letter;
    b.classList.toggle('sel', S.answers[n] === L);
    b.classList.toggle('struck', (S.struck[n] || []).includes(L));
  }
}

// Phones: first visit defaults to a readable zoom; the user's own choice
// persists in the session afterwards.
if (!localStorage.getItem(SKEY) && window.matchMedia('(max-width: 500px)').matches) {
  S.settings.zoom = 150;
}
// Mobile Question Status drawer (off-canvas under 700px, see nbme.css)
$('navToggle').onclick = () => document.querySelector('#exam nav').classList.toggle('open');
function closeNavDrawer() { document.querySelector('#exam nav').classList.remove('open'); }

// ---------- theme + resize (NBME mechanism: class on <html>) ----------
function applyTheme() {
  const el = document.documentElement;
  el.classList.toggle('default', S.settings.theme === 'default');
  el.classList.toggle('white-on-black', S.settings.theme !== 'default');
  el.classList.toggle('structured', !!(CFG && CFG.structured));
}
function applyResize() {
  const f = S.settings.zoom / 100;
  document.documentElement.style.setProperty('--zf', f);
  if (CFG && CFG.structured) {
    // Structured content is real text: zoom scales the type itself.
    $('zoom').style.width = '100%';
  } else {
    // The stem is a rendered PDF image, so text resize is applied by widening the
    // zoom container rather than changing font-size.
    $('zoom').style.width = S.settings.zoom + '%';
  }
  for (const b of document.querySelectorAll('#choices .choice')) b.style.fontSize = (16 * f) + 'px';
  // NBME hides the Question Status rail at 300% and 400% zoom.
  const ex = $('exam');
  ['zoom100','zoom125','zoom150','zoom200','zoom300','zoom400'].forEach(c => ex.classList.remove(c));
  ex.classList.add('zoom' + S.settings.zoom);
}

// ---------- views ----------
function show(name) {
  for (const v of ['home', 'exam', 'overview', 'done', 'review']) $(v).classList.toggle('hidden', v !== name);
}

// ---------- rotation + form picker ----------
let CATALOG = { rotations: [] };
async function loadCatalog() {
  try {
    const r = await fetch('forms.json', { cache: 'no-cache' });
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
    list.innerHTML = `<p class="muted">No forms available for ${rot.name} yet.</p>`;
    $('formStatus').innerHTML = '';
    return;
  }
  for (const f of rot.forms) {
    const isCur = S.dir === f.dir;
    const sess = (isCur && S.status !== 'idle') ? S : readSessionSlot(f.dir);
    const btn = document.createElement('button');
    btn.className = 'btn' + (sess ? ' secondary' : '');
    btn.textContent = (sess && (sess.status === 'active' || sess.status === 'paused')) ? 'Resume' : (f.label || `Form ${f.n}`);
    btn.onclick = () => {
      if (isCur && (qDoc || QJ) && (S.status === 'active' || S.status === 'paused')) { startExam(true); return; }
      loadForm(f);
    };
    const wrap = document.createElement('div');
    wrap.className = 'row';
    wrap.style.marginBottom = '8px';
    wrap.innerHTML = `<span class="pill">${f.items} items</span>` + (f.independent_answer_count ? `<span class="pill">${f.independent_answer_count}/${f.items} scorable (unofficial)</span>` : f.unscored_note ? ' <span class="pill">Unscored</span>' : '');
    wrap.prepend(btn);
    list.appendChild(wrap);
    if (sess) {
      const extra = document.createElement('div');
      extra.className = 'row';
      extra.innerHTML = (sess.status === 'finished' ? `<button class="btn small secondary" data-act="review">Review</button> ` : '')
        + `<button class="btn small secondary" data-act="clear">Clear answers</button>`;
      list.appendChild(extra);
      const q = (a) => extra.querySelector(`[data-act="${a}"]`);
      const clr = q('clear');
      if (clr) clr.onclick = () => {
        if (confirm('Clear your saved answers for ' + (f.label || ('Form ' + f.n)) + ' on this device? The stored form stays.')) {
          if (isCur) { S = blankSession(); S.dir = f.dir; save(); }
          else localStorage.removeItem(sessionKey(f.dir));
          homeView();
        }
      };
      const rev = q('review');
      if (rev) rev.onclick = async () => {
        if (!isCur) switchSessionTo(f.dir);
        if (f.structured && (!QJ || !CFG || CFG.structured !== f.structured)) {
          await loadForm(f, { results: true });
        } else {
          await doneView();
        }
      };
    }
  }
  $('formStatus').innerHTML = `<p class="fineprint"><a href="#" id="hClear" style="color:var(--vm-muted)">Clear stored form and session from this device</a></p>`;
  $('hClear').onclick = () => {
    if (confirm('Remove the stored forms and all exam progress from this device?')) {
      indexedDB.deleteDatabase('vm-test');
      for (const k of Object.keys(localStorage)) {
        if (k === SKEY || k.startsWith(SKEY + ':')) localStorage.removeItem(k);
      }
      location.reload();
    }
  };
}

async function loadForm(f, { results = false } = {}) {
  // Preserve normal retakes from the overview; open results when explicitly
  // requested or recovering an unscored submission.
  const ovOrExam = () => {
    if (S.status === 'active' || S.status === 'paused') startExam(true);
    else if (S.status === 'finished' && (results || S.score == null)) doneView();
    else showOverview();
  };
  if (f.structured) {
    if (S.dir === f.dir && QJ && CFG && CFG.structured === f.structured) { ovOrExam(); return; }
    if (S.dir !== f.dir) switchSessionTo(f.dir);
    $('fetchProg').classList.remove('hidden');
    const msg = $('fetchMsg');
    try {
      msg.textContent = 'Loading questions...';
      await loadStructured(f);
      void Promise.all([idbSet('apdf', null), idbSet('key', null), idbSet('amap', null)]).catch(() => {});
      save();
      msg.textContent = '';
      $('fetchProg').classList.add('hidden');
      ovOrExam();
    } catch (e) {
      msg.textContent = 'Download failed - check your connection and try again.';
    }
    return;
  }
  if (S.dir === f.dir && qDoc) { ovOrExam(); return; }
  const cfg = FORMS[f.dir];
  if (!cfg) {
    $('fetchProg').classList.remove('hidden');
    $('fetchMsg').textContent = 'No page map for this form yet - form-config.js needs an entry for ' + f.dir;
    return;
  }
  if (S.dir !== f.dir) switchSessionTo(f.dir);
  CFG = cfg; N = cfg.items; S.dir = f.dir;
  $('fetchProg').classList.remove('hidden');
  const msg = $('fetchMsg'), bar = $('fetchBar');
  try {
    // Only the question PDF is downloaded up front. The answer PDF - key and
    // explanations - is not delivered to the browser until the block is
    // submitted, so there is no correctness signal to peek at, not even in
    // the network tab or IndexedDB.
    const qSize = f.q_mb || f.size_mb;
    const r = await fetch(`forms/${f.dir}/questions.pdf`);
    if (!r.ok || !r.body) throw new Error('fetch failed: questions.pdf');
    const reader = r.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); got += value.length;
      bar.value = Math.min(99, Math.round(100 * got / (qSize * 1e6)));
      msg.textContent = 'Downloading questions...';
    }
    msg.textContent = 'Saving to this device...';
    await idbSet('qpdf', new Blob(chunks, { type: 'application/pdf' }));
    await idbSet('apdf', null);
    await idbSet('key', null); await idbSet('amap', null);
    await openDocs();
    msg.textContent = '';
    bar.value = 0;
    $('fetchProg').classList.add('hidden');
    homeView();
  } catch (e) {
    bar.value = 0;
    msg.textContent = 'Download failed - check your connection and try again.';
  }
}

function homeView() {
  show('home');
  applyTheme();
  renderPicker();
}

function showOverview() {
  show('overview');
  applyTheme(); applyResize();
  $('ovName').textContent = CFG.name;
  const rows = (CFG.blocks || [{ name: 'Block 1', items: N }])
    .map((b, i) => `<tr><td>${b.name || 'Block ' + (i + 1)}</td><td>Standard-Paced</td><td>${b.items}</td></tr>`).join('');
  $('ovTable').innerHTML = '<tr><th>Block</th><th>Style</th><th>Number of Items</th></tr>' + rows;
  const un = $('ovUnscored');
  if (CFG.independent_answer_count) {
    un.textContent = `${CFG.independent_answer_count} of ${N} items have independently checked answers (unofficial). The rest do not count toward your score.`;
    un.classList.remove('hidden');
  } else if (CFG.unscored_note) { un.textContent = CFG.unscored_note; un.classList.remove('hidden'); }
  else un.classList.add('hidden');
  // Labels carry this form's actual block lengths (90s/item, self-paced 4x).
  $('ovStartTimed').textContent = 'Start - standard-paced (' + fmtClock(modeSeconds('timed', N)) + ')';
  $('ovStartPaced').textContent = 'Start - self-paced (' + fmtClock(modeSeconds('paced', N)) + ')';
}

// ---------- clock ----------
let ticking = null, hlMode = false;

function remaining() { return Math.max(0, modeSeconds(S.mode, N) - S.elapsed); }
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
// Glyph paths are from upstream Bootstrap Icons 1.10.5 (MIT), not copied out of
// the proprietary NBME client. The examinee rail uses Bootstrap Icons class
// names (bi-*); Font Awesome 6.2.1 belongs to the other NBME client.
const CIRCLE_FILL = '<svg class="bi bi-circle-fill" viewBox="0 0 16 16"><circle cx="8" cy="8" r="8"></circle></svg>';
const FLAG_SVG = '<svg class="bi bi-flag-fill" viewBox="0 0 16 16"><path d="M14.778.085A.5.5 0 0 1 15 .5V8a.5.5 0 0 1-.314.464L14.5 8l.186.464-.003.001-.006.003-.023.009a12.435 12.435 0 0 1-.397.15c-.264.095-.631.223-1.047.35-.816.252-1.879.523-2.71.523-.847 0-1.548-.28-2.158-.525l-.028-.01C7.68 8.71 7.14 8.5 6.5 8.5c-.7 0-1.638.23-2.437.477A19.626 19.626 0 0 0 3 9.342V15.5a.5.5 0 0 1-1 0V.5a.5.5 0 0 1 1 0v.282c.226-.079.496-.17.79-.26C4.606.272 5.67 0 6.5 0c.84 0 1.524.277 2.121.519l.043.018C9.286.788 9.828 1 10.5 1c.7 0 1.638-.23 2.437-.477a19.587 19.587 0 0 0 1.349-.476l.019-.007.004-.002h.001"/>';
const PENCIL_SVG = '<svg class="bi bi-pencil-fill" viewBox="0 0 16 16"><path d="M12.854.146a.5.5 0 0 0-.707 0L10.5 1.793 14.207 5.5l1.647-1.646a.5.5 0 0 0 0-.708l-3-3zm.646 6.061L9.793 2.5 3.293 9H3.5a.5.5 0 0 1 .5.5v.5h.5a.5.5 0 0 1 .5.5v.5h.5a.5.5 0 0 1 .5.5v.5h.5a.5.5 0 0 1 .5.5v.207l6.5-6.5zm-7.468 7.468A.5.5 0 0 1 6 13.5V13h-.5a.5.5 0 0 1-.5-.5V12h-.5a.5.5 0 0 1-.5-.5V11h-.5a.5.5 0 0 1-.5-.5V10h-.5a.499.499 0 0 1-.175-.032l-.179.178a.5.5 0 0 0-.11.168l-2 5a.5.5 0 0 0 .65.65l5-2a.5.5 0 0 0 .168-.11l.178-.178z"/></svg>';
const SLASH_SVG = '<svg class="bi bi-slash-circle" viewBox="0 0 16 16"><path d="M8 15A7 7 0 1 1 8 1a7 7 0 0 1 0 14zm0 1A8 8 0 1 0 8 0a8 8 0 0 0 0 16z"/><path d="M11.354 4.646a.5.5 0 0 0-.708 0l-6 6a.5.5 0 0 0 .708.708l6-6a.5.5 0 0 0 0-.708z"/></svg>';

// Real sub-element order: .navans FIRST, then .navseq, .navmark, .navnotes.
// Dot semantics: unanswered shows the dot, answered replaces it with whitespace.
function paintNav() {
  const list = document.querySelector('#leftnav ol');
  if (!list) return;
  list.innerHTML = '';
  const ov = document.createElement('li');
  ov.className = 'tutorial' + (S.status === 'idle' ? ' selected' : '');
  ov.tabIndex = 0;
  ov.innerHTML = '<div title="Overview"><nobr>Overview</nobr></div>';
  ov.onclick = () => { closeNavDrawer(); showOverview(); };
  list.appendChild(ov);

  // Itemsets group items sharing a stem; the client marks start/middle/end.
  const sets = CFG.itemsets || [];
  const setOf = {};
  sets.forEach((s, idx) => { s.items.forEach(n => { setOf[n] = idx; }); });

  for (let i = 1; i <= N; i++) {
    const li = document.createElement('li');
    // Live client state classes; answered removes unanswered AND incomplete.
    let cls = S.answers[i] ? 'answered' : 'unanswered';
    if (S.marked.includes(i)) cls += ' marked';
    if (S.notes[i]) cls += ' noted';
    if ((CFG.skipped || []).includes(i)) cls += ' incomplete locked skipped';
    if (i === S.current && S.status !== 'idle') cls += ' selected';
    if (setOf[i] !== undefined) {
      const s = sets[setOf[i]];
      const pos = s.items.indexOf(i);
      cls += ' itemset ' + (pos === 0 ? 'start' : (pos === s.items.length - 1 ? 'end' : 'middle'));
      cls += ' sequential';
      li.setAttribute('sequentialseq', String(pos + 1));
      li.setAttribute('parentname', s.name || ('MDB' + i));
    }
    li.className = cls;
    li.tabIndex = 0;
    li.id = 'Question_' + i;

    let html = '<div title="Question ' + i + '">';
    // Answered items carry NO icon in .navans; incomplete/locked show the slash.
    const ansCell = S.answers[i] ? '&nbsp;&nbsp;'
      : (cls.indexOf('incomplete') >= 0 ? SLASH_SVG : CIRCLE_FILL);
    html += '<div class="navans">' + ansCell + '</div>';
    html += '<div class="navseq" title="' + i + '">' + i + '</div>';
    html += '<div class="navmark">' + (S.marked.includes(i) ? FLAG_SVG : '&nbsp;') + '</div>';
    html += '<div class="navnotes">' + (S.notes[i] ? PENCIL_SVG : '&nbsp;') + '</div>';
    html += '</div>';
    li.innerHTML = html;
    li.onclick = () => { closeNavDrawer(); showItem(i); };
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
  if (CFG.structured) { renderStructured(n, $('pages'), { interactive: true }); paintTextHl($('pages'), n); }
  else await renderPages(qDoc, CFG.qpages[String(n)], $('pages'), { interactive: true });
  drawHl();
  renderChoices();
  applyResize();
  $('qview').dataset.item = n;
  window.scrollTo(0, 0);
}

// ---------- options: select, strikeout, keyboard ----------
let lastFocusedOption = null;

function selectAnswer(L) {
  const n = S.current;
  // NBME rule: an answer can be changed until the block ends, but an answered
  // item can never be returned to its unanswered state.
  S.answers[n] = L;
  lastFocusedOption = L;
  markDirty(); renderChoices(); paintNav();
}
function toggleStrike(L) {
  const n = S.current;
  const arr = S.struck[n] || [];
  const i = arr.indexOf(L);
  if (i >= 0) arr.splice(i, 1); else arr.push(L);
  S.struck[n] = arr;
  lastFocusedOption = L;
  markDirty(); renderChoices();
}

function renderChoices() {
  const n = S.current;
  const box = $('choices');
  if (CFG.structured) { box.innerHTML = ''; paintStructured(); return; }
  const letters = (CFG.options[String(n)] || 'ABCDE').split('');
  box.innerHTML = '';
  for (const L of letters) {
    const b = document.createElement('button');
    b.className = 'choice'
      + (S.answers[n] === L ? ' sel' : '')
      + (S.notes[n] ? ' noted' : '')
      + ((S.struck[n] || []).includes(L) ? ' struck' : '');
    b.textContent = L;
    b.title = 'Right-click to strike out / un-strike';
    b.onfocus = () => { lastFocusedOption = L; };
    b.onclick = () => selectAnswer(L);
    b.oncontextmenu = (e) => { e.preventDefault(); toggleStrike(L); };
    box.appendChild(b);
  }
  paintHotspots();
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


// ---------- selection-based highlighting on structured exam text ----------
function highlightRuns(container) {
  const list = (prefix, selector) => [...container.querySelectorAll(selector)].map((el, i) => [prefix + i, el]);
  return [...list('p', '.qstem p'), ...list('t', '.qstem td'), ...list('h', '.qset p'),
          ...list('c', '.ITSMCOptionText'), ...list('m', '.qcols'),
          ...list('r', '.rev-exp-h, .rev-exp-text p')];
}
function selectionOffset(el, node, offset) {
  const r = document.createRange();
  r.setStart(el, 0);
  r.setEnd(node, offset);
  return r.toString().length;
}
function selectedRangeIn(container) {
  const s = window.getSelection();
  if (!s || s.isCollapsed || !s.rangeCount) return null;
  const r = s.getRangeAt(0);
  return container.contains(r.startContainer) && container.contains(r.endContainer) ? r : null;
}
function paintTextHl(container, n) {
  const ranges = (S.thl && S.thl[n]) || [];
  for (const [id, el] of highlightRuns(container)) {
    // Old saved stem marks used p:<index>, keep displaying them without migration.
    const marks = ranges.map((r, i) => ({ ...r, i })).filter(r => (r.k ?? 'p' + r.p) === id).sort((a, b) => a.s - b.s);
    if (!marks.length) continue;
    const full = el.textContent;
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const m of marks) {
      const s = Math.max(pos, Math.min(m.s, full.length)), e = Math.max(s, Math.min(m.e, full.length));
      if (s > pos) frag.appendChild(document.createTextNode(full.slice(pos, s)));
      if (e > s) {
        const sp = document.createElement('span');
        sp.className = 'hltext'; sp.dataset.hl = m.i;
        sp.textContent = full.slice(s, e);
        frag.appendChild(sp);
      }
      pos = e;
    }
    if (pos < full.length) frag.appendChild(document.createTextNode(full.slice(pos)));
    el.replaceChildren(frag);
  }
}
function addTextHlFromSelection(container, n) {
  const r = selectedRangeIn(container);
  if (!r || !r.toString().trim()) return false;
  const added = [];
  for (const [k, el] of highlightRuns(container)) {
    if (!r.intersectsNode(el)) continue;
    const s = el.contains(r.startContainer) ? selectionOffset(el, r.startContainer, r.startOffset) : 0;
    const e = el.contains(r.endContainer) ? selectionOffset(el, r.endContainer, r.endOffset) : el.textContent.length;
    if (e > s && el.textContent.slice(s, e).trim()) added.push({ k, s, e });
  }
  if (!added.length) return false;
  S.thl = S.thl || {};
  const marks = S.thl[n] || [];
  for (const add of added) {
    // Merge touching ranges so the painted mark can be removed in a single tap.
    for (let i = marks.length - 1; i >= 0; i--) {
      const m = marks[i];
      if ((m.k ?? 'p' + m.p) !== add.k || m.e < add.s || m.s > add.e) continue;
      add.s = Math.min(add.s, m.s); add.e = Math.max(add.e, m.e);
      marks.splice(i, 1);
    }
    marks.push(add);
  }
  S.thl[n] = marks;
  markDirty();
  window.getSelection().removeAllRanges();
  return true;
}
function repaintStructuredItem(container) {
  if (container.id === 'pages') {
    renderStructured(S.current, container, { interactive: true });
    paintStructured();
  } else {
    showReview(revN);
  }
}
function hlSelectionEnd() {
  if (!CFG || !CFG.structured) return;
  if (!$('exam').classList.contains('hidden')) {
    if (addTextHlFromSelection($('pages'), S.current)) repaintStructuredItem($('pages'));
  } else if (!$('review').classList.contains('hidden')) {
    if (addTextHlFromSelection($('revQ'), revN) || addTextHlFromSelection($('revExp'), revN)) repaintStructuredItem($('revQ'));
  }
}
document.addEventListener('mouseup', () => setTimeout(hlSelectionEnd, 0));
let selectionTimer;
// Touch selection handles or keyboard selection can change after pointer-up.
document.addEventListener('selectionchange', () => {
  clearTimeout(selectionTimer);
  if (window.getSelection()?.isCollapsed) return;
  selectionTimer = setTimeout(() => { if (!highlightPointerDown) hlSelectionEnd(); }, 900);
});
let highlightPointerDown = false;
document.addEventListener('pointerdown', () => { highlightPointerDown = true; });
document.addEventListener('pointerup', () => { highlightPointerDown = false; });
document.addEventListener('pointercancel', () => { highlightPointerDown = false; });
document.addEventListener('click', e => {
  const sp = e.target && e.target.closest ? e.target.closest('.hltext') : null;
  if (!sp) return;
  const container = sp.closest('#pages, #revQ, #revExp');
  if (!container || !CFG || !CFG.structured || selectedRangeIn(container)) return;
  e.preventDefault();
  const n = container.id === 'revExp' ? revN : +container.dataset.item, idx = +sp.dataset.hl;
  if (S.thl && S.thl[n] && S.thl[n][idx]) {
    S.thl[n].splice(idx, 1);
    markDirty();
    repaintStructuredItem(container);
  }
});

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
    markDirty(); renderChoices(); paintNav();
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
  await doneView();
};

// ---------- scoring ----------
function formMeta(dir) {
  for (const r of CATALOG.rotations)
    for (const f of (r.forms || [])) if (f.dir === dir) return f;
  return null;
}

// The answer PDF is fetched only after the block is submitted. Until then it
// is not in the browser at all: no fetch, no IndexedDB copy, no key.
async function fetchAnswers() {
  if (aDoc) return aDoc;
  const stored = await idbGet('apdf');
  if (stored) {
    aDoc = await pdfjsLib.getDocument({ data: await stored.arrayBuffer() }).promise;
    return aDoc;
  }
  const meta = formMeta(S.dir);
  const aSize = (meta && meta.a_mb) || 50;
  const prog = $('ansProg'), bar = $('ansBar'), msg = $('ansMsg');
  if (prog) prog.classList.remove('hidden');
  try {
    const r = await fetch(`forms/${S.dir}/answers.pdf`);
    if (!r.ok || !r.body) throw new Error('fetch failed: answers.pdf');
    const reader = r.body.getReader();
    const chunks = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); got += value.length;
      if (bar) bar.value = Math.min(99, Math.round(100 * got / (aSize * 1e6)));
      if (msg) msg.textContent = 'Unlocking answers and explanations...';
    }
    const blob = new Blob(chunks, { type: 'application/pdf' });
    await idbSet('apdf', blob);
    aDoc = await pdfjsLib.getDocument({ data: await blob.arrayBuffer() }).promise;
    return aDoc;
  } catch (e) {
    if (msg) msg.textContent = 'Answers could not be loaded - check your connection, then open Review again.';
    return null;
  } finally {
    if (bar) bar.value = 0;
    if (prog) prog.classList.add('hidden');
  }
}

async function ensureKey() {
  if (CFG.structured && AJdir !== S.dir) { AJ = null; keyCache = null; }
  if (keyCache && !(CFG.structured && !AJ)) return keyCache;
  if (CFG.structured) {
    if (!AJ) {
      const dir = S.dir;
      const cfg = CFG;
      const rev = cfg.answers_revision;
      const answerCacheKey = 'sajson:' + dir + (rev ? ':' + rev : '');
      const query = rev ? '?v=' + encodeURIComponent(rev) : '';
      const valid = data => Array.isArray(data?.answers) && data.answers.length === cfg.items &&
        data.answers.every((a, i) => a?.number === i + 1 &&
          (a.correct == null || (/^[A-Z]$/.test(a.correct) && cfg.options[String(i + 1)]?.includes(a.correct))));
      // The cache is optional. A full or unavailable IndexedDB must not turn
      // a successfully downloaded answer key into a failed submission.
      let aj = await idbGet(answerCacheKey).catch(() => null);
      if (!valid(aj)) {
        const prog = $('ansProg'), msg = $('ansMsg');
        if (msg) msg.textContent = 'Loading the answer key…';
        if (prog) prog.classList.remove('hidden');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
          const r = await fetch(cfg.structured + '/answers.json' + query, { cache: 'no-cache', signal: controller.signal });
          if (!r.ok) throw new Error('fetch failed: answers.json');
          aj = await r.json();
          if (!valid(aj)) throw new Error('invalid answers.json');
          void idbSet(answerCacheKey, aj).catch(() => {});
        } catch (e) {
          return null;
        } finally {
          clearTimeout(timer);
          if (prog) prog.classList.add('hidden');
        }
      }
      if (S.dir !== dir || CFG !== cfg) return null;
      AJ = aj; AJdir = dir;
    }
    const key = {};
    for (const a of AJ.answers) if (a.correct) key[String(a.number)] = a.correct;
    keyCache = key;
    return key;
  }
  if (!aDoc) { const d = await fetchAnswers(); if (!d) return null; }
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
    const k = text.match(/Correct Answer:\s*([A-M])/);
    if (k && cur && !key[cur]) key[cur] = k[1];
  }
  keyCache = key; aPagesCache = map;
  await idbSet('key', key); await idbSet('amap', map);
  return key;
}

async function scoreNow() {
  const submitted = S, config = CFG;
  const key = await ensureKey().catch(() => null);
  if (S !== submitted || CFG !== config || !key) return;
  // Items with no answer key parsed from the answer PDF are not scorable:
  // excluded from the denominator and never counted wrong. A missing
  // explanation page does NOT exclude an item whose key is known.
  const unscored = [];
  for (let i = 1; i <= N; i++) if (!key[String(i)]) unscored.push(i);
  let correct = 0;
  for (let i = 1; i <= N; i++) {
    if (unscored.includes(i)) continue;
    if (S.answers[i] && S.answers[i] === key[String(i)]) correct++;
  }
  const total = N - unscored.length;
  const uReasons = unscored.map(i => ((AJ && AJ.answers.find(a => String(a.number) === String(i))) || {}).unscored_reason || 'no official answer key in the source');
  const uSame = uReasons.every(r => r === uReasons[0]);
  S.score = { correct, total, pct: total ? Math.round(1000 * correct / total) / 10 : 0,
             unscored, answers_revision: config.answers_revision || null,
             note: config.independent_answer_count
               ? `Unofficial review score: ${total} of ${N} items scored; ${unscored.length} excluded.`
               : unscored.length === N && N > 0
               ? 'All ' + N + ' items unscored - ' + uReasons[0]
               : unscored.length
               ? unscored.length + ' item' + (unscored.length > 1 ? 's' : '') +
                 ' (#' + unscored.join(', #') + ') excluded - ' + (uSame ? uReasons[0] : 'see item review for details')
               : '' };
  save();
}

let exportingAttempt = null;
function updateAttemptExport() {
  const button = $('exportAttemptBtn');
  if (!button) return;
  button.classList.toggle('hidden', !(S.status === 'finished' && CFG?.structured && QJ));
  button.disabled = exportingAttempt !== null;
  button.textContent = exportingAttempt === S ? 'Preparing PDF…' : 'Download attempt PDF';
}

async function exportAttempt() {
  if (exportingAttempt || S.status !== 'finished' || !CFG?.structured || !QJ) return;
  const completed = S, config = CFG, questionData = QJ;
  const status = $('exportAttemptStatus');
  const update = message => {
    status.textContent = message;
    status.classList.toggle('hidden', !message);
  };
  exportingAttempt = completed;
  updateAttemptExport();
  update('Preparing the questions, answers and figures…');
  try {
    const key = await ensureKey();
    if (S !== completed || CFG !== config) return;
    if (!key || AJdir !== completed.dir || !AJ) {
      update('The answer key could not load. Check your connection and try downloading again.');
      return;
    }
    const answers = AJ.answers;
    const { makeAttemptPdf } = await import('./attempt-export.js');
    const rotation = CATALOG.rotations.find(r => r.forms.some(f => f.dir === completed.dir));
    const form = rotation?.forms.find(f => f.dir === completed.dir);
    const title = form?.label || (rotation && form ? `${rotation.name} Form ${form.n}` : config.name || questionData.title || 'Practice exam');
    const { blob, submittedDay } = await makeAttemptPdf({
      title, attempt: completed, items: questionData.items, answers,
      directory: config.structured, unofficial: !!config.independent_answer_count,
    });
    if (S !== completed || CFG !== config) return;
    const filename = ['validmed', completed.dir, submittedDay].filter(Boolean).join('-') + '.pdf';
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    update('PDF ready. Attach it in Claude to review your attempt.');
  } catch (error) {
    console.warn('Attempt PDF export could not finish', error);
    if (S === completed && CFG === config) update('Could not make the complete PDF. Check your connection and try again.');
  } finally {
    exportingAttempt = null;
    updateAttemptExport();
  }
}
$('exportAttemptBtn')?.addEventListener('click', exportAttempt);

async function doneView() {
  show('done');
  applyTheme();
  const submitted = S;
  if (exportingAttempt !== S) $('exportAttemptStatus')?.classList.add('hidden');
  updateAttemptExport();
  const sb = $('scoreBox');
  if (!S.score) {
    sb.textContent = 'Loading your score… Your submitted answers are saved on this device.';
    $('scoreFineprint').classList.add('hidden');
  }
  $('reviewBtn').disabled = !S.score;
  // Retry a previously submitted attempt using its saved answers, not a retake.
  if (S.status === 'finished' && CFG && (!S.score || (CFG.independent_answer_count && S.score.answers_revision !== CFG.answers_revision))) {
    if (CFG.independent_answer_count && S.score && S.score.answers_revision !== CFG.answers_revision) S.score = null;
    await scoreNow();
  }
  if (S !== submitted || $('done').classList.contains('hidden')) return;
  if (S.score && S.score.total === 0 && S.score.unscored.length === N && N > 0) {
    // Fully unscored form (e.g. proposed third-party letters): say so outright -
    // a 0/0 or 0% would read as a correctness result.
    sb.innerHTML = '<div class="score-big">Not scored</div><p class="muted">'
      + (CFG.unscored_note || S.score.note) + '</p>';
    $('scoreFineprint').classList.add('hidden');
  } else if (S.score) {
    $('scoreFineprint').textContent = CFG.independent_answer_count
      ? 'Raw percent on the independently checked subset only, not a full-form result or an official NBME score.'
      : 'Raw percent correct on this practice form. Not an official NBME score and not a predicted scaled score.';
    $('scoreFineprint').classList.remove('hidden');
    sb.innerHTML = `<div class="score-big">${S.score.correct} / ${S.score.total}</div>
      <p class="muted">${S.score.pct}% correct (raw)</p>` +
      (S.score.note ? `<p class="muted">${S.score.note}</p>` : '');
  } else {
    sb.innerHTML = '<p class="muted">Your submitted answers are saved on this device. The answer key did not load. Check your connection, then <a href="#" id="retryScore">try again</a>.</p>';
    const rs = $('retryScore'); if (rs) rs.onclick = (e) => { e.preventDefault(); doneView(); };
  }
  $('reviewBtn').disabled = !S.score;
}

// ---------- review ----------
let revN = 1;
async function showReview(n) {
  revN = n;
  show('review');
  applyTheme();
  $('revInd').textContent = 'Review ' + n + ' of ' + N + (S.marked.includes(n) ? '  \u2691 Marked' : '');
  $('revScore').textContent = S.score ? (S.score.total ? S.score.correct + ' / ' + S.score.total + ' (' + S.score.pct + '%)' : 'Not scored') : 'Score unavailable';
  const key = await ensureKey().catch(() => null);
  const mine = S.answers[n], right = key && key[String(n)];
  const t = S.perItem[n] || 0;
  const answerEntry = AJ && AJ.answers.find(a => String(a.number) === String(n));
  const markedTxt = S.marked.includes(n) ? ' \u2691 You marked this item.' : '';
  const timeTxt = '  (' + Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0') + ' spent)' + markedTxt;
  const banner = $('revBanner');
  if (!key) { banner.className = 'rev-banner skip'; banner.textContent = 'No answer key loaded.'; }
  else if (!right) {
    banner.className = 'rev-banner skip';
    const ar = AJ && AJ.answers.find(a => String(a.number) === String(n));
    banner.textContent = 'Not scored - ' + ((ar && ar.unscored_reason) || 'no official answer key for this item in the source') + '. '
      + (mine ? 'You chose ' + mine + '.' : 'Not answered.') + timeTxt;
  }
  else if (!mine) { banner.className = 'rev-banner skip'; banner.textContent = 'Not answered. Correct answer: ' + right + '.' + timeTxt; }
  else if (mine === right) { banner.className = 'rev-banner ok'; banner.textContent = 'Correct - you chose ' + mine + '.' + timeTxt; }
  else { banner.className = 'rev-banner no'; banner.textContent = 'You chose ' + mine + '; correct answer: ' + right + '.' + timeTxt; }
  if (right && CFG.independent_answer_count) banner.append(' Independently checked (unofficial).');
  if (CFG.structured) {
    renderStructured(n, $('revQ'), { interactive: false });
    paintTextHl($('revQ'), n);
    // Grading marks only - no background washes. Post-submit by call path.
    if (key && right) {
      for (const b of $('revQ').querySelectorAll('.ITSMCOptionTable')) {
        const L = b.dataset.letter;
        if (L === right) b.classList.add('rev-correct');
        else if (L === mine && mine) b.classList.add('rev-wrong');
      }
    }
    $('revChoices').innerHTML = '';
    const ans = answerEntry;
    const exp = $('revExp');
    exp.innerHTML = '';
    if (ans) {
      const mk = (title, text) => {
        if (!text) return;
        const h = document.createElement('h3'); h.className = 'rev-exp-h'; h.textContent = title;
        const d = document.createElement('div'); d.className = 'rev-exp-text';
        for (const para of String(text).split(/\n+/)) {
          const p = document.createElement('p'); p.textContent = para; d.appendChild(p);
        }
        exp.appendChild(h); exp.appendChild(d);
      };
      if (ans.key_note) mk(ans.key_note_title || 'Key note - independently researched, not from the printed source', ans.key_note);
      // The printed key letter heads the review even when the source carries no
      // discussion text for the item (annotated sources often note keys only).
      if (ans.correct) {
        const kh = document.createElement('h3'); kh.className = 'rev-exp-h';
        kh.textContent = 'Correct Answer: ' + ans.correct;
        exp.appendChild(kh);
        if (ans.correct_discussion) {
          const kd = document.createElement('div'); kd.className = 'rev-exp-text';
          for (const para of String(ans.correct_discussion).split(/\n+/)) {
            const p = document.createElement('p'); p.textContent = para; kd.appendChild(p);
          }
          exp.appendChild(kd);
        }
      } else mk(ans.discussion_title || 'Explanation', ans.correct_discussion);
      if (Array.isArray(ans.references) && ans.references.length) {
        const h = document.createElement('h3'); h.className = 'rev-exp-h'; h.textContent = 'References'; exp.appendChild(h);
        const div = document.createElement('div'); div.className = 'rev-exp-text';
        for (const ref of ans.references) {
          if (!ref || typeof ref.url !== 'string' || !ref.url.startsWith('https://')) continue;
          const item = document.createElement('p'); const link = document.createElement('a');
          link.href = ref.url; link.textContent = ref.label; link.target = '_blank'; link.rel = 'noopener noreferrer';
          item.appendChild(link); div.appendChild(item);
        }
        exp.appendChild(div);
      }
      mk('Incorrect Options', ans.incorrect_discussion);
      // Reference images embedded in the source notes (e.g. teaching tables);
      // rendered only here, post-submission, never in the question view.
      if (ans.explanation_images) {
        for (const im of ans.explanation_images) {
          const h = document.createElement('h3'); h.className = 'rev-exp-h';
          h.textContent = im.title || 'Reference image from the source notes';
          const img = document.createElement('img'); img.className = 'rev-exp-img';
          img.src = CFG.structured + '/' + im.file;
          img.alt = im.title || ('Reference image for item ' + n);
          exp.appendChild(h); exp.appendChild(img);
        }
      }
      mk('Educational Objective', ans.educational_objective);
    } else exp.innerHTML = '<p class="muted" style="padding:0 10px">No explanation.</p>';
    paintTextHl(exp, n);
  } else {
    await renderPages(qDoc, CFG.qpages[String(n)], $('revQ'));
    const letters = (CFG.options[String(n)] || 'ABCDE').split('');
    const rc = $('revChoices');
    rc.innerHTML = '';
    for (const L of letters) {
      const b = document.createElement('button');
      b.className = 'choice'; b.textContent = L; b.disabled = true;
      if (key && L === right) { b.style.borderColor = '#1e7d32'; b.style.background = '#d7dcED'; }
      if (right && L === mine && mine !== right) { b.style.borderColor = '#c62828'; b.style.background = '#fdecea'; }
      rc.appendChild(b);
    }
    if (aDoc && aPagesCache && aPagesCache[n]) await renderPages(aDoc, aPagesCache[n], $('revExp'));
    else $('revExp').innerHTML = '<p class="muted" style="padding:0 10px">No explanation pages.</p>';
  }
  $('revPrev').disabled = n <= 1;
  $('revNext').disabled = n >= N;
  $('revContent').scrollTo(0, 0);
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
  // Native option radios keep letter-key answering working while focused (arrow keys move within the group).
  if (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !(t.classList && t.classList.contains('ITSMCOptionMarker'))))) return;
  if (e.key === 'Escape') { closeDrawer(); $('tools-menu1').classList.add('hidden'); return; }
  if (/^[A-Ma-m]$/.test(e.key)) {
    const L = e.key.toUpperCase();
    const letters = (CFG.options[String(S.current)] || 'ABCDE').split('');
    if (letters.includes(L)) {
      selectAnswer(L);
      e.preventDefault();
    }
  }
});

window.addEventListener('beforeunload', () => { try { save(); } catch {} });

// ---------- boot ----------
(async () => {
  // An older cached homepage can load this script with pre-review markup.
  // Switch to the same-origin exam page without touching saved attempts.
  if (location.pathname === '/' && !($('scoreFineprint') && $('revScore') && $('revContent'))) {
    location.replace('/test/' + location.search + location.hash);
    return;
  }
  // form-config.js may define FORMS (keyed by dir) or a single FORM_CONFIG.
  if (window.FORMS) Object.assign(FORMS, window.FORMS);
  if (window.FORM_CONFIG && !FORMS['fm-shelf-3']) FORMS['fm-shelf-3'] = window.FORM_CONFIG;
  await loadCatalog();
  try { await openDocs(); } catch {}
  const dir = S.dir || 'fm-shelf-3';
  const bootEntry = CATALOG.rotations.flatMap(r => r.forms || []).find(f => f.dir === dir);
  if (bootEntry && bootEntry.structured) {
    try { await loadStructured(bootEntry); } catch (e) { /* offline without cache: picker still renders */ }
  }
  if (!CFG && FORMS[dir]) { CFG = FORMS[dir]; N = CFG.items; S.dir = dir; }
  applyTheme();
  syncStrikeout();
  if (S.status === 'finished' && S.score == null && QJ && CFG?.structured === bootEntry?.structured) {
    await doneView();
  } else {
    homeView();
  }
})();