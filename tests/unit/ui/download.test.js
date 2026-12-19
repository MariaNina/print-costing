import { describe, it, expect, vi } from 'vitest';
import { copyToClipboard, downloadBlob } from '../../../src/ui/download.js';

/** Minimal document stand-in for the textarea fallback and the <a download> link. */
function fakeDoc({ execOk = true } = {}) {
  const made = [];
  const doc = {
    made,
    activeElement: { focus: vi.fn() },
    body: { append: vi.fn() },
    createElement: (tag) => {
      const el = { tag, style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, select: vi.fn(), remove: vi.fn(), click: vi.fn() };
      made.push(el);
      return el;
    },
    execCommand: vi.fn(() => { if (execOk === 'throw') throw new Error('no'); return execOk; }),
  };
  return doc;
}

describe('copyToClipboard (Copy prices)', () => {
  it('uses the async Clipboard API when available', async () => {
    const writeText = vi.fn(async () => {});
    const doc = fakeDoc();
    expect(await copyToClipboard('hi', { nav: { clipboard: { writeText } }, doc })).toBe(true);
    expect(writeText).toHaveBeenCalledWith('hi');
    expect(doc.execCommand).not.toHaveBeenCalled();
  });

  it('falls back to execCommand("copy") when the API is missing or refused', async () => {
    const doc = fakeDoc();
    expect(await copyToClipboard('a', { nav: {}, doc })).toBe(true);
    expect(doc.made[0]).toMatchObject({ tag: 'textarea', value: 'a' });
    expect(doc.made[0].remove).toHaveBeenCalled();
    expect(doc.activeElement.focus).toHaveBeenCalled();
    const denied = { clipboard: { writeText: vi.fn(async () => { throw new Error('NotAllowedError'); }) } };
    expect(await copyToClipboard('b', { nav: denied, doc: fakeDoc() })).toBe(true);
  });

  it('reports false when nothing works (the screen then shows the text to copy)', async () => {
    expect(await copyToClipboard('c', { nav: {}, doc: fakeDoc({ execOk: false }) })).toBe(false);
    expect(await copyToClipboard('c', { nav: {}, doc: fakeDoc({ execOk: 'throw' }) })).toBe(false);
  });
});

describe('downloadBlob', () => {
  it('clicks a temporary download link and revokes the URL later', () => {
    vi.useFakeTimers();
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const doc = fakeDoc();
    downloadBlob(new Blob(['x']), 'sukat3d-quote-2026-12-19.csv', doc);
    const a = doc.made[0];
    expect(a).toMatchObject({ tag: 'a', href: 'blob:x', download: 'sukat3d-quote-2026-12-19.csv' });
    expect(a.click).toHaveBeenCalled();
    expect(a.remove).toHaveBeenCalled();
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    expect(revoke).toHaveBeenCalledWith('blob:x');
    create.mockRestore();
    revoke.mockRestore();
    vi.useRealTimers();
  });
});
