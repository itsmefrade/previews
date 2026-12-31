# Previews HTTP API

Özel kurulumda AIOStreams dosya eşleştirmesi desteklenir. Ücretsiz ortak API yalnızca genel zaman çizelgelerini sunar. [Kurulum](hosting.md) İstemciye görsel, zaman haritası ve senkron durumu verir. Oynatıcıya arayüz eklemez.

## Başlatma

Node.js 22.16 veya üzeri, ffmpeg ve ffprobe PATH üzerinde olmalı. npm paketleri isteğe bağlı. `npm ci` tek kare görselleri 2 kat büyüten onnxruntime-node paketini kurar. PREVIEWS_UPSCALE=0 büyütmeyi kapatır. X-Preview-Upscaled başlığı 1 ise görsel büyütülmüştür.

```sh
cp .env.example .env
chmod 600 .env
npm start
```

Varsayılan adres http://127.0.0.1:48361. AIOStreams bilgileri boş bırakılırsa temel sorgular çalışır. Sağlayıcı istekleri servisi çalıştıran makinenin IP'sinden çıkar. Önce Mercury denenir. Ardından Venus, Earth, Mars ve Jupiter yarışır. Son aşamada Chromium varsa Saturn, Uranus, Neptune ve Pluto denenir. Headless aşamada üçüncü taraf sayfalar çalışır. Yalıtılmış, ayrıcalıksız bir ortam kullan. Tarayıcıyı kapatmak için IRIS_TILES_HEADLESS=0 seç.

Docker alternatifi için .env içinde en az 32 karakterlik rastgele PROVIDER_KEY ayarla ve docker compose up --build çalıştır. Bu imaj sadece HTTP kaynaklarını içerir. Dışarıya yalnızca loopback portu açar. Docker paketi bu Mac'te test edilmedi.

## Çağrı biçimi

Her film için /movie/{id}, her bölüm için /tv/{id}/{season}/{episode}. Kimlik TMDB veya tt ile başlayan IMDb olabilir. Önce kök JSON'u al, içindeki v parametreli adresleri kullan. Adresleri provider origin'ine göre çöz. Böylece aynı oynatma sırasında farklı dosyaların zaman haritaları karışmaz.

| HTTP isteği | Cevap |
|---|---|
| GET /movie/969681 | Kaynak, ölçüler, süre, senkron bilgisi ve bağlantılar |
| GET /tv/259909/2/9 | Aynı alanlar, bölüm için |
| GET /tv/259909/2/9/sprite.jpg | Tüm kareler, tek JPEG |
| GET /tv/259909/2/9/thumbnails.vtt | WebVTT, sprite.jpg ve #xywh koordinatları |
| GET /tv/259909/2/9/timeline.json | Her hücrenin startMs, endMs, x, y, width ve height değerleri |
| GET /tv/259909/2/9/frame/125000.jpg | 125. saniyede gösterilecek tek JPEG, mümkünse 2 kat büyütülmüş |
| GET /tv/259909/2/9/trickplay.json | Trickplay[MediaSourceId][Width] ve sayfa URL şablonu |
| GET /tv/259909/2/9/tiles/0.jpg | Sıfırdan başlayan 10×10 sayfa |
| GET /now | AIOStreams'te oynayan tek dosyayı bul ve doğrula |
| POST /sync | Dosya ipuçlarıyla zorunlu senkronizasyon |
| GET /health | Yapılandırma ve iş sayıları, kimlik bilgisi içermez |

Aynı alt yollar filmlerde de geçerli. Özel Jellyfin sunucusu ve /Items uçları içermez. Trickplay nesnesini kendi sunucuna uyarlarken provider sürüm kimliğini kendi MediaSourceId değerinle eşleştir. Satır sonundaki siyah dolgu hücrelerini count ile sınırla. Normal hücreler 160×90, çok uzun içerikte 112×63. Tüm konumlar milisaniyedir. startMs dahil, endMs hariç. Formatlar arasındaki zamanlar aynıdır. offsetApplied=true ise düzeltmeyi tekrar ekleme.

```js
const base = 'http://127.0.0.1:48361'
const response = await fetch(base + '/tv/259909/2/9')
if (!response.ok) throw Error('Önizleme yok')
const info = await response.json()
console.log('source:', info.source, info.syncStatus)
const single = new URL(info.thumbnail.replace('{positionMs}', '125000'), base)
const vtt = new URL(info.vtt, base)
```

Cache süreç belleğindedir. 1 saat, 24 çıktı ve yaklaşık 128 MiB sınırı vardır. Yeniden başlatmadan veya 410 cevabından sonra başlık JSON'unu tekrar al. Aynı çıktı için eşzamanlı istekler birleştirilir. 429 dönerse daha sonra yeniden dene.

## AIOStreams otomatik dosya seçimi

**AIOStreams uygulaması** için .env içine AIO_URL (sunucunun HTTPS kökü), AIO_UUID ve AIO_PASSWORD gir. Alternatif olarak AIO_URL ile AIO_TOKEN kullanılabilir. AIOStreams'in kendi /jellyfin arayüzüne başvurulur. Ayrı Jellyfin sunucusu gerekmez. Yerel deneme için localhost HTTP desteklenir. Değişiklikten sonra servisi yeniden başlat.

