// "Copy prices" text (DESIGN_SPEC §11.5): plain, one line each. Hard cost is NOT included (the
// text goes to customers).
const pcs = (n) => `${Number(n).toLocaleString('en-US')} pc${n === 1 ? '' : 's'}`;

/** @param {object} vm Result view model (see ./index.js). */
export function copyText(vm) {
  const c = Object.fromEntries(vm.cards.map((x) => [x.key, x]));
  return [
    vm.title,
    `Wholesale: ${c.wholesale.headline} per piece`,
    `Retail: ${c.retail.headline} per piece`,
    `Direct order (${pcs(vm.orderSize)}, incl. packaging): ${c.direct.headline}`,
    `E-commerce listing (${pcs(vm.orderSize)}, incl. packaging and fees): ${c.ecommerce.headline}`,
  ].join('\n');
}
