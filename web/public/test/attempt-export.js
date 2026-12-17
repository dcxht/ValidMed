// Client-side, searchable attempt PDF. Load the generator and fonts only on export.
const assets = new URL('./vendor/attempt-export/', import.meta.url);
let dependencies;
function loadDependencies() {
  if (!dependencies) {
    const scriptReady = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('jspdf.umd.min.js', assets);
      script.onload = () => resolve(window.jspdf.jsPDF);
      script.onerror = () => { script.remove(); reject(new Error('PDF generator did not load')); };
      document.head.append(script);
    });
    const font = async file => {
      const response = await fetch(new URL(file, assets));
      if (!response.ok) throw new Error('PDF font did not load');
      return new Uint8Array(await response.arrayBuffer());
    };
    dependencies = Promise.all([scriptReady, font('DejaVuSans.ttf'), font('DejaVuSans-Bold.ttf')])
      .catch(error => { dependencies = null; throw error; });
  }
  return dependencies;
}

const ink = '#251f21', muted = '#585254', teal = '#236451', red = '#9c3328', rule = '#dfdcda';
const clean = value => String(value ?? '').replace(/\u00ad/g, '').replace(/\uf0b7/g, '•')
  .replace(/\uf0a7/g, '▪').replace(/\uf0e0/g, '→').replace(/\s*\r\n/g, '\n');

