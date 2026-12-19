import { describe, it, expect } from 'vitest';
import { copyText, buildCsv, csvText, csvNumber, exportFileName, dateStamp, dateTimeText } from '../../../src/export/index.js';
import { sample01, NOW } from '../../helpers/sample01.js';

const rows = (csv) => csv.replace(/^\uFEFF/, '').split('\r\n');

describe('Copy prices text (DESIGN_SPEC §11.5)', () => {
  it('sample-01: four headline prices, one per line, no hard cost', () => {
    const { vm } = sample01();
    expect(copyText(vm)).toBe([
      'Untitled quote',
      'Wholesale: ₱155.00 per piece',
      'Retail: ₱265.00 per piece',
      'Direct order (1 pc, incl. packaging): ₱280.00',
      'E-commerce listing (1 pc, incl. packaging and fees): ₱345.00',
    ].join('\n'));
    expect(copyText(vm)).not.toContain('306.82');
    expect(copyText(vm)).not.toContain('76.71');
  });

  it('uses the item name and "pcs" for larger orders', () => {
    const t = copyText(sample01({ name: ' Keychain set ', os: '3' }).vm).split('\n');
    expect(t[0]).toBe('Keychain set');
    expect(t[3]).toMatch(/^Direct order \(3 pcs, incl\. packaging\): ₱\d/);
    expect(t[4]).toMatch(/^E-commerce listing \(3 pcs, incl\. packaging and fees\): ₱\d/);
  });
});

describe('CSV export (REQ-039, SEC-001 SEC-06)', () => {
  it('UTF-8 BOM, CRLF line ends, ends with a line break', () => {
    const csv = buildCsv(sample01().vm, { now: NOW });
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csv.replace(/\r\n/g, '')).not.toMatch(/\n/);
  });

  it('sample-01: money columns are plain numbers without ₱ or commas', () => {
    const r = rows(buildCsv(sample01().vm, { now: NOW }));
    expect(r).toContain('"Wholesale","per piece",155.00,145.74,161.08,78.29,"Profit · piece",50.51,"2.0× markup (1.9× – 2.1×)"');
    expect(r).toContain('"Retail","per piece",265.00,230.12,291.48,188.29,"Profit · piece",71.05,"3.4× markup (3.0× – 3.8×)"');
    expect(r.find((x) => x.startsWith('"Direct order"'))).toMatch(/^"Direct order","order of 1",280\.00,240\.12,311\.48,188\.29,"Net profit · order",67\.25,/);
    expect(r.find((x) => x.startsWith('"E-commerce"'))).toMatch(/^"E-commerce","order of 1",345\.00,293\.38,397\.78,177\.92,"Net profit · order",51\.57,/);
    expect(r).toContain('"Total hard cost","",306.82,76.71');
    expect(r).toContain('"Filament","202.94 g × ₱0.699/g",141.86,35.46');
    expect(r).toContain('"Quantity per print",4');
    expect(r).toContain('"Grams",202.94');
    expect(r).toContain('"Print hours",8.42');
    expect(r).toContain('"Date","19 Dec 2026, 9:10 PM"');
    // Every numeric cell parses as a number: no ₱, no thousands commas.
    const priceRows = r.filter((x) => /^"(Wholesale|Retail|Direct order|E-commerce)"/.test(x));
    for (const x of priceRows) {
      const cells = x.split(',');
      for (const i of [2, 3, 4, 5]) expect(Number.isFinite(Number(cells[i]))).toBe(true);
    }
  });

  it('a loss stays a negative number (not text, no quote prefix)', () => {
    expect(csvNumber('-12.5')).toBe('-12.50');
    expect(csvNumber('1250')).toBe('1250.00');
    expect(csvNumber(null)).toBe('');
    expect(csvNumber('₱5')).toBe('');
  });

  it.each([
    ['=1+1', '"\'=1+1"'],
    ['+SUM(A1)', '"\'+SUM(A1)"'],
    ['-2+3', '"\'-2+3"'],
    ['@cmd', '"\'@cmd"'],
    ['\tx', '"\'\tx"'],
    ['\rx', '"\'\rx"'],
    ['=HYPERLINK("http://example.invalid","x")', '"\'=HYPERLINK(""http://example.invalid"",""x"")"'],
    ['Say "hi", ok', '"Say ""hi"", ok"'],
    ['two\nlines', '"two\nlines"'],
    ['Keychain', '"Keychain"'],
  ])('text cell %j is quoted and formula-safe', (input, expected) => {
    expect(csvText(input)).toBe(expected);
  });

  it('item name and notes from the user are escaped in the file', () => {
    const r = rows(buildCsv(sample01({ name: '=HYPERLINK("http://example.invalid","x")', notes: '@SUM(1,2), "quoted"' }).vm, { now: NOW }));
    expect(r).toContain('"Item","\'=HYPERLINK(""http://example.invalid"",""x"")"');
    expect(r).toContain('"Notes","\'@SUM(1,2), ""quoted"""');
  });
});

describe('export file names (DESIGN_SPEC §11.5, SEC-06 #6)', () => {
  it('sukat3d-<slug>-YYYY-MM-DD in Philippine time', () => {
    expect(dateStamp(new Date(Date.UTC(2026, 11, 18, 16, 30)))).toBe('2026-12-19'); // 00:30 PHT
    expect(exportFileName('Keychain set', 'pdf', NOW)).toBe('sukat3d-keychain-set-2026-12-19.pdf');
    expect(exportFileName('', 'csv', NOW)).toBe('sukat3d-quote-2026-12-19.csv');
    expect(exportFileName('🐉🐉', 'csv', NOW)).toBe('sukat3d-quote-2026-12-19.csv');
    expect(exportFileName('Señora’s Dragon  (v2)', 'pdf', NOW)).toBe('sukat3d-senora-s-dragon-v2-2026-12-19.pdf');
    expect(exportFileName('../../CON', 'pdf', NOW)).toBe('sukat3d-con-2026-12-19.pdf');
  });

  it('slug is at most 40 characters and never ends with "-"', () => {
    const name = exportFileName('A very long item name that goes on and on - forever and ever', 'pdf', NOW);
    const slug = name.replace(/^sukat3d-/, '').replace(/-2026-12-19\.pdf$/, '');
    expect(slug.length).toBeLessThanOrEqual(40);
    expect(slug).toBe('a-very-long-item-name-that-goes-on-and-o');
    expect(exportFileName('x'.repeat(39) + ' y', 'csv', NOW)).toBe(`sukat3d-${'x'.repeat(39)}-2026-12-19.csv`);
  });

  it('date and time text like History', () => {
    expect(dateTimeText(NOW)).toBe('19 Dec 2026, 9:10 PM');
    expect(dateTimeText(new Date(Date.UTC(2026, 11, 18, 1, 5)))).toBe('18 Dec 2026, 9:05 AM');
  });
});
