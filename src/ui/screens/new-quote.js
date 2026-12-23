// Step 1 — New quote (UX-002 §11.2, REQ-004/042/045): drop zone, Ctrl+V paste, Browse,
// "Type values instead"; Reading state while OCR runs in workers (the page stays usable).
import { createOcrClient, validateImageFile, pickImageFile, imageFromPaste, INTAKE_MESSAGES } from '../../ocr/index.js';
import { quoteSession } from '../../app/quote-session.js';
import { log } from '../../log/index.js';
import { h, icon, heading } from '../dom.js';
import { setActionBar, button } from '../components/action-bar.js';
import { toast, Popup } from '../components/toasts.js';

const PHASES = ['Preparing the image…', 'Reading the filament table…', 'Reading the time estimate…'];

let ocr = null;
let warmed = false;
/** Current read: { controller, name, url, step } or null. */
let reading = null;
/** True while a file is being checked, before `reading` is set (stops a second drop/paste racing in). */
let starting = false;
let rerender = () => {};

const busy = () => Boolean(reading) || starting;

const onStep1 = () => /^#\/new$/.test(window.location.hash) || window.location.hash === '';
const go = (path) => { window.location.hash = `#/${path}`; };

function client() {
  ocr ??= createOcrClient({
    log: (level, message, data) => {
      const fn = log[String(level).toLowerCase()] ?? log.info;
      fn('ocr', message, data);
    },
  });
  return ocr;
}

function refuse(message) {
  log.warn('ocr', 'Screenshot refused', { message });
  Popup.fire({ icon: 'error', titleText: "That file can't be used", text: message });
}

/** Starts reading one image file (from Browse, drop or paste). */
export async function readFile(file) {
  if (busy()) return;
  starting = true;
  let check;
  try {
    check = await validateImageFile(file);
  } finally {
    starting = false;
  }
  if (!check.ok) { refuse(check.message); return; }
  const name = file.name || `pasted-screenshot.${check.type === 'image/png' ? 'png' : 'jpg'}`;
  const url = URL.createObjectURL(file);
  const controller = new AbortController();
  reading = { controller, name, url, step: 1 };
  log.info('ocr', 'Reading screenshot', { type: check.type, width: check.width, height: check.height });
  if (onStep1()) rerender();
  else go('new');

  let ex;
  let mine;
  try {
    ex = await client().readScreenshot(file, {
      signal: controller.signal,
      onProgress: (p) => {
        if (!reading || reading.controller !== controller) return;
        reading.step = Math.min(3, Math.max(1, p.step));
        updateProgress();
      },
    });
  } catch (e) {
    // readScreenshot should answer with status 'error', but never leave step 1 on "Reading…".
    log.error('ocr', 'Screenshot reading failed', { message: e?.message ?? String(e) });
    ex = { status: 'error', message: 'The screenshot could not be read.' };
  } finally {
    mine = reading?.controller === controller;
    if (mine) reading = null;
  }
  if (!mine) { URL.revokeObjectURL(url); return; }

  if (ex.status === 'cancelled') {
    URL.revokeObjectURL(url);
    toast('Reading cancelled', { icon: 'info' });
    if (onStep1()) rerender();
    return;
  }
  if (ex.status === 'rejected') {
    URL.revokeObjectURL(url);
    refuse(ex.message);
    if (onStep1()) rerender();
    return;
  }
  quoteSession.startFromExtraction(ex, { name, url });
  const done = ex.status === 'ok' ? ['Screenshot read', 'success', undefined]
    : ex.status === 'partial' ? ['Screenshot read', 'warning', 'Some values need typing.']
      : ["Couldn't read this screenshot", 'error', 'Type the values.'];
  if (onStep1()) {
    toast(done[0], { icon: done[1], text: done[2] });
    go('review');
    return;
  }
  // The user moved on (Settings, History…) while it was reading: don't pull them away (PR #7 review).
  rerender();
  reviewToast(done[0], { icon: done[1], text: done[2] });
}

/** Toast with a "Review" button, for a read that finished while the user was on another screen. */
function reviewToast(title, { icon, text }) {
  const phone = window.matchMedia('(max-width: 767px)').matches;
  return Popup.fire({
    toast: true,
    position: phone ? 'top' : 'top-end',
    timer: 8000,
    icon,
    titleText: title,
    text: text ? `${text} Open Review to check it.` : 'Open Review to check it.',
    showConfirmButton: true,
    confirmButtonText: 'Review',
  }).then((r) => { if (r.isConfirmed) go('review'); });
}

