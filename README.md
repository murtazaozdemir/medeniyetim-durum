# medeniyetim-durum

[medeniyetim.com](https://medeniyetim.com) sitesinin durum sayfası: https://murtazaozdemir.github.io/medeniyetim-durum/

GitHub Actions günde iki kez ana sayfayı ve `/api/saglik` adresini açar (`denetle.mjs`), sonucu `site/durum.json` dosyasına yazar ve sayfayı yayınlar. Site kapanınca bir konu açılır, düzelince kapanır; GitHub her ikisinde de hesap sahibine e-posta gönderir.

Bu depo herkese açıktır: gizli bilgi ya da üye bilgisi yazılmaz.
