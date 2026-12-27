import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Vercel refuses the whole deployment over one misplaced entry, and nothing else here would notice.
test('vercel.json rules have the shape Vercel accepts', () => {
  const config = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
  for (const r of config.rewrites) assert.deepEqual(Object.keys(r).sort(), ['destination', 'source']);
  for (const h of config.headers) {
    assert.deepEqual(Object.keys(h).sort(), ['headers', 'source']);
    for (const x of h.headers) {
      assert.deepEqual(Object.keys(x).sort(), ['key', 'value']);
      assert.ok(typeof x.key === 'string' && typeof x.value === 'string');
    }
  }
});