function cancelRead() {
  reading?.controller.abort();
}

function typeValues() {
  if (reading) { reading.controller.abort(); }
  quoteSession.startManual();
  log.info('quote', 'Typing values by hand');
  go('review');
}

let progressEls = null;
function updateProgress() {
  if (!progressEls || !reading) return;
  progressEls.text.textContent = `${reading.name} · step ${reading.step} of 3: ${PHASES[reading.step - 1]}`;
  progressEls.bar.value = reading.step;
}

/** Clipboard button: the async Clipboard API where allowed, else a hint to press Ctrl+V. */
async function pasteFromButton() {
  try {
    if (!navigator.clipboard?.read) throw new Error('no clipboard read');
    const items = await navigator.clipboard.read();
    for (const it of items) {
      const type = it.types.find((t) => t === 'image/png' || t === 'image/jpeg');
      if (type) {
        const blob = await it.getType(type);
        await readFile(new File([blob], `pasted-screenshot.${type === 'image/png' ? 'png' : 'jpg'}`, { type }));
        return;
      }
    }
    refuse(INTAKE_MESSAGES.NO_FILE);
  } catch {
    toast('Press Ctrl + V to paste', { icon: 'info', text: 'Copy the screenshot first, then paste it here.' });
  }
}

/** Page-wide paste and drop on step 1 (installed once). */
export function installNewQuoteHandlers(doc = document) {
  doc.addEventListener('paste', (e) => {
    if (!onStep1() || busy()) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    e.preventDefault();
    const r = imageFromPaste(e);
    if (!r.ok) { refuse(r.message); return; }
    readFile(r.file);
  });
  doc.addEventListener('dragover', (e) => {
    if (!onStep1()) return;
    e.preventDefault();
    doc.querySelector('[data-testid="drop-zone"]')?.classList.add('border-primary', 'bg-[var(--brand-tint)]');
  });
  doc.addEventListener('dragleave', (e) => {
    if (e.relatedTarget) return;
    doc.querySelector('[data-testid="drop-zone"]')?.classList.remove('border-primary', 'bg-[var(--brand-tint)]');
  });
  doc.addEventListener('drop', (e) => {
    if (!onStep1()) return;
    e.preventDefault();
    doc.querySelector('[data-testid="drop-zone"]')?.classList.remove('border-primary', 'bg-[var(--brand-tint)]');
    if (busy()) return;
    const r = pickImageFile(e.dataTransfer);
    if (!r.ok) { refuse(r.message); return; }
    readFile(r.file);
  });
}

function readingView() {
  const text = h('p', { class: 'text-sm text-base-content/70 [overflow-wrap:anywhere]' });
  const bar = h('progress', { class: 'progress progress-primary w-full', value: reading.step, max: 3, attrs: { 'aria-label': 'Reading progress' } });
  progressEls = { text, bar };
  updateProgress();
  return h('section', { class: 'step-in grid gap-4 lg:grid-cols-12', testid: 'step-new-reading' },
    h('div', 'lg:col-span-5 lg:min-h-[520px] rounded-2xl border border-base-300 bg-base-100 p-4 flex items-center justify-center',
      h('img', { src: reading.url, alt: `Screenshot being read: ${reading.name}`, class: 'max-h-[200px] sm:max-h-[320px] lg:max-h-[420px] w-auto max-w-full rounded-lg border border-base-300 opacity-70' })),
    h('div', { class: 'lg:col-span-7 lg:min-h-[520px] rounded-2xl border border-base-300 bg-base-100 p-4 sm:p-6 flex flex-col justify-center gap-4', testid: 'ocr-reading', attrs: { role: 'status', 'aria-live': 'polite' } },
      h('div', 'flex items-center gap-3',
        h('span', { class: 'loading loading-spinner loading-lg text-primary shrink-0', attrs: { 'aria-hidden': 'true' } }),
        h('div', 'min-w-0', heading('Reading screenshot…', 'text-xl sm:text-2xl font-semibold'), text)),
      bar,
      h('p', { class: 'text-sm text-base-content/70', text: 'Read on this device — the screenshot is never uploaded. Usually under 5 seconds. You can keep using the page.' }),
      h('div', 'flex flex-wrap gap-2',
        button('Cancel', { cls: 'btn btn-outline max-sm:flex-1', testid: 'btn-cancel-read', onClick: cancelRead }),
        button('Type values instead', { cls: 'btn btn-ghost text-primary max-sm:flex-1', testid: 'link-type-values', onClick: typeValues }))));
}