Oynatma başladıktan sonra GET /now çağır. Servis /Sessions listesinden aktif içeriği bulup POST /Items/{id}/PlaybackInfo ile sürümleri okur. Birden fazla oturum varsa AIO_DEVICE_ID veya /now?deviceId=... seç. Aktif MediaSourceId, dosya adı ve boyutu gibi bilgilerden tek bir dosya seçilemiyorsa 409 döner. Tek bir sürüm listelenmesi görsel doğrulama yerine geçmez. IMDb, TMDB ve desteklenen standart AIOStreams kimlikleri hedeflenir. Özel anime ve karma kimlikler her zaman çözülemez.

**Stremio ve dosya bilgisi veren istemciler** için AIO_MANIFEST_URL değerini oynatıcıda zaten kurulu AIOStreams manifest adresinin birebir aynısı yap. Bu URL gizlidir. Oturum raporu gelmeyen bir uygulamada yalnız manifest adresi hangi dosyanın seçildiğini göstermez. İstemci dosya adını aşağıdaki gibi gönderebilir veya isteğe bağlı otomatik hazırlama eklentisini kullanabilir.

```sh
curl -X POST http://127.0.0.1:48361/sync \
  -H 'Content-Type: application/json' \
  -d '{"type":"series","id":"tt33043892","season":2,"episode":9,"filename":"ornek.mkv","videoSize":123456789}'
```

Örnekteki ad ve bayt sayısını oynatılan dosyanın değerleriyle değiştir. AIOStreams uygulamasında sourceId ve deviceId de ipucu olarak kullanılabilir. İstemciden video URL'si veya yerel dosya yolu alınmaz.

### İsteğe bağlı tek manifest ile arka planda hazırlama

1. .env içinde ADDON_KEY değerine tek kullanıcılık rastgele bir anahtar ver. Örneğin openssl rand -hex 32 ile üret. PROVIDER_KEY ile farklı olmalı. AIO_MANIFEST_URL veya AIOStreams oturum ayarlarını tamamla.
2. Uygulama veya AIOStreams tarafından erişilebilen https://SUNUCU/addon/ADDON_KEY/manifest.json adresini Stremio'ya ya da AIOStreams Custom Addon bölümüne Subtitles kaynağıyla ekle. ADDON_KEY yerine anahtarı yaz. Uzak AIOStreams sunucusu bilgisayarındaki localhost'a ulaşamaz. Bu durumda erişilebilir HTTPS adresi gerekir.
3. İstemci subtitles sorgusunda dosya adı gönderirse servis boş altyazı listesi döndürür ve eşleştirmeyi arka planda başlatır. Gerçek altyazılara müdahale etmez. Hazırlanan sonuç aynı başlık için beş dakika kullanılabilir. Çakışan eşleşmelerde seçimi zorlamaz. Hook yalnızca hazırlık yapar. Oynatıcının resimleri göstermesi için yukarıdaki API'yi çağırması gerekir.

## Senkron kuralları

- sync=off başlık önizlemesini doğrudan verir.
- sync=auto varsayılandır. AIOStreams yapılandırılmışsa oturumu bulmaya çalışır. Eşleşme yoksa veya erişim mümkün değilse temel veri gelebilir. syncVerified ve syncStatus alanlarını kontrol et. Görsel veya süre uyuşmazlığı saptanmışsa o talebe hata döner.
- sync=required ve /now ile /sync yalnızca doğrulanmış sonuç verir. AIOStreams yapılandırılmamışsa 503, belirsiz eşleşmede 409, desteklenmeyen akışta 422 alınabilir.

FFmpeg ve ffprobe, geçici loopback adresi üzerinden seçilen dosyanın yalnız gereken aralıklarını okumaya çalışır. Kaynak HTTP 206 ve doğru Content-Range desteklemelidir. Her işte en fazla 160 MiB okunur. Küçük dosyalar bütünüyle okunabilir. Varsayılan medya hedefi genel IPv4 üzerinde standart portlu HTTPS'tir. Yerel AIOStreams testinde yalnızca aynı loopback origin'i de desteklenir. MKV, WebM, MP4, MOV ve M4V hedeflenir. HLS ve özel oturum başlıkları gerektiren akışlar desteklenmez.

5 saniyelik adımlarla ±30 saniye taranır. En az dört uyumlu örnek ve videonun iki yarısından da eşleşme aranır. Bulunan sabit kayma tüm çıktılara uygulanır. Farklı kurgu, değişken hız veya kesin kare senkronu garanti edilmez. 180 saniyelik hazırlık süresi sınırı vardır. İstemci ilk sorgusuna süre tanımalıdır. Kullanıcının dosyası ve erişim anahtarı önizleme sağlayıcılarına gönderilmez.

## Erişim ve test

.env dosyasını paylaşma. HTTP sunucusu tek kullanıcı içindir. Yerel kullanımda API anahtarı isteğe bağlıdır. Dışa açık dinleme için en az 32 karakter PROVIDER_KEY ve bir HTTPS ters vekili kullan. Tüm normal API çağrılarında görseller dahil Authorization: Bearer ... başlığı gerekir. Manifest yolunun ayrı gizli anahtarı vardır. Erişim günlüklerinde anahtar ve dosya adı taşıyan yolları maskele. CORS_ORIGINS virgülle ayrılmış izinli web origin'leridir.

npm test yerel yapay medya, AIOStreams test sunucusu ve kaynak seçim testlerini çalıştırır. node test/live.mjs çalışan sunucuda iki gerçek başlığı sync=off ile denetler. AIOStreams hesap bilgileri olmaksızın gerçek kullanıcı oturumu doğrulanamaz.
