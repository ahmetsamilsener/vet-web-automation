# VetDijital — İstanbul Veteriner Klinikleri Pazarlama & Demo Otomasyonu

İstanbul bölgesindeki Google Haritalar profillerinde **web sitesi bulunmayan veteriner kliniklerini** listeleyen, **Claude API** ile her kliniğe özel demo web sitesi üreten, canlı önizleme linki oluşturan ve **onay kuyruğu** üzerinden **E-posta** ve **WhatsApp** mesajları gönderen otomasyon sistemi.

## Özellikler

1. **Google Haritalar Veri Toplama (`src/services/googleMapsScraper.js`)**
   - İstanbul'un **39 ilçesinin tamamını** destekler.
   - **Google Places API (New v1)** veya **Playwright (Edge/Chrome)** tarayıcı kazıma ile klinikleri tarar.
   - Yalnızca **web sitesi alanı boş olan** veteriner kliniklerini filtreleyip SQLite veritabanına kaydeder.
   - Türk telefon numaralarını otomatik ayrıştırarak WhatsApp uyumlu (`905xxxxxxxxx`) formata çevirir.
   - Liste **CSV (UTF-8 BOM)** ve **JSON** olarak dışa aktarılabilir.

2. **Claude ile Kişiselleştirilmiş Web Sitesi Üretimi & Önizleme (`src/services/claudeSiteGenerator.js`)**
   - Kliniğin adı, ilçesi, adresi, telefonu, çalışma saatleri, Google puanı ve hasta yorumlarını kullanarak **Claude** üzerinden tek dosyalık responsive web sitesi oluşturur.
   - Üretilen sitenin `1200x750` boyutunda ekran görüntüsünü (`preview.png`) alarak e-posta içerisine görsel demo kartı olarak gömer.

3. **Otomatik Deploy (`src/services/deployService.js`)**
   - `local`: Dahili sunucu üzerinden `/demo/<slug>` adresinde anında canlı önizleme.
   - `vercel`: `VERCEL_TOKEN` ile otomatik Vercel deployment.
   - `netlify`: `NETLIFY_AUTH_TOKEN` ile otomatik Netlify deployment.

4. **Onay Kuyruğu + E-posta & WhatsApp Gönderimi**
   - Üretilen tüm mesajlar önce **Taslak (`draft`)** olarak kaydedilir; onaylanmadan gönderilmez.
   - **E-posta**: SMTP / Gmail (`nodemailer`) veya **Resend API** (ekran görüntüsü önizleme kartı + "Canlı Demoyu İncele" butonu + KVKK/ETK çıkış satırı).
   - **WhatsApp**: Resmi **Meta WhatsApp Business Cloud API** veya **Twilio WhatsApp API**.
   - Günlük gönderim limitleri (`MAX_DAILY_EMAILS`, `MAX_DAILY_WHATSAPP`), gönderim arası bekleme (`SEND_DELAY_MS`) ve `DRY_RUN=true` güvenli test modu.

## Kurulum ve Çalıştırma

1. Proje dizininde `.env` dosyasını düzenleyin (`.env.example` dosyasından kopyalanmıştır):
   - `ANTHROPIC_API_KEY`: Claude ile özel site üretimi için.
   - `GOOGLE_PLACES_API_KEY`: Resmi Google Places API için (boş bırakılırsa Playwright tarayıcı kazıma veya CSV/JSON içe aktarma kullanılabilir).
   - `SMTP_*` / `RESEND_API_KEY`: E-posta gönderimi için.
   - `WHATSAPP_*` / `TWILIO_*`: WhatsApp gönderimi için.
   - Canlı gönderim yapmadan önce `DRY_RUN=true` ile tüm akışı güvenle test edebilirsiniz.

2. Web Kontrol Panelini Başlatın:
   ```bash
   npm start
   ```
   Tarayıcıda `http://localhost:3000` adresini açın.

3. Testleri Çalıştırın:
   ```bash
   npm test
   ```

4. CLI Kullanımı (Opsiyonel):
   ```bash
   node src/cli.js collect --districts=Kadıköy,Beşiktaş --limit=15
   node src/cli.js generate --limit=5
   node src/cli.js send --dry-run
   node src/cli.js export --out=./clinics.csv
   ```
