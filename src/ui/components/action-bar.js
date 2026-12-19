// Sticky bottom action bar (DESIGN_SPEC §6.7, §11.1): Back left, primary right; on phones the
// primary grows and a hint/blocking message moves to its own line above the buttons.
import { h, icon } from '../dom.js';

/**
 * @param {HTMLElement|null} bar the #bar footer
 * @param {{ left?: Node[], right?: Node[], withMessage?: boolean }} parts
 * @returns {{ setMessage: (msg: {blocking: boolean, text: string}|null) => void }}
 */
export function setActionBar(bar, { left = [], right = [], withMessage = false } = {}) {
  if (!bar) return { setMessage() {} };
  const msg = withMessage ? h('span', { class: 'text-sm min-w-0', testid: 'bar-msg', attrs: { 'aria-live': 'polite' } }) : null;
  const rightBox = h('div', 'ml-auto flex flex-1 sm:flex-none flex-wrap items-center justify-end gap-2 min-w-0', msg, ...right);
  bar.replaceChildren(h('div', 'wrap py-2 sm:py-3 flex flex-wrap items-center gap-2', ...left, rightBox));
  bar.hidden = left.length === 0 && right.length === 0;
  return {
    setMessage(m) {
      if (!msg) return;
      msg.classList.toggle('max-sm:basis-full', Boolean(m));
      msg.classList.toggle('max-sm:order-first', Boolean(m));
      if (!m) { msg.replaceChildren(); return; }
      msg.replaceChildren(h('span', `flex items-center gap-1 ${m.blocking ? 'text-error' : 'text-base-content/70'}`,
        m.blocking ? icon('err') : null, h('span', { text: m.text })));
    },
  };
}

/** Button helper: btn classes + data-testid + click handler. */
export function button(label, { cls = 'btn btn-outline', testid, onClick, type = 'button', attrs } = {}) {
  return h('button', { class: cls, type, testid, attrs, on: onClick ? { click: onClick } : undefined }, label);
}
