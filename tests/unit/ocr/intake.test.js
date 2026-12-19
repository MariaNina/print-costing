// SEC-03 / TC-066 / TC-067: image intake limits, checked before any decode.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { validateImageFile, pickImageFile, imageFromPaste, sniffType, readJpegSize, LIMITS, INTAKE_MESSAGES } from '../../../src/ocr/intake.js';

const sample = readFileSync(new URL('../../fixtures/ocr/sample-01.png', import.meta.url));
const file = (bytes, name = 'x.png', type = 'image/png') => new File([bytes], name, { type });

function pngHeader(w, h) {
  const b = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(b, 0);
  b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}
function jpegHeader(w, h, { exifBytes = 0 } = {}) {
  const app1 = Buffer.alloc(4 + exifBytes); app1[0] = 0xff; app1[1] = 0xe1; app1.writeUInt16BE(2 + exifBytes, 2);
  const sof = Buffer.from([0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, Buffer.from([0xff]), sof, Buffer.from([0xff, 0xd9])]);
}

describe('validateImageFile happy path', () => {
  it('accepts the PNG sample and reports its size from the header', async () => {
    expect(await validateImageFile(file(sample))).toEqual({ ok: true, type: 'image/png', width: 382, height: 293, size: sample.length });
  });
  it('accepts a JPEG and finds the frame header after an EXIF block', async () => {
    const r = await validateImageFile(file(jpegHeader(1920, 1080, { exifBytes: 5000 }), 'shot.jpg', 'image/jpeg'));
    expect(r).toMatchObject({ ok: true, type: 'image/jpeg', width: 1920, height: 1080 });
  });
  it('trusts magic bytes, not the name or MIME type', async () => {
    expect((await validateImageFile(file(sample, 'screenshot.txt', 'text/plain'))).ok).toBe(true);
  });
  it('accepts exactly 8000 px on a side', async () => {
    expect((await validateImageFile(file(pngHeader(8000, 4000)))).ok).toBe(true);
  });
});

describe('validateImageFile negative (SEC-03)', () => {
  const code = async (f) => (await validateImageFile(f)).code;
  it('fake PNG: .png name and image/png type but wrong magic bytes (TC-067)', async () => {
    const r = await validateImageFile(file(Buffer.from('not really a png at all'), 'fake.png'));
    expect(r).toEqual({ ok: false, code: 'WRONG_TYPE', message: INTAKE_MESSAGES.WRONG_TYPE });
    expect(r.message).toBe("That file isn't a PNG or JPG. Choose a screenshot image.");
  });
  it.each([
    ['GIF', Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1')],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><image href="http://example.invalid/x.png"/></svg>')],
    ['WebP', Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8 ', 'latin1')],
    ['BMP', Buffer.from('BM\x00\x00\x00\x00', 'latin1')],
    ['PDF', Buffer.from('%PDF-1.7\n')],
  ])('%s refused (TC-066)', async (_n, bytes) => { expect(await code(file(bytes))).toBe('WRONG_TYPE'); });
  it('16 MB file refused before reading', async () => {
    const big = { size: 16 * 1024 * 1024, arrayBuffer: () => { throw new Error('must not read'); } };
    expect(await code(big)).toBe('TOO_BIG');
    expect(LIMITS.maxBytes).toBe(15 * 1024 * 1024);
  });
  it('20,000 × 20,000 px PNG header refused (decompression bomb)', async () => {
    expect(await code(file(pngHeader(20000, 20000)))).toBe('TOO_LARGE_DIMENSIONS');
  });
  it('8001 px side or > 40 MP refused', async () => {
    expect(await code(file(pngHeader(8001, 100)))).toBe('TOO_LARGE_DIMENSIONS');
    expect(await code(file(pngHeader(7000, 6000)))).toBe('TOO_LARGE_DIMENSIONS');
  });
  it('JPEG bomb header refused', async () => {
    expect(await code(file(jpegHeader(30000, 30000), 'x.jpg', 'image/jpeg'))).toBe('TOO_LARGE_DIMENSIONS');
  });
  it('empty, missing, truncated', async () => {
    expect(await code(file(Buffer.alloc(0)))).toBe('EMPTY');
    expect(await code(null)).toBe('NO_FILE');
    expect(await code(file(sample.subarray(0, 10)))).toBe('BAD_HEADER');
    expect(await code(file(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), 'x.jpg'))).toBe('BAD_HEADER');
  });
  it('sniffType and readJpegSize edge cases', () => {
    expect(sniffType(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(readJpegSize(new Uint8Array([0xff, 0xd8, 0x00, 0x00]))).toBeNull();
  });
});

describe('picker / drop / paste', () => {
  const png = file(sample);
  it('one file from a picker list or a drop DataTransfer', () => {
    expect(pickImageFile([png])).toEqual({ ok: true, file: png });
    expect(pickImageFile({ files: [png], items: [] })).toEqual({ ok: true, file: png });
  });
  it('two files dropped → one at a time', () => {
    expect(pickImageFile([png, png]).code).toBe('TOO_MANY');
    expect(pickImageFile({ files: [png, png] }).code).toBe('TOO_MANY');
  });
  it('nothing → NO_FILE; a dropped link (text/uri-list) is never followed', () => {
    expect(pickImageFile([]).code).toBe('NO_FILE');
    expect(pickImageFile({ files: [], getData: () => 'http://example.invalid/a.png' }).code).toBe('NO_FILE');
  });
  const item = (kind, type, f = null) => ({ kind, type, getAsFile: () => f });
  it('paste uses the image file item', () => {
    const ev = { clipboardData: { items: [item('string', 'text/html'), item('file', 'image/png', png)] } };
    expect(imageFromPaste(ev)).toEqual({ ok: true, file: png });
  });
  it('pasted HTML with a remote <img> is ignored (no network)', () => {
    expect(imageFromPaste({ clipboardData: { items: [item('string', 'text/html'), item('string', 'text/plain')] } }).code).toBe('NO_FILE');
  });
  it('pasted GIF file → WRONG_TYPE; nothing pasted → NO_FILE', () => {
    expect(imageFromPaste({ clipboardData: { items: [item('file', 'image/gif', png)] } }).code).toBe('WRONG_TYPE');
    expect(imageFromPaste(null).code).toBe('NO_FILE');
  });
});
