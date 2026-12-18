// Collapsible "Activity" panel (ARCHITECTURE §7): newest entry first, last 200 in view.
const MAX_VIEW = 200;
const LEVEL_BADGE = { debug: 'badge-ghost', info: 'badge-ghost', warn: 'badge-warning', error: 'badge-error' };
const timeFmt = new Intl.DateTimeFormat('en-PH', { hour: 'numeric', minute: '2-digit', second: '2-digit' });

function renderEntry(e) {
  const li = document.createElement('li');
  li.className = 'py-2 flex flex-wrap items-baseline gap-x-2 gap-y-1 min-w-0';
  li.dataset.level = e.level;
  const time = document.createElement('time');
  time.className = 'tabular-nums text-base-content/70 whitespace-nowrap';
  time.dateTime = e.ts.toISOString();
  time.textContent = timeFmt.format(e.ts);
  const level = document.createElement('span');
  level.className = `badge badge-sm ${LEVEL_BADGE[e.level] ?? 'badge-ghost'} uppercase`;
  level.textContent = e.level;
  const cat = document.createElement('span');
  cat.className = 'font-medium';
  cat.textContent = e.category;
  const msg = document.createElement('span');
  msg.className = 'min-w-0 [overflow-wrap:anywhere]';
  msg.textContent = e.message;
  li.append(time, level, cat, msg);
  return li;
}

/**
 * Binds the panel in index.html to a logger.
 * @param {HTMLElement} root the <details data-testid="log-panel"> element
 * @param {ReturnType<import('../../log/index.js').createLogger>} logger
 */
export function mountLogPanel(root, logger) {
  const list = root.querySelector('[data-testid="log-list"]');
  const empty = root.querySelector('[data-testid="log-empty"]');
  const count = root.querySelector('[data-testid="log-count"]');
  let total = 0;

  const add = (entry) => {
    list.prepend(renderEntry(entry));
    while (list.children.length > MAX_VIEW) list.lastElementChild.remove();
    total += 1;
    count.textContent = String(total);
    empty.hidden = true;
  };
  logger.entries().forEach(add);
  return logger.subscribe(add);
}
