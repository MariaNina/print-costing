// PR #7 review fixes in src/ui/screens/new-quote.js readFile(): busy flag before the first await
// (no double read), try/finally around readScreenshot, and no jump to Review when the user left
// step 1 while it was reading. Node env: the OCR client, SweetAlert2 and window are stubbed.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const fire = vi.fn(async () => ({ isConfirmed: false }));
vi.mock('sweetalert2/dist/sweetalert2.esm.js', () => ({ default: { mixin: () => ({ fire }) } }));
vi.mock('sweetalert2/dist/sweetalert2.css', () => ({}));

const ocr = { readScreenshot: vi.fn(), warmUp: vi.fn() };
const validateImageFile = vi.fn();
vi.mock('../../../src/ocr/index.js', () => ({
  createOcrClient: () => ocr,
  validateImageFile: (...a) => validateImageFile(...a),
  pickImageFile: vi.fn(),
  imageFromPaste: vi.fn(),
  INTAKE_MESSAGES: {},
}));

const { readFile } = await import('../../../src/ui/screens/new-quote.js');
const { quoteSession } = await import('../../../src/app/quote-session.js');

const deferred = () => { let resolve, reject; const p = new Promise((a, b) => { resolve = a; reject = b; }); return { p, resolve, reject }; };
const file = (name = 'shot.png') => ({ name });
const okCheck = { ok: true, type: 'image/png', width: 800, height: 600 };
const extraction = { status: 'ok', slots: [{ slot: 1, grams: { value: 10, confidence: 'high' } }], totalGrams: { value: 10, confidence: 'high' }, plates: [{ plate: 1, time: { value: '1h', seconds: 3600, confidence: 'high' } }], totalTime: { value: '1h', seconds: 3600, confidence: 'high' } };

let created;
let revoked;
beforeEach(() => {
  quoteSession.clear();
  vi.restoreAllMocks();
  fire.mockClear();
  ocr.readScreenshot.mockReset();
  validateImageFile.mockReset();
  created = 0;
  revoked = [];
  globalThis.window = { location: { hash: '#/new' }, matchMedia: () => ({ matches: false }) };
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++created}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => { revoked.push(u); });
});

describe('readFile (PR #7 review)', () => {
  it('two quick drops start one read only, and make one object URL', async () => {
    const check = deferred();
    validateImageFile.mockReturnValue(check.p);
    ocr.readScreenshot.mockResolvedValue(extraction);
    const a = readFile(file('a.png'));
    const b = readFile(file('b.png')); // arrives while the first is still being checked
    check.resolve(okCheck);
    await Promise.all([a, b]);
    expect(validateImageFile).toHaveBeenCalledTimes(1);
    expect(ocr.readScreenshot).toHaveBeenCalledTimes(1);
    expect(created).toBe(1);
    expect(window.location.hash).toBe('#/review');
  });

  it('a rejected readScreenshot never leaves "Reading…" stuck', async () => {
    validateImageFile.mockResolvedValue(okCheck);
    ocr.readScreenshot.mockRejectedValueOnce(new Error('worker crashed'));
    await readFile(file());
    // Treated as a failed read: blank form to type into, and the next file can be read.
    expect(quoteSession.form.banner).toBe('failed');
    expect(window.location.hash).toBe('#/review');
    window.location.hash = '#/new';
    ocr.readScreenshot.mockResolvedValueOnce(extraction);
    await readFile(file('again.png'));
    expect(ocr.readScreenshot).toHaveBeenCalledTimes(2);
    expect(quoteSession.form.banner).toBeNull();
  });

  it('a failed validation also releases the busy flag', async () => {
    validateImageFile.mockRejectedValueOnce(new Error('decode failed'));
    await expect(readFile(file())).rejects.toThrow('decode failed');
    validateImageFile.mockResolvedValueOnce(okCheck);
    ocr.readScreenshot.mockResolvedValueOnce(extraction);
    await readFile(file());
    expect(ocr.readScreenshot).toHaveBeenCalledTimes(1);
  });

  it('if the user left step 1 while reading: stay there and offer Review in a toast', async () => {
    validateImageFile.mockResolvedValue(okCheck);
    const read = deferred();
    ocr.readScreenshot.mockReturnValue(read.p);
    const p = readFile(file());
    await vi.waitFor(() => expect(ocr.readScreenshot).toHaveBeenCalled());
    window.location.hash = '#/settings';
    fire.mockResolvedValueOnce({ isConfirmed: true });
    read.resolve(extraction);
    await p;
    expect(quoteSession.form).not.toBeNull();
    const opts = fire.mock.calls.at(-1)[0];
    expect(opts).toMatchObject({ toast: true, showConfirmButton: true, confirmButtonText: 'Review', titleText: 'Screenshot read' });
    expect(opts).not.toHaveProperty('title');
    // Pressing "Review" on the toast goes there.
    await vi.waitFor(() => expect(window.location.hash).toBe('#/review'));
  });

  it('without pressing Review the user stays where they are', async () => {
    validateImageFile.mockResolvedValue(okCheck);
    const read = deferred();
    ocr.readScreenshot.mockReturnValue(read.p);
    const p = readFile(file());
    await vi.waitFor(() => expect(ocr.readScreenshot).toHaveBeenCalled());
    window.location.hash = '#/history';
    read.resolve(extraction);
    await p;
    await Promise.resolve();
    expect(window.location.hash).toBe('#/history');
  });

  it('cancelled reads revoke their object URL', async () => {
    validateImageFile.mockResolvedValue(okCheck);
    ocr.readScreenshot.mockResolvedValueOnce({ status: 'cancelled' });
    await readFile(file());
    expect(revoked).toEqual(['blob:test/1']);
  });
});
