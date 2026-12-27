import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import * as app from './denetle.mjs';
const { check, next, CHECKS } = app;
const [home, health] = CHECKS;
const run = (c, ...answers) => { let n = 0; return check(c, { pause: 0, get: async () => { const a = answers[Math.min(n++, answers.length - 1)]; if (a instanceof Error) throw a; return a.clone(); } }).then((r) => [r.ok, n]); };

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

// --- düzeltmeler ---
const fake = (failOpen = false) => {
  const calls = [];
  return { calls, openIssue: async (t) => { calls.push(['open', t]); if (failOpen) throw new Error('GitHub 500'); return { number: 7 }; }, closeIssue: async (n) => { calls.push(['close', n]); } };
};

test('bildirim hatası kaydı engellemez; gitmeyen bildirim sonraki çalışmada yeniden denenir', async () => {
  let r = next({}, [{ name: 'A', ok: false }], '1');
  const bad = fake(true);
  const errors = await app.notify(r.state, bad);
  assert.equal(errors.length, 1);                       // hata fırlatmaz, toplar
  assert.equal(r.state.outages[0].notified.down, false); // gitmedi diye işaretli
  const good = fake();
  assert.deepEqual(await app.notify(r.state, good), []);
  assert.deepEqual(good.calls, [['open', 'medeniyetim.com is DOWN']]);
  assert.equal(r.state.outages[0].issue, 7);
  assert.deepEqual(await app.notify(r.state, good), []); // bir daha gönderilmez
  assert.equal(good.calls.length, 1);
});
test('kapanış bildirimi gitmezse yeniden denenir', async () => {
  let r = next({}, [{ name: 'A', ok: false }], '1');
  await app.notify(r.state, fake());
  r = next(r.state, [{ name: 'A', ok: true }], '2');
  const f = { openIssue: async () => ({ number: 1 }), closeIssue: async () => { throw new Error('x'); } };
  assert.equal((await app.notify(r.state, f)).length, 1);
  assert.equal(r.state.outages[0].notified.up, false);
  const ok = fake(); await app.notify(r.state, ok);
  assert.deepEqual(ok.calls, [['close', 7]]);
});
test('bütün down bildirimleri başarısız olurken açılıp kapanan kesinti için tek bildirim gider', async () => {
  let r = next({}, [{ name: 'A', ok: false }], '1');
  await app.notify(r.state, fake(true));
  r = next(r.state, [{ name: 'A', ok: true }], '2');
  const f = fake(); assert.deepEqual(await app.notify(r.state, f), []);
  assert.deepEqual(f.calls, [['open', 'medeniyetim.com was down and is working again'], ['close', 7]]);
});
test('eski biçimli kayıtlar için geriye dönük bildirim gitmez', async () => {
  const f = fake();
  await app.notify({ outages: [{ start: '1', end: '2', services: ['A'] }] }, f);
  assert.deepEqual(f.calls, []);
});

test('eksik ya da bozuk durum.json boş kayıt sayılır; yazım geçici dosyadan yapılır', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dm-'));
  const file = pathToFileURL(join(dir, 'durum.json'));
  assert.deepEqual(await app.readRecord(file), {});
  await writeFile(file, '{bozuk');
  assert.deepEqual(await app.readRecord(file), {});
  await writeFile(file, '[1]');
  assert.deepEqual(await app.readRecord(file), {});
  await app.writeRecord(file, { checkedAt: 'x' });
  assert.equal(JSON.parse(await readFile(file, 'utf8')).checkedAt, 'x');
  assert.deepEqual(await readdir(dir), ['durum.json']);
});

test('yönlendirme http ya da başka adrese giderse çalışmıyor sayılır; www kabul', async () => {
  const resp = (url) => { const r = new Response('Medeniyetim'); Object.defineProperty(r, 'url', { value: url }); return r; };
  const ok = async (url) => (await check(home, { pause: 0, get: async () => resp(url) })).ok;
  assert.equal(await ok('https://medeniyetim.com/'), true);
  assert.equal(await ok('https://www.medeniyetim.com/'), true);
  assert.equal(await ok('http://medeniyetim.com/'), false);
  assert.equal(await ok('https://park.example/'), false);
});

test('çok büyük gövde 1 MB ile sınırlı okunur; başarısızlık nedeni kaydedilir', async () => {
  const big = 'a'.repeat(3_000_000);
  assert.equal((await app.readCapped(new Response(big))).length, 1_000_000);
  const r = await check(home, { pause: 0, get: async () => new Response('x', { status: 503 }) });
  assert.deepEqual(r, { ok: false, detail: 'HTTP 503' });
  const t = await check(health, { pause: 0, get: async () => new Response('<html>') });
  assert.equal(t.ok, false); assert.ok(t.detail);
});

test('GITHUB_REPOSITORY biçimi doğrulanır', () => {
  assert.equal(app.repoOk('murtazaozdemir/medeniyetim-durum'), true);
  for (const bad of [undefined, '', 'a', 'a/b/c', '../x/y', 'a/b?x=1']) assert.equal(app.repoOk(bad), false);
});

test('durum.json eksik alanlı olsa sayfa kırılmaz; bayatlık süresi günde 2 denetimden gelir', () => {
  const { kayitDuzelt, staleAfterHours } = createRequire(import.meta.url)('./site/kayit.js');
  assert.deepEqual(kayitDuzelt({ checkedAt: 'x' }), { checkedAt: 'x', services: [], outages: [] });
  assert.deepEqual(kayitDuzelt(null), { checkedAt: '', services: [], outages: [] });
  assert.deepEqual(kayitDuzelt({ checkedAt: 'x', services: 5, outages: [null, { start: 's' }] }).outages, [{ start: 's', end: null, services: [] }]);
  assert.equal(staleAfterHours, 30);
});
