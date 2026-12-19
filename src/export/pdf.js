// PDF export (REQ-039, FE-004): the Result screen as a branded A4 page (UX-002 §11.5 layout:
// header with the Sukat3D logo, item name and details, four stats, the four price cards with the
// highlighted one in brand teal, the hard-cost table, notes, footer). Loaded on demand with
// import('…/export/pdf.js') so jsPDF and the font are not in the first load.
// SEC-001 SEC-06 #4: only doc.text() and vector shapes with plain strings — no doc.html(), no
// links, no JavaScript actions, no images.
import { jsPDF } from 'jspdf';
import { INTER_REGULAR, INTER_SEMIBOLD } from './fonts/inter-pdf.js';
import { pdfSafe, pdfPeso, isLossValue } from './pdf-text.js';
import { dateTimeText } from './filename.js';

const C = {
  primary: [15, 118, 110], // #0F766E
  tint: [240, 253, 250], // #F0FDFA
  text: [15, 23, 42], // #0F172A
  muted: [87, 93, 106], // base-content/70
  border: [226, 232, 240], // #E2E8F0
  head: [248, 250, 252], // #F8FAFC
  error: [185, 28, 28], // #B91C1C
  white: [255, 255, 255],
};
const PAGE = { w: 595.28, h: 841.89, m: 40 };
const FOOTER_H = 44;

/**
 * @param {object} vm Result view model (src/export/index.js)
 * @param {{ now: Date, createDoc?: (opts: object) => jsPDF }} opts createDoc is for tests
 * @returns {jsPDF}
 */
