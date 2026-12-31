// medeniyetim.com açılıyor mu? Günde iki kez GitHub Actions çalıştırır. Sonucu site/durum.json dosyasına yazar;
// durum değişince bir GitHub konusu (issue) açar ya da kapatır, GitHub da hesap sahibine e-posta gönderir.
import { readFile, writeFile, rename } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const SITE = 'https://medeniyetim.com';
const MAX_BODY = 1_000_000; // bir cevaptan en çok 1 MB okunur
const TRIES = 3;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Cevap gövdesini en çok MAX_BODY bayt okur; fazlasını bırakır.
export async function readCapped(response, max = MAX_BODY) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (size < max) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); size += value.length;
  }
  reader.cancel().catch(() => {});
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, max));
}

export const CHECKS = [
  { id: 'site', name: 'Site', path: '/', good: async (r) => (await readCapped(r)).includes('Medeniyetim') },
  { id: 'uyelik', name: 'Üyelik, notlar ve tartışmalar', path: '/api/saglik', good: async (r) => JSON.parse(await readCapped(r)).ok === true },
  { id: 'yazilar', name: 'Yazılar', path: '/yazilar', good: async (r) => (await readCapped(r)).includes('Yazılar') },
];

// Yönlendirme sonunda https ve aynı site (www ile ya da www'suz) olmalı.
export function landedOk(url, site) {
  if (!url) return true;
  try {
    const got = new URL(url); const want = new URL(site);
    const bare = (h) => h.replace(/^www\./, '');
    return got.protocol === 'https:' && bare(got.hostname) === bare(want.hostname);
  } catch { return false; }
}

// { ok, detail } döndürür; detail başarısızlık nedenidir.
export async function check({ path, good }, { site = SITE, pause = 20_000, get = fetch } = {}) {
  let detail = '';
  const drop = (r) => r.body?.cancel().catch(() => {});
  for (let i = 1; i <= TRIES; i++) {
    try {
      const response = await get(site + path, { headers: { 'user-agent': 'status-check' }, signal: AbortSignal.timeout(15_000) });
      if (!landedOk(response.url, site)) { detail = 'yönlendirme başka adrese'; drop(response); }
      else if (!response.ok) { detail = `HTTP ${response.status}`; drop(response); }
      else if (await good(response)) return { ok: true, detail: '' };
      else detail = 'cevap beklenen gibi değil';
      console.log(`${path}: ${detail}, deneme ${i}`);
    } catch (error) { detail = String(error?.name || 'hata'); console.log(`${path}: ${detail}, deneme ${i}`); }
    if (i < TRIES) await wait(pause);
  }
  return { ok: false, detail };
}

// Önceki kayıt ve yeni sonuçtan yeni kayıt. changed: 'down', 'up' ya da null.
// Her kesintide notified.down / notified.up bildirimin gittiğini tutar.
export function next(old, services, now) {
  const outages = (old?.outages || []).map((o) => ({ ...o, ...(o.notified && { notified: { ...o.notified } }) }));
  const open = outages.find((o) => !o.end);
  const down = services.filter((s) => !s.ok).map((s) => s.name);
  let changed = null;
  if (down.length && !open) { outages.unshift({ start: now, end: null, services: down, notified: { down: false, up: false } }); changed = 'down'; }
  else if (down.length) open.services = [...new Set([...open.services, ...down])];
  else if (open) { open.end = now; changed = 'up'; }
  return { state: { checkedAt: now, services, outages: outages.slice(0, 50) }, changed };
}

// Gitmemiş bildirimleri gönderir (önceki çalışmadan kalanlar dahil). Hataları toplayıp döndürür; durumu yerinde günceller.
export async function notify(state, { openIssue, closeIssue }) {
  const errors = [];
  for (const o of state.outages) {
    if (!o.notified) continue; // bu sürümden önceki kayıtlar
    try {
      if (!o.end && !o.notified.down) {
        o.issue = (await openIssue('medeniyetim.com is DOWN', `Not working: ${o.services.join(', ')}. Checked ${TRIES} times.`)).number;
        o.notified.down = true;
      } else if (o.end && !o.notified.down) { // açılıp kapanmış, hiç haber verilmemiş: tek bildirim
        o.issue = (await openIssue('medeniyetim.com was down and is working again', `It was not working: ${o.services.join(', ')}. It is working again now.`)).number;
        o.notified.down = true;
      }
      if (o.end && o.notified.down && !o.notified.up && o.issue) {
        await closeIssue(o.issue, 'medeniyetim.com is working again.');
        o.notified.up = true;
      }
    } catch (error) { errors.push(`${o.start}: ${error.message}`); }
  }
  return errors;
}

export function repoOk(value) { return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value || ''); }

async function github(path, method, body) {
  if (!repoOk(process.env.GITHUB_REPOSITORY)) throw new Error('GITHUB_REPOSITORY is missing or malformed');
  const response = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    method, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'status-check' },
  });
  if (!response.ok) { response.body?.cancel().catch(() => {}); const e = new Error(`GitHub ${method} ${path}: ${response.status}`); e.status = response.status; throw e; }
  return response.json();
}
const owner = process.env.GITHUB_REPOSITORY_OWNER;
// Hesap sahibi kişi değil kuruluşsa GitHub atamayı reddeder (422); o zaman atamasız yeniden denenir.
async function openIssue(title, body) {
  try { return await github('/issues', 'POST', { title, body: `@${owner} ${body}`, assignees: [owner] }); }
  catch (error) { if (error.status !== 422) throw error; return github('/issues', 'POST', { title, body: `@${owner} ${body}` }); }
}
async function closeIssue(number, body) {
  await github(`/issues/${number}/comments`, 'POST', { body: `@${owner} ${body}` });
  await github(`/issues/${number}`, 'PATCH', { state: 'closed' });
}

// Eksik ya da bozuk kayıt boş sayılır.
export async function readRecord(file) {
  try { const data = JSON.parse(await readFile(file, 'utf8')); return data && typeof data === 'object' && !Array.isArray(data) ? data : {}; }
  catch { return {}; }
}
// Geçici dosyaya yazıp yeniden adlandırır: yarım kayıt kalmaz.
export async function writeRecord(file, state) {
  const tmp = new URL(`${file.href}.tmp`);
  await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`);
  await rename(tmp, file);
}

async function main() {
  let failed = false;
  if (process.env.DENEME === 'true') {
    try {
      const issue = await openIssue('TEST: medeniyetim.com alert', 'This is only a test. The site is working.');
      await closeIssue(issue.number, 'Test finished. The site is working.');
    } catch (error) { failed = true; console.log(`Deneme bildirimi gitmedi: ${error.message}`); }
  }
  const file = new URL('./site/durum.json', import.meta.url);
  const old = await readRecord(file);
  const services = await Promise.all(CHECKS.map(async (c) => ({ id: c.id, name: c.name, ...(await check(c)) })));
  const { state } = next(old, services.map((s) => (s.ok ? { id: s.id, name: s.name, ok: true } : s)), new Date().toISOString());
  await writeRecord(file, state); // önce kayıt: bildirim hatası sayfayı eski bırakmasın
  const errors = await notify(state, { openIssue, closeIssue });
  await writeRecord(file, state);
  if (errors.length) { failed = true; console.log(`Bildirim hatası (sonraki çalışmada yeniden denenir): ${errors.join('; ')}`); }
  console.log(services.map((s) => `${s.name}: ${s.ok ? 'çalışıyor' : 'ÇALIŞMIYOR'}`).join('\n'));
  if (failed) process.exitCode = 1; // sayfa yayınlandıktan sonra iş başarısız sayılır
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