/**
 * One file input for the app's lifetime, moved into each new drop view (DEF-L007). A fresh input
 * per render let anything holding the old input (an automation handle from `setInputFiles`, an
 * extension, a pending `change` event) keep the whole detached drop view and its 5 listeners
 * alive; a reused input pins nothing but itself.
 */
let sharedInput = null;
function fileInputEl() {
  if (sharedInput && sharedInput.ownerDocument === document) return sharedInput;
  sharedInput = h('input', {
    type: 'file', class: 'hidden', testid: 'file-input', attrs: { accept: 'image/png,image/jpeg', 'aria-hidden': 'true', tabindex: '-1' },
    on: {
      change: (e) => {
        const r = pickImageFile(e.target.files);
        e.target.value = '';
        if (!r.ok) { refuse(r.message); return; }
        readFile(r.file);
      },
    },
  });
  return sharedInput;
}

function dropView() {
  const fileInput = fileInputEl();
  const browse = () => fileInput.click();
  const zone = h('div', {
    class: 'group flex-1 min-h-[320px] lg:min-h-[calc(100dvh-20rem)] rounded-2xl border-2 border-dashed border-base-content/40 bg-base-100 hover:border-primary hover:bg-[var(--brand-tint)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-colors flex flex-col items-center justify-center gap-4 sm:gap-5 p-5 sm:p-8 text-center',
    testid: 'drop-zone', tabIndex: 0,
    attrs: { role: 'button', 'aria-label': 'Drop zone: drop a screenshot here, or press Ctrl+V to paste. Press Enter to browse.' },
    on: {
      keydown: (e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); browse(); }
      },
    },
  },
  h('span', { class: 'grid place-items-center w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-[var(--brand-tint)] text-primary ring-8 ring-primary/5 group-hover:scale-105 transition-transform', testid: 'drop-icon' }, icon('up', 'w-10 h-10', 1.6)),
  h('div', '',
    h('div', 'text-lg sm:text-xl font-semibold',
      h('span', { class: 'hidden md:inline', text: 'Drop a slicer screenshot here' }),
      h('span', { class: 'md:hidden', text: 'Add a slicer screenshot' })),
    h('div', 'text-sm text-base-content/70 mt-1',
      h('span', 'hidden md:inline', 'or press ', h('kbd', { class: 'kbd kbd-sm', text: 'Ctrl' }), ' + ', h('kbd', { class: 'kbd kbd-sm', text: 'V' }), ' to paste it'),
      h('span', { class: 'md:hidden', text: 'Choose it from your photos or files, or paste a copied image.' }))),
  h('div', 'flex flex-col sm:flex-row justify-center gap-2 w-full sm:w-auto',
    button(h('span', '', 'Paste', h('span', { class: 'hidden md:inline', text: ' (Ctrl+V)' })), { cls: 'btn btn-primary sm:min-w-[10rem]', testid: 'btn-paste', onClick: pasteFromButton }),
    button('Browse…', { cls: 'btn btn-outline sm:min-w-[10rem]', testid: 'btn-browse', onClick: browse })),
  button('Type values instead', { cls: 'btn btn-ghost btn-sm text-primary underline-offset-2 hover:underline', testid: 'link-type-values', onClick: typeValues }),
  h('p', 'text-sm text-base-content/70 max-w-prose flex items-center gap-1.5', icon('lock'), 'PNG or JPG. Read on this device — never uploaded.'),
  fileInput);

  return h('section', { class: 'step-in h-full flex flex-col gap-3 sm:gap-4', testid: 'step-new' },
    h('div', '', heading('New quote'),
      h('p', { class: 'text-sm text-base-content/70', text: 'Add the slice summary screenshot from Bambu Studio (PNG or JPG).' })),
    zone);
}

/** Step 1 view. */
export function renderNewQuote({ bar }) {
  const holder = h('div', { class: 'contents', testid: 'view-new' });
  const paint = () => {
    progressEls = null;
    holder.replaceChildren(reading ? readingView() : dropView());
    if (!reading && quoteSession.form) {
      setActionBar(bar, { right: [button('Next: Review', { cls: 'btn btn-primary max-sm:flex-1', testid: 'btn-next', onClick: () => go('review') })] });
    } else {
      setActionBar(bar, {});
    }
  };
  rerender = () => { if (holder.isConnected) paint(); };
  paint();
  // Load the OCR engine and model in idle time so the first screenshot does not pay for it (ARCH §6).
  if (!warmed) { warmed = true; client().warmUp(); }
  return holder;
}