export function buildQuotePdf(vm, { now, createDoc = (o) => new jsPDF(o) }) {
  const doc = createDoc({ unit: 'pt', format: 'a4', orientation: 'portrait', compress: true });
  doc.addFileToVFS('Inter-Regular.ttf', INTER_REGULAR);
  doc.addFont('Inter-Regular.ttf', 'Inter', 'normal');
  doc.addFileToVFS('Inter-SemiBold.ttf', INTER_SEMIBOLD);
  doc.addFont('Inter-SemiBold.ttf', 'Inter', 'bold');
  doc.setProperties({ title: pdfSafe(`Quote \u2013 ${vm.title}`), subject: 'Print quote', creator: 'Sukat3D print-costing' });
  doc.setLineHeightFactor(1.25);

  const W = PAGE.w - 2 * PAGE.m;
  const left = PAGE.m;
  const right = PAGE.w - PAGE.m;
  let y = PAGE.m;

  const font = (size, weight = 'normal', color = C.text) => {
    doc.setFont('Inter', weight);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const lineH = (size) => size * 1.25;
  const wrap = (text, width) => doc.splitTextToSize(pdfSafe(text), width);
  const text = (str, x, yy, o) => doc.text(pdfSafe(str), x, yy, { baseline: 'top', ...o });
  const lines = (arr, x, yy, size) => { arr.forEach((l, i) => doc.text(l, x, yy + i * lineH(size), { baseline: 'top' })); return arr.length * lineH(size); };
  const need = (h) => {
    if (y + h <= PAGE.h - FOOTER_H - 8) return;
    doc.addPage();
    y = PAGE.m;
  };

  // Header: logo + wordmark, "Quote" and the date on the right, teal rule.
  logo(doc, left, y, 26);
  font(16, 'bold', C.primary);
  text('Sukat3D', left + 34, y + 4);
  font(8, 'bold', C.muted);
  text('PRINT QUOTE', right, y + 2, { align: 'right' });
  font(9, 'normal', C.muted);
  text(dateTimeText(now), right, y + 14, { align: 'right' });
  y += 36;
  doc.setDrawColor(...C.primary);
  doc.setLineWidth(1.5);
  doc.line(left, y, right, y);
  y += 16;

  // Item name (full text, wrapped), details line, notes.
  font(20, 'bold');
  y += lines(wrap(vm.title, W), left, y, 20) + 2;
  font(9.5, 'normal', C.muted);
  y += lines(wrap(vm.meta, W), left, y, 9.5) + 10;
  // Notes: the full text, wrapped (DESIGN_SPEC §8); long notes continue on the next page.
  if (vm.notes) {
    font(9, 'bold');
    text('Notes', left, y);
    y += lineH(9) + 1;
    font(9.5);
    for (const l of wrap(vm.notes, W)) {
      need(lineH(9.5));
      doc.text(l, left, y, { baseline: 'top' });
      y += lineH(9.5);
    }
    y += 10;
  }

  // Stats: batch hard cost, per piece, grams, print hours.
  const gap = 8;
  const sw = (W - gap * 3) / 4;
  need(44);
  vm.stats.forEach(([label, value], i) => {
    const x = left + i * (sw + gap);
    doc.setDrawColor(...C.border);
    doc.setLineWidth(0.75);
    doc.roundedRect(x, y, sw, 40, 6, 6, 'S');
    font(8, 'normal', C.muted);
    text(label, x + 9, y + 7);
    font(12.5, 'bold');
    text(value, x + 9, y + 20);
  });
  y += 40 + 18;

  // Price cards, 2 × 2 in reading order (Wholesale, Retail / Direct, E-commerce).
  font(11, 'bold');
  need(20);
  text('Prices', left, y);
  y += 18;
  const cw = (W - 10) / 2;
  for (let r = 0; r < vm.cards.length; r += 2) {
    const pair = vm.cards.slice(r, r + 2);
    const laid = pair.map((c) => layoutCard(c, cw));
    const ch = Math.max(...laid.map((l) => l.h));
    need(ch + 10);
    pair.forEach((c, i) => drawCard(c, laid[i], left + i * (cw + 10), y, cw, ch));
    y += ch + 10;
  }
  y += 8;

  // Hard cost table (kept on one page when it fits).
  const colPiece = right - 8;
  const colBatch = right - 100;
  const basisW = colBatch - 90 - left - 8;
  font(8.5);
  const rowH = (l) => 6 + lineH(9.5) + wrap(l.basis, basisW + 90).length * lineH(8.5) + 5;
  need(18 + 20 + vm.lines.reduce((a, l) => a + rowH(l), 0) + 28);
  font(11, 'bold');
  text('Hard cost', left, y);
  y += 18;
  doc.setFillColor(...C.head);
  doc.rect(left, y, W, 20, 'F');
  font(9, 'bold');
  text('Cost', left + 8, y + 6);
  text('Batch', colBatch, y + 6, { align: 'right' });
  text('Per piece', colPiece, y + 6, { align: 'right' });
  y += 20;
  for (const l of vm.lines) {
    font(8.5, 'normal', C.muted);
    const basis = wrap(l.basis, basisW + 90);
    const h = rowH(l);
    need(h);
    font(9.5);
    text(l.label, left + 8, y + 6);
    text(pdfPeso(l.batch), colBatch, y + 6, { align: 'right' });
    text(pdfPeso(l.piece), colPiece, y + 6, { align: 'right' });
    font(8.5, 'normal', C.muted);
    lines(basis, left + 8, y + 6 + lineH(9.5), 8.5);
    y += h;
    doc.setDrawColor(...C.border);
    doc.setLineWidth(0.75);
    doc.line(left, y, right, y);
  }
  need(30);
  doc.setDrawColor(...C.text);
  doc.setLineWidth(1.2);
  doc.line(left, y, right, y);
  font(10, 'bold');
  text('Total hard cost', left + 8, y + 8);
  text(pdfPeso(vm.total.batch), colBatch, y + 8, { align: 'right' });
  text(pdfPeso(vm.total.piece), colPiece, y + 8, { align: 'right' });
  y += 28;
  font(7.5, 'normal', C.muted);
  const foot = wrap(vm.footnote, W);
  need(foot.length * lineH(7.5));
  y += lines(foot, left, y, 7.5) + 14;

  // Footer on every page.
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    const fy = PAGE.h - FOOTER_H + 10;
    doc.setDrawColor(...C.border);
    doc.setLineWidth(0.75);
    doc.line(left, fy - 8, right, fy - 8);
    font(7.5, 'normal', C.muted);
    text('Sukat3D \u00b7 Prices in Philippine pesos (\u20b1)', left, fy);
    text(`Page ${p} of ${pages}`, right, fy, { align: 'right' });
    text(`Generated ${dateTimeText(now)} \u00b7 costing engine ${vm.engineVersion}`, left, fy + 11);
  }
  doc.setPage(1);
  return doc;

  function layoutCard(c, w) {
    const inner = w - 24;
    font(8.5, 'normal', C.muted);
    const basis = wrap(c.basis, inner);
    font(7.5, 'normal', C.muted);
    const pb = c.profitBasis ? wrap(c.profitBasis, inner) : [];
    const h = 12 + 12 + 30 + lineH(8.5) + basis.length * lineH(8.5) + 10 + 30 + pb.length * lineH(7.5) + 12;
    return { basis, pb, h };
  }

  function drawCard(c, l, x, yy, w, h) {
    if (c.highlighted) {
      doc.setFillColor(...C.tint);
      doc.setDrawColor(...C.primary);
      doc.setLineWidth(1.6);
      doc.roundedRect(x, yy, w, h, 8, 8, 'FD');
    } else {
      doc.setDrawColor(...C.border);
      doc.setLineWidth(0.75);
      doc.roundedRect(x, yy, w, h, 8, 8, 'S');
    }
    const ix = x + 12;
    let cy = yy + 12;
    font(7.5, 'bold', C.muted);
    text(`${c.title} \u00b7 ${c.unit}`.toUpperCase(), ix, cy);
    if (c.badge) {
      font(7.5, 'bold', C.white);
      const bw = doc.getTextWidth(pdfSafe(c.badge)) + 12;
      doc.setFillColor(...C.primary);
      doc.roundedRect(x + w - 12 - bw, cy - 3, bw, 13, 6.5, 6.5, 'F');
      text(c.badge, x + w - 12 - bw / 2, cy, { align: 'center' });
    }
    cy += 12;
    font(c.headline.length > 10 ? 20 : 24, 'bold', c.highlighted ? C.primary : C.text);
    text(c.headline, ix, cy);
    cy += 30;
    font(8.5, 'normal', C.muted);
    text(c.range, ix, cy);
    cy += lineH(8.5);
    cy += lines(l.basis, ix, cy, 8.5) + 6;
    doc.setDrawColor(...C.border);
    doc.setLineWidth(0.75);
    doc.line(ix, cy, x + w - 12, cy);
    cy += 6;
    const half = (w - 24) / 2;
    font(8, 'normal', C.muted);
    text(c.profitLabel, ix, cy);
    text('Margin', ix + half, cy);
    const loss = isLossValue(c.profit);
    font(10.5, 'bold', loss ? C.error : C.text);
    text(`${pdfPeso(c.profit)}${loss ? ' Loss' : ''}`, ix, cy + 11);
    font(10.5, 'bold');
    text(c.margin, ix + half, cy + 11);
    cy += 28;
    if (l.pb.length) {
      font(7.5, 'normal', C.muted);
      lines(l.pb, ix, cy, 7.5);
    }
  }
}

/** The Sukat3D sliced-cube mark (index.html header SVG, viewBox 36) as vector lines. */
function logo(doc, x, y, size) {
  const k = size / 36;
  const P = (px, py) => [x + px * k, y + py * k];
  const path = (pts) => { for (let i = 0; i < pts.length - 1; i++) doc.line(...P(...pts[i]), ...P(...pts[i + 1])); };
  doc.setDrawColor(...C.primary);
  doc.setLineCap('round');
  doc.setLineJoin('round');
  doc.setLineWidth(2.2 * k);
  path([[18, 4], [31, 11.5], [31, 24.5], [18, 32], [5, 24.5], [5, 11.5], [18, 4]]);
  path([[5, 11.5], [18, 19], [31, 11.5]]);
  path([[18, 19], [18, 32]]);
  doc.setLineWidth(1.6 * k);
  path([[8.5, 19.2], [11, 20.6]]);
  path([[8.5, 23.2], [11, 24.6]]);
  path([[25, 20.6], [27.5, 19.2]]);
  path([[25, 24.6], [27.5, 23.2]]);
}

/** PDF as a Blob for download. */
export function quotePdfBlob(vm, opts) {
  return buildQuotePdf(vm, opts).output('blob');
}
