// In-memory activity logger (ARCHITECTURE §7): log.info/warn/error(category, message, data?).
// Keeps the newest entries for the on-screen panel. IndexedDB persistence and the
// downloadable log file are added by the log module's owner once storage lands.

export const LEVELS = ['debug', 'info', 'warn', 'error'];

export function createLogger({ max = 200, now = () => new Date() } = {}) {
  /** @type {{ id: number, ts: Date, level: string, category: string, message: string, data?: unknown }[]} */
  const entries = [];
  const listeners = new Set();
  let nextId = 1;

  function write(level, category, message, data) {
    const entry = { id: nextId++, ts: now(), level, category: String(category), message: String(message) };
    if (data !== undefined) entry.data = data;
    entries.push(entry);
    if (entries.length > max) entries.splice(0, entries.length - max);
    for (const fn of listeners) {
      try {
        fn(entry);
      } catch {
        // A broken listener must never break logging.
      }
    }
    return entry;
  }

  return {
    debug: (c, m, d) => write('debug', c, m, d),
    info: (c, m, d) => write('info', c, m, d),
    warn: (c, m, d) => write('warn', c, m, d),
    error: (c, m, d) => write('error', c, m, d),
    /** Entries, oldest first (copy). */
    entries: () => entries.slice(),
    /** Calls fn for every new entry; returns an unsubscribe function. */
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** The app-wide logger. */
export const log = createLogger();
