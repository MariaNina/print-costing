// SEC-01 (3) / SEC-17 / REQ-042: tesseract.js only ever loads files from the app's own origin.
import { describe, it, expect } from 'vitest';
import { tesseractOptions, createOcrClient } from '../../../src/ocr/ocr-client.js';
import * as ocr from '../../../src/ocr/index.js';

describe('tesseract options', () => {
  it('worker, core and model come from the site base path, no blob worker, no CDN', () => {
    const o = tesseractOptions('/print-costing/');
    expect(o).toEqual({
      workerPath: '/print-costing/ocr/worker.min.js', corePath: '/print-costing/ocr/core', langPath: '/print-costing/ocr/lang',
      workerBlobURL: false, gzip: true, cacheMethod: 'none',
    });
    expect(JSON.stringify(o)).not.toMatch(/https?:\/\//);
    expect(tesseractOptions('./').workerPath).toBe('./ocr/worker.min.js');
  });
});

describe('readScreenshot never throws for a bad file', () => {
  it('returns a blank "rejected" extraction with the intake message, before any OCR', async () => {
    const client = createOcrClient({ baseUrl: '/print-costing/' });
    const r = await client.readScreenshot(new File([new Uint8Array([1, 2, 3])], 'x.png', { type: 'image/png' }));
    expect(r.status).toBe('rejected');
    expect(r.error).toBe('WRONG_TYPE');
    expect(r.message).toBe(ocr.INTAKE_MESSAGES.WRONG_TYPE);
    expect(Object.values(r.fields).every((f) => f.value === null)).toBe(true);
    await client.terminate();
  });
  it('public entry exports the module API', () => {
    for (const k of ['createOcrClient', 'validateImageFile', 'pickImageFile', 'imageFromPaste', 'checkConsistency', 'extractFromTexts', 'blankExtraction', 'parseTime']) {
      expect(typeof ocr[k], k).toBe('function');
    }
  });
});
