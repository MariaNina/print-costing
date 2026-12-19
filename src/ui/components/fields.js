// Form field builders and state painting (DESIGN_SPEC §6.2): error = red + icon + text,
// OCR medium = amber + "Check this value", OCR low/missing = red "Not read — type it".
import { h, icon } from '../dom.js';

let uid = 0;
const nextId = (p) => `${p}-${++uid}`;

/**
 * Input with an optional unit suffix inside the bordered box.
 * @returns {{ root: HTMLElement, input: HTMLInputElement, box: HTMLElement, helper: HTMLElement, unit: HTMLElement|null }}
 */
export function unitField({ label, hideLabel = false, value = '', unit = '', placeholder = '', mode = 'decimal', testid, align = 'right', onInput, onChange, labelExtra }) {
  const id = nextId('f');
  const input = h('input', {
    id, class: `grow min-w-0 w-full ${align === 'right' ? 'text-right' : ''} tabular-nums`, value, placeholder,
    attrs: { inputmode: mode, autocomplete: 'off', 'aria-describedby': `${id}-h` }, testid,
    on: { input: (e) => onInput?.(e.target.value, e), change: (e) => onChange?.(e.target.value, e) },
  });
  const unitEl = unit !== null ? h('span', { class: 'text-base-content/70 whitespace-nowrap tabular-nums', text: unit }) : null;
  const box = h('label', 'input input-bordered flex items-center gap-2 border-base-content/50', input, unitEl);
  const helper = h('div', { id: `${id}-h`, class: 'mt-1 empty:hidden' });
  const lab = h('label', { class: `block text-sm font-medium mb-1 ${hideLabel ? 'sr-only' : ''}`, attrs: { for: id } }, label, labelExtra ?? null);
  const root = h('div', 'min-w-0', lab, box, helper);
  return { root, input, box, helper, unit: unitEl };
}

const STATE_CLASSES = ['input-error', 'bg-error/5', 'input-warning', 'bg-warning/15', 'border-base-content/50'];

/**
 * Paints a field's state. error wins over the OCR state; amber marks a REQ-009 mismatch.
 * @param {{ box: HTMLElement, input: HTMLInputElement, helper: HTMLElement }} f
 * @param {{ error?: string|null, conf?: 'low'|'medium'|null, amber?: boolean }} s
 */
export function paintField(f, { error = null, conf = null, amber = false } = {}) {
  const target = f.box ?? f.input;
  target.classList.remove(...STATE_CLASSES);
  if (error || conf === 'low') target.classList.add('input-error', 'bg-error/5');
  else if (conf === 'medium' || amber) target.classList.add('input-warning', 'bg-warning/15');
  else target.classList.add('border-base-content/50');
  if (error) f.input.setAttribute('aria-invalid', 'true');
  else f.input.removeAttribute('aria-invalid');
  if (error) {
    f.helper.replaceChildren(h('div', 'flex items-center gap-1 text-sm text-error', icon('err'), h('span', { text: error })));
  } else if (conf === 'medium') {
    f.helper.replaceChildren(h('span', { class: 'badge badge-warning badge-sm', text: 'Check this value' }));
  } else {
    f.helper.replaceChildren();
  }
}