export async function makeAttemptPdf({ title, attempt, items, answers, directory, unofficial }) {
  const [JsPDF, regular, bold] = await loadDependencies();
  const pdf = new JsPDF({ unit: 'pt', format: 'letter', compress: true, putOnlyUsedFonts: true });
  for (const [data, style] of [[regular, 'normal'], [bold, 'bold']]) {
    const file = style + '.ttf';
    let binary = '';
    for (let offset = 0; offset < data.length; offset += 8192) {
      binary += String.fromCharCode(...data.subarray(offset, offset + 8192));
    }
    pdf.addFileToVFS(file, binary);
    pdf.addFont(file, 'DejaVu', style);
  }
  pdf.setProperties({ title: title + ' | Completed attempt', creator: 'ValidMed' });
  const X = 42, W = 528, BOTTOM = 744;
  let y = 50, itemNumber = 0;
  function style(size, weight = 'normal', color = ink) {
    pdf.setFont('DejaVu', weight);
    pdf.setFontSize(size);
    pdf.setTextColor(color);
  }
  function ensure(height) {
    if (y + height <= BOTTOM) return;
    pdf.addPage();
    y = 50;
    if (itemNumber) {
      style(9, 'bold', muted);
      pdf.text('Question ' + itemNumber + ' (continued)', X, y);
      y += 22;
    }
  }
  function text(value, { size = 10, weight = 'normal', color = ink, indent = 0, gap = 5 } = {}) {
    const s = clean(value).trim();
    if (!s) return;
    const lineHeight = size * 1.4;
    style(size, weight, color);
    for (const line of pdf.splitTextToSize(s, W - indent)) {
      ensure(lineHeight);
      style(size, weight, color);
      pdf.text(line, X + indent, y + size);
      y += lineHeight;
    }
    y += gap;
  }
  function labeled(label, value) {
    if (!value) return;
    ensure(38);
    text(label, { weight: 'bold', size: 9, gap: 2 });
    text(value, { gap: 8 });
  }
  function table(block) {
    const rows = block.rows.map(row => row.filter(cell => typeof cell === 'string'));
    const cols = Math.max(0, ...rows.map(row => row.length));
    if (!cols) return;
    const widths = cols === 1 ? [W] : [W * 0.46, ...Array(cols - 1).fill(W * 0.54 / (cols - 1))];
    for (const [i, row] of rows.entries()) {
      const header = i === 0 && block.header;
      const weight = header ? 'bold' : 'normal';
      style(9, weight);
      const indent = (typeof block.rows[i].at(-1) === 'number' ? block.rows[i].at(-1) : (block.row_indent?.[i] ? 1 : 0)) * 9;
      const cells = widths.map((width, j) => pdf.splitTextToSize(clean(row[j]), width - 12 - (j === 0 ? indent : 0)));
      const height = 10 + Math.max(1, ...cells.map(lines => lines.length)) * 12;
      ensure(height);
      pdf.setFillColor(header ? '#e6efeb' : (i % 2 ? '#f6f4f2' : '#ffffff'));
      pdf.rect(X, y, W, height, 'F');
      style(9, weight);
      let x = X;
      for (const [j, lines] of cells.entries()) {
        if (lines.length) pdf.text(lines, x + 6 + (j === 0 ? indent : 0), y + 14, { lineHeightFactor: 12 / 9 });
        x += widths[j];
      }
      y += height;
    }
    y += 7;
  }
  const documentBase = new URL(directory.replace(/\/?$/, '/'), document.baseURI);
  async function figure(file, caption) {
    const url = new URL(file, documentBase);
    if (url.origin !== documentBase.origin || !url.pathname.startsWith(documentBase.pathname)) {
      throw new Error('Invalid figure path');
    }
    const res = await fetch(url);
    if (!res.ok) throw new Error('A figure did not load');
    const data = new Uint8Array(await res.arrayBuffer());
    const image = pdf.getImageProperties(data);
    const scale = Math.min(W / image.width, 430 / image.height, 1.4);
    const width = image.width * scale, height = image.height * scale;
    if (!(width > 0 && height > 0)) throw new Error('Invalid figure dimensions');
    ensure(height + 36);
    text(caption, { size: 9, weight: 'bold', color: muted, gap: 4 });
    pdf.addImage(data, image.fileType, X, y, width, height, undefined, 'FAST');
    y += height + 12;
  }

  const scored = answers.filter(a => a.correct);
  const correct = scored.filter(a => attempt.answers[a.number] === a.correct).length;
  const answered = items.filter(it => attempt.answers[it.number]).length;
  const result = scored.length ? `${correct} / ${scored.length} correct (${Math.round(1000 * correct / scored.length) / 10}% raw)` : 'Not scored';
  const submitted = attempt.submittedAt ? new Date(attempt.submittedAt) : null;
  const validDate = submitted && Number.isFinite(submitted.getTime());
  text('VALIDMED  /  COMPLETED PRACTICE EXAM', { size: 9, weight: 'bold', color: teal, gap: 6 });
  text(title, { size: 23, weight: 'bold', gap: 5 });
  text(result, { size: 13, weight: 'bold', gap: 3 });
  text(`${items.length} questions • ${answered} answered • ${items.length - scored.length} not scored`, { color: muted, gap: 3 });
  if (validDate) text('Submitted: ' + submitted.toLocaleString(), { color: muted, gap: 3 });
  text(unofficial ? 'Available keys are independently checked and unofficial.' : 'Practice results only. Not an official or scaled NBME score.', { color: muted, gap: 14 });

  for (const [i, it] of items.entries()) {
    const n = it.number, a = answers[i];
    if (n !== a.number) throw new Error('Questions and answer key do not match');
    const mine = attempt.answers[n], right = a.correct;
    const status = !right ? 'Not scored' : !mine ? 'Unanswered' : mine === right ? 'Correct' : 'Incorrect';
    const choiceText = c => {
      const columns = it.choice_columns;
      const cells = c.text.includes('|') ? c.text.split('|').map(cell => cell.trim()) : [];
      return columns && cells.length === columns.length
        ? cells.map((cell, j) => columns[j] + ': ' + cell).join('; ')
        : c.text;
    };
    const describe = letter => {
      const choice = it.choices.find(c => c.letter === letter);
      return choice ? `${letter}. ${choiceText(choice)}` : letter;
    };
    itemNumber = 0;
    ensure(130);
    itemNumber = n;
    pdf.setDrawColor(rule);
    pdf.line(X, y, X + W, y);
    y += 8;
    text(`Question ${n}  |  ${status}`, { size: 14, weight: 'bold', color: status === 'Correct' ? teal : status === 'Incorrect' ? red : ink, gap: 4 });
    text('Your answer: ' + (mine ? describe(mine) : 'Not answered'), { weight: 'bold', gap: 2 });
    text('Correct answer: ' + (right ? describe(right) + (unofficial ? ' (unofficial)' : '') : 'Unavailable'), { weight: 'bold', gap: 3 });
    if (a.unscored_reason) text(a.unscored_reason, { color: muted, gap: 3 });
    const meta = [attempt.marked?.includes(n) ? 'Marked' : '', attempt.perItem?.[n] ? `${attempt.perItem[n]} seconds spent` : ''].filter(Boolean);
    if (meta.length) text(meta.join(' • '), { size: 9, color: muted });
    y += 4;
    for (const line of it.linked_set?.header || []) text(line, { weight: 'bold' });
    const figures = it.figures?.length ? it.figures : (it.figure ? [it.figure] : []);
    const figuresFirst = figures.length && figures.every(f => /above/i.test(f.caption || ''));
    const addFigures = async () => {
      for (const f of figures) await figure(f.file, f.caption || 'Question figure');
    };
    if (figuresFirst) await addFigures();
    if (it.blocks?.length) {
      for (const block of it.blocks) {
        if (block.type === 'table') table(block);
        else text(block.text);
      }
    } else text(it.stem);
    if (!figuresFirst) await addFigures();
    ensure(42);
    text(it.choices.length ? 'Answer choices' : 'Answer choices: Not available for this item.', { weight: 'bold', size: 9, gap: 2 });
    if (it.choice_columns?.length) text('Columns: ' + it.choice_columns.join(' | '), { size: 9, color: muted, gap: 3 });
    for (const c of it.choices) text(`${c.letter}. ${choiceText(c)}`, { indent: 8, gap: 2 });
    y += 5;
    if (a.correct_discussion || a.incorrect_discussion || a.educational_objective || a.explanation_images?.length) {
      labeled(a.discussion_title || 'Explanation', a.correct_discussion);
      labeled('Incorrect options', a.incorrect_discussion);
      labeled('Educational objective', a.educational_objective);
      for (const im of a.explanation_images || []) await figure(im.file, im.title || 'Explanation figure');
    } else {
      text('Explanation: Not available for this item.', { size: 9, color: muted });
    }
    labeled(a.key_note_title || 'Answer key note', a.key_note);
    labeled('References', a.references?.filter(ref => ref?.url).map(ref => `${ref.label || 'Source'}: ${ref.url}`).join('\n'));
    labeled('Your note', attempt.notes?.[n]);
    y += 8;
  }
  const pages = pdf.getNumberOfPages();
  for (let n = 1; n <= pages; n++) {
    pdf.setPage(n);
    pdf.setDrawColor(rule);
    pdf.line(X, 754, X + W, 754);
    style(8, 'normal', muted);
    pdf.text('ValidMed  /  Completed practice exam', X, 770);
    pdf.text(`${n} / ${pages}`, X + W, 770, { align: 'right' });
  }
  return { blob: pdf.output('blob'), submittedDay: validDate ? submitted.toISOString().slice(0, 10) : '' };
}
