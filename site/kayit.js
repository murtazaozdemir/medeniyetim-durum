// durum.json biçimini doğrular; eksik alanlar bozuk sayfa yerine boş değer olur.
const RUNS_PER_DAY = 2; // denetim.yml'deki cron ile aynı olmalı
const kayitDuzelt = (data) => {
  const d = data && typeof data === 'object' ? data : {};
  const text = (v) => (typeof v === 'string' ? v : '');
  const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
  return {
    checkedAt: text(d.checkedAt),
    services: list(d.services).map((s) => ({ name: text(s.name), ok: s.ok === true })),
    outages: list(d.outages).map((o) => ({ start: text(o.start), end: text(o.end) || null, services: (Array.isArray(o.services) ? o.services : []).map(text) })),
  };
};
// Bir denetim atlanırsa bile bayat saymamak için aralığın 2,5 katı: günde 2 kez -> 30 saat.
const staleAfterHours = (24 / RUNS_PER_DAY) * 2.5;
if (typeof module !== 'undefined') module.exports = { kayitDuzelt, staleAfterHours };
