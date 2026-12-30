import { describe, it, expect, vi, beforeEach } from 'vitest';

const fire = vi.fn();
vi.mock('sweetalert2/dist/sweetalert2.esm.js', () => ({ default: { mixin: () => ({ fire }) } }));
vi.mock('sweetalert2/dist/sweetalert2.css', () => ({}));

const { promptUpdate, UPDATE_TEXT, waitForNoPopup } = await import('../../../src/ui/components/update-prompt.js');

describe('update prompt (DEF-002)', () => {
  beforeEach(() => {
    fire.mockReset();
    globalThis.window = { matchMedia: () => ({ matches: false }) };
  });

  it('is a toast with no timer, plain-text title and Reload / Later buttons', async () => {
    fire.mockResolvedValue({ isConfirmed: true });
    expect(await promptUpdate()).toBe(true);
    const o = fire.mock.calls[0][0];
    expect(o.toast).toBe(true);
    expect(o.timer).toBeUndefined();
    expect(o.titleText).toBe('A new version is ready. Reload now?');
    expect(o).not.toHaveProperty('title');
    expect(o.confirmButtonText).toBe(UPDATE_TEXT.reload);
    expect(o.cancelButtonText).toBe(UPDATE_TEXT.later);
  });

  it('Later → false; closed some other way → null', async () => {
    fire.mockResolvedValueOnce({ isDismissed: true, dismiss: 'cancel' });
    expect(await promptUpdate()).toBe(false);
    fire.mockResolvedValueOnce({ isDismissed: true, dismiss: 'close' });
    expect(await promptUpdate()).toBeNull();
  });

  it('waits until no other popup is open before showing (never replaces a dialog)', async () => {
    const seen = [true, true, false];
    const wait = vi.fn(async () => {});
    await waitForNoPopup({ isVisible: () => seen.shift(), wait, pollMs: 5 });
    expect(wait).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(5);
  });
});
