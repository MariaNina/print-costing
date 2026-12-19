import { describe, it, expect } from 'vitest';
import { jsPDF } from 'jspdf';
import { buildQuotePdf } from '../../../src/export/pdf.js';
import { pdfSafe, pdfPeso } from '../../../src/export/pdf-text.js';
import { sample01, NOW } from '../../helpers/sample01.js';

/** Builds the PDF while recording every string drawn with doc.text(). */
function build(vm) {
  const drawn = [];
  const doc = buildQuotePdf(vm, {
    now: NOW,
    createDoc: (o) => {
      const d = new jsPDF(o);
      const text = d.text.bind(d);
      d.text = (t, ...rest) => { drawn.push(...[].concat(t)); return text(t, ...rest); };
      return d;
    },
  });
  const raw = new TextDecoder('latin1').decode(doc.output('arraybuffer'));
  return { doc, drawn, raw };
}

describe('PDF export (UX-002 Result layout, FE-004)', () => {
  it('sample-01: hard cost, the four headline prices and the branded header', () => {
    const { drawn, doc } = build(sample01().vm);
    for (const s of ['₱306.82', '₱76.71', '₱155.00', '₱265.00', '₱280.00', '₱345.00']) expect(drawn).toContain(s);
    expect(drawn).toContain('Sukat3D');
    expect(drawn).toContain('PRINT QUOTE');
    expect(drawn).toContain('19 Dec 2026, 9:10 PM');
    expect(drawn).toContain('Untitled quote');
    expect(drawn).toContain('Main price');
    expect(drawn).toContain('Range ₱145.74 – ₱161.08');
    expect(drawn).toContain('RETAIL · PER PIECE');
    expect(drawn).toContain('Total hard cost');
    expect(drawn).toContain('₱188.29');
    expect(drawn).toContain('51.57%');
    expect(drawn).toContain('Page 1 of 1');
    expect(doc.getNumberOfPages()).toBe(1);
  });

  it('is a real PDF with the font embedded and no links, scripts or images (SEC-06 #4)', () => {
    const { raw } = build(sample01({ name: 'Keychain' }).vm);
    expect(raw.startsWith('%PDF-')).toBe(true);
    expect(raw).toContain('/FontFile2');
    expect(raw).toMatch(/\/Title \(.*\)/);
    expect(raw).not.toMatch(/\/JavaScript|\/JS\b|\/URI|\/Launch|\/Subtype \/Image/);
  });

  it('long notes are printed in full and continue on a second page', () => {
    const notes = 'Customer wants it by Friday. '.repeat(70).trim();
    const { drawn, doc } = build(sample01({ name: 'Order', notes }).vm);
    expect(doc.getNumberOfPages()).toBe(2);
    expect(drawn).toContain('Page 2 of 2');
    const printed = drawn.join(' ');
    expect(printed.match(/Friday/g)).toHaveLength(70);
  });

  it('user text is drawn as plain text; characters the font lacks become "?"', () => {
    const { drawn } = build(sample01({ name: '<img src=x onerror=alert(1)> 🐉' }).vm);
    expect(drawn).toContain('<img src=x onerror=alert(1)> ?');
  });
});

describe('pdf text helpers', () => {
  it('pdfSafe keeps Latin, ₱ and punctuation, drops control characters', () => {
    expect(pdfSafe('Señora’s “set” – ₱5 × 2 · ok…')).toBe('Señora’s “set” – ₱5 × 2 · ok…');
    expect(pdfSafe('a\tb\u0007c\r\nd')).toBe('a bc\nd');
    expect(pdfSafe('龍 😀')).toBe('? ?');
    expect(pdfSafe(null)).toBe('');
  });

  it('pdfPeso formats like the screen', () => {
    expect(pdfPeso('1250')).toBe('₱1,250.00');
    expect(pdfPeso('-12.5')).toBe('−₱12.50');
    expect(pdfPeso(null)).toBe('—');
  });
});
