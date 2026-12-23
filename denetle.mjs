// medeniyetim.com açılıyor mu? Günde iki kez GitHub Actions çalıştırır. Sonucu site/durum.json dosyasına yazar;
// durum değişince bir GitHub konusu (issue) açar ya da kapatır, GitHub da hesap sahibine e-posta gönderir.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const SITE = 'https://medeniyetim.com';
export const CHECKS = [
  { id: 'site', name: 'Site', path: '/', good: async (r) => (await r.text()).includes('Medeniyetim') },
  { id: 'uyelik', name: 'Üyelik, notlar ve tartışmalar', path: '/api/saglik', good: async (r) => (await r.json()).ok === true },
];
const TRIES = 3;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function check({ path, good }, { site = SITE, pause = 20_000, get = fetch } = {}) {
  for (let i = 1; i <= TRIES; i++) {
    try {
      const response = await get(site + path, { headers: { 'user-agent': 'status-check' }, signal: AbortSignal.timeout(15_000) });
      if (response.ok && await good(response)) return true;
      console.log(`${path}: ${response.status}, deneme ${i}`);
    } catch (error) { console.log(`${path}: ${error?.name}, deneme ${i}`); }
    if (i < TRIES) await wait(pause);
  }
  return false;
}

// Önceki kayıt ve yeni sonuçtan yeni kayıt. changed: 'down', 'up' ya da null.
export function next(old, services, now) {
  const outages = (old.outages || []).map((o) => ({ ...o }));
  const open = outages.find((o) => !o.end);
  const down = services.filter((s) => !s.ok).map((s) => s.name);
  let changed = null;
  if (down.length && !open) { outages.unshift({ start: now, end: null, services: down }); changed = 'down'; }
  else if (down.length) open.services = [...new Set([...open.services, ...down])];
  else if (open) { open.end = now; changed = 'up'; }
  return { state: { checkedAt: now, services, outages: outages.slice(0, 50) }, changed };
}

async function github(path, method, body) {
  const response = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}${path}`, {
    method, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'status-check' },
  });
  if (!response.ok) throw new Error(`GitHub ${method} ${path}: ${response.status}`);
  return response.json();
}
const owner = process.env.GITHUB_REPOSITORY_OWNER;
const openIssue = (title, body) => github('/issues', 'POST', { title, body: `@${owner} ${body}`, assignees: [owner] });
async function closeIssue(number, body) {
  await github(`/issues/${number}/comments`, 'POST', { body: `@${owner} ${body}` });
  await github(`/issues/${number}`, 'PATCH', { state: 'closed' });
}

async function main() {
  if (process.env.DENEME === 'true') {
    const issue = await openIssue('TEST: medeniyetim.com alert', 'This is only a test. The site is working.');
    await closeIssue(issue.number, 'Test finished. The site is working.');
  }
  const file = new URL('./site/durum.json', import.meta.url);
  const old = JSON.parse(await readFile(file, 'utf8'));
  const services = await Promise.all(CHECKS.map(async (c) => ({ id: c.id, name: c.name, ok: await check(c) })));
  const { state, changed } = next(old, services, new Date().toISOString());
  if (changed === 'down') {
    state.outages[0].issue = (await openIssue('medeniyetim.com is DOWN', `Not working: ${state.outages[0].services.join(', ')}. Checked ${TRIES} times.`)).number;
  } else if (changed === 'up') {
    const closed = state.outages.find((o) => o.end === state.checkedAt);
    if (closed?.issue) await closeIssue(closed.issue, 'medeniyetim.com is working again.');
  }
  await writeFile(file, `${JSON.stringify(state, null, 2)}\n`);
  console.log(services.map((s) => `${s.name}: ${s.ok ? 'çalışıyor' : 'ÇALIŞMIYOR'}`).join('\n'));
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await main();
