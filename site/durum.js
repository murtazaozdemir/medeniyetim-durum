const $ = (id) => document.getElementById(id);
const when = (iso) => new Intl.DateTimeFormat('tr-TR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Istanbul' }).format(new Date(iso));
const line = (...parts) => { const li = document.createElement('li'); for (const [cls, text] of parts) { const s = document.createElement('span'); s.className = cls; s.textContent = text; li.append(s); } return li; };
const title = (text, state) => { $('baslik').textContent = text; document.body.dataset.durum = state; };

fetch('durum.json', { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((data) => {
  const { checkedAt, services, outages } = kayitDuzelt(data);
  if (!checkedAt) { title('Henüz denetlenmedi', 'bilinmiyor'); $('kesintiler').append(line(['', 'Kayıt yok.'])); return; }
  const down = services.filter((s) => !s.ok);
  const old = Date.now() - new Date(checkedAt) > staleAfterHours * 3600e3;
  if (old) title('Son durum bilinmiyor', 'bilinmiyor');
  else if (down.length) title(down.length === services.length ? 'Site son denetimde çalışmıyordu' : 'Sitenin bir bölümü son denetimde çalışmıyordu', 'kapali');
  else title('Site çalışıyor', 'acik');
  $('zaman').textContent = `Son denetim: ${when(checkedAt)}`;
  $('bolumler').append(...services.map((s) => line(['', s.name], [s.ok ? 'iyi' : 'kotu', s.ok ? 'Çalışıyor' : 'Çalışmıyor'])));
  $('kesintiler').append(...(outages.length ? outages.map((o) => line(['', o.services.join(', ')], ['tarih', o.end ? `${when(o.start)} – ${when(o.end)}` : `${when(o.start)} – sürüyor`])) : [line(['', 'Kayıtlı kesinti yok.'])]));
}).catch(() => title('Durum okunamadı. Sayfayı yenileyin.', 'bilinmiyor'));
