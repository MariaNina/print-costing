import { describe, it, expect } from 'vitest';
import Decimal from 'decimal.js';
import { APP_VERSION } from '../../src/version.js';
import * as engine from '../../src/engine/index.js';

describe('scaffold smoke', () => {
  it('loads the version module with a fallback outside Vite define', () => {
    expect(typeof APP_VERSION).toBe('string');
    expect(APP_VERSION.length).toBeGreaterThan(0);
  });

  it('engine entry is importable and decimal.js avoids float error', () => {
    expect(engine).toBeTypeOf('object');
    expect(new Decimal('0.1').plus('0.2').toString()).toBe('0.3');
  });
});
