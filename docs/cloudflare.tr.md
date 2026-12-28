# Cloudflare kurulumu

Bir Node.js + FFmpeg sunucusu ve herkese açık bir Worker gerekir. İzleyici ayrıca sunucu kurmaz. Browser Run isteğe bağlıdır. Paket hiçbir servisi kendiliğinden yayımlamaz.

## 1. Görselleri hazırlayan sunucu

Provider paketini aç. `.env.example` dosyasını `.env` olarak kopyala. `PREVIEWS_MODE=public` yap. `openssl rand -hex 32` ile ürettiğin değeri `PROVIDER_KEY` olarak kaydet. `AIO_*`, `ADDON_KEY` ve `PREVIEWS_URL` boş kalsın.

```sh
docker compose up -d --build
```

Docker kullanmıyorsan Node.js 22.16+, FFmpeg ve ffprobe ile `npm start` çalıştır. Cloudflare Tunnel veya ters proxy ile `http://127.0.0.1:48361` adresini ayrı bir HTTPS alan adına bağla. Bu adresi yalnız Worker kullanır. Sunucuda Authorization başlığını koru ve proxy önbelleğini kapat.

## 2. Genel API

Paketin kökünden çalıştır. İlk komut tarayıcıda Cloudflare hesabını açar. Worker iki secret girilene kadar istekleri reddeder.

```sh
npx wrangler@4 login
cd edge
npx wrangler@4 deploy
npx wrangler@4 secret put ORIGIN_URL
npx wrangler@4 secret put ORIGIN_KEY
cd ..
```

`ORIGIN_URL` ilk adımdaki HTTPS adresidir. Sonuna eğik çizgi ekleme. `ORIGIN_KEY` değeri `PROVIDER_KEY` ile aynı olmalı. Cloudflare panelinden Worker’a ayrı bir Custom Domain bağla. Cache API konum bazında çalışır. Önbellek testini bu alan adından yap.

```sh
node scripts/edge-check.mjs https://previews.example.com
```

Komut filmi ve bölümü ikişer kez sorgular, JPEG içeriğini karşılaştırır ve `/now` erişiminin kapalı olduğunu doğrular. İkinci sprite isteğinde `HIT` beklenir. Genel metadata 60 saniye, sürümlü görseller ve zaman çizelgeleri en fazla 24 saat tutulur. 410 yanıtında başlık bilgisini yenile. Özel AIOStreams oturumları bu önbelleğe girmez.

## 3. İsteğe bağlı Chromium yedeği

```sh
cd browser
npm ci
npx wrangler deploy
npx wrangler secret put BROWSER_KEY
cd ..
```

Ayrı bir rastgele anahtar üret. `BROWSER_KEY` olarak girdiğin değeri sunucudaki `PREVIEWS_BROWSER_KEY` alanına, bu Worker’ın HTTPS adresini `PREVIEWS_BROWSER_URL` alanına yaz. Provider’ı yeniden başlat. Ana Worker ile aynı adresi kullanma.

HTTP kaynakları sonuç vermezse tek Chromium oturumu açılır. Önizleme sayfaları tamamlanmadan sonuç kullanılmaz. Ücretsiz Browser Run kotası günde 10 dakikadır. Başlatma sınırı 20 saniyede bir tarayıcıdır. [Kotalar](https://developers.cloudflare.com/browser-run/limits/) · [Ücretler](https://developers.cloudflare.com/browser-run/pricing/)
