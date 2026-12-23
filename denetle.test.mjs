import test from 'node:test';
import assert from 'node:assert/strict';
import { check, next, CHECKS } from './denetle.mjs';
const [home, health] = CHECKS;
const run = (c, ...answers) => { let n = 0; return check(c, { pause: 0, get: async () => { const a = answers[Math.min(n++, answers.length - 1)]; if (a instanceof Error) throw a; return a.clone(); } }).then((ok) => [ok, n]); };

test('çalışan ve çalışmayan cevaplar', async () => {
  assert.deepEqual(await run(home, new Response('<title>Medeniyetim</title>')), [true, 1]);
  assert.deepEqual(await run(home, new Response('Başka sayfa')), [false, 3]);
  assert.deepEqual(await run(health, new Response('{"ok":true}')), [true, 1]);
  assert.deepEqual(await run(health, new Response('{"ok":false}', { status: 503 })), [false, 3]);
  assert.deepEqual(await run(health, new Response('<html>')), [false, 3]);
  assert.deepEqual(await run(home, new Error('ağ'), new Response('Medeniyetim')), [true, 2]);
});
test('kesinti bir kez bildirilir, düzelince bir kez kapanır', () => {
  const s = (a, b) => [{ name: 'A', ok: a }, { name: 'B', ok: b }];
  let r = next({ outages: [] }, s(true, true), '1'); assert.equal(r.changed, null);
  r = next(r.state, s(false, true), '2'); assert.equal(r.changed, 'down');
  r = next(r.state, s(true, false), '3'); assert.equal(r.changed, null); assert.deepEqual(r.state.outages[0].services, ['A', 'B']);
  r = next(r.state, s(true, true), '4'); assert.equal(r.changed, 'up'); assert.equal(r.state.outages[0].end, '4');
  r = next(r.state, s(true, true), '5'); assert.equal(r.changed, null); assert.equal(r.state.outages.length, 1);
});
