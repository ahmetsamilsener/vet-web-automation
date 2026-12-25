import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { chromium } from 'playwright-core';
import { getConfig } from '../config.js';
import { escapeHtml, slugifyTurkish } from '../utils/istanbul.js';
import { findBrowserExecutable } from './googleMapsScraper.js';

function parseReviews(clinic) {
  try {
    const parsed =
      typeof clinic.reviews_json === 'string'
        ? JSON.parse(clinic.reviews_json || '[]')
        : clinic.reviews || [];
    return Array.isArray(parsed) ? parsed.slice(0, 3) : [];
  } catch {
    return [];
  }
}

export function extractHtmlFromClaudeResponse(text = '') {
  const fencedMatch = text.match(/```html\s*([\s\S]*?)```/i) || text.match(/```\s*(<!DOCTYPE html[\s\S]*?)```/i);
  if (fencedMatch && fencedMatch[1]) {
    return fencedMatch[1].trim();
  }
  const docIdx = text.search(/<!DOCTYPE html/i);
  if (docIdx !== -1) {
    return text.slice(docIdx).trim();
  }
  return text.trim();
}

export function buildClaudeSitePrompt(clinic) {
  const reviews = parseReviews(clinic);
  const reviewsBlock = reviews.length
    ? reviews.map((r, i) => `${i + 1}. "${r.text}" — ${r.author} (${r.rating}/5)`).join('\n')
    : 'Henüz çekilmiş yorum metni yok; kliniğin Google puanı ve güven vurgusuyla profesyonel hasta memnuniyeti kartları oluştur.';

  return `Sen Türkiye'deki veteriner klinikleri için yüksek dönüşümlü, modern, güven veren web siteleri tasarlayan kıdemli bir web tasarımcısı ve frontend geliştiricisin.

Aşağıdaki gerçek klinik bilgilerini kullanarak TEK DOSYA (self-contained) tam bir HTML5 web sitesi üret:

KLİNİK BİLGİLERİ:
- Klinik Adı: ${clinic.name}
- İlçe / Şehir: ${clinic.district}, İstanbul
- Adres: ${clinic.address || `${clinic.district}, İstanbul`}
- Telefon: ${clinic.phone || 'Belirtilmemiş'}
- WhatsApp Numarası (rakamlar): ${clinic.whatsapp_number || 'Yok'}
- Google Puanı: ${clinic.rating ? `${clinic.rating}/5 (${clinic.review_count || 0} yorum)` : 'Yeni Kayıt'}
- Çalışma Saatleri: ${clinic.opening_hours || 'Hafta içi & Cumartesi 09:00 - 20:00 (Acil Durumlar İçin Arayınız)'}
- Google Haritalar Linki: ${clinic.google_maps_url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${clinic.name} ${clinic.district} İstanbul`)}`}
- Hasta Yorumları:
${reviewsBlock}

TASARIM VE İÇERİK KURALLARI:
1. Yalnızca geçerli tek bir \`<!DOCTYPE html>\` dosyası döndür (başka açıklama metni ekleme).
2. Tailwind CSS CDN (\`<script src="https://cdn.tailwindcss.com"></script>\`) ve Google Fonts (\`Plus Jakarta Sans\`) kullan.
3. Renk paleti: Sıcak zümrüt yeşili (#0f766e), yumuşak krem/beyaz arka plan (#f8fafc / #ffffff) ve güven veren koyu arduvaz (#0f172a).
4. Bölümler:
   - Üst bar: Klinik adı, hızlı menü (Hizmetler, Hakkımızda, Yorumlar, İletişim) ve belirgin "Hemen Ara" / "WhatsApp Randevu" butonları.
   - Hero alanı: "${clinic.district} Bölgesinde Dostlarınız Güvende" temalı güçlü başlık, kliniğin adı, Google puan rozeti, randevu CTA butonları ve sağ tarafta temiz SVG/kart görselleştirmesi (harici kırık görsel URL'si kullanma, yüksek kaliteli inline SVG illüstrasyonlar ve CSS kartlar kullan!).
   - Hizmetler bölümü: Genel Muayene & Teşhis, Aşılama & Parazit Takibi, Cerrahi & Kısırlaştırma, Diş Sağlığı, Laboratuvar & Röntgen, Acil Müdahale.
   - Neden ${clinic.name}? (İlçe vurgulu güven kartları, şeffaf bilgilendirme, hijyenik klinik ortamı).
   - Hasta Sahibi Yorumları bölümü (yukarıdaki gerçek yorumları veya puan özetini şık kartlarda göster).
   - İletişim & Randevu Talebi formu (JavaScript ile form gönderildiğinde ekranda nazik bir "Talebiniz demo olarak kaydedildi, gerçek randevu için WhatsApp/Telefon kullanabilirsiniz" bildirimi göstersin) + çalışma saatleri + Google Haritalar yönlendirme linki.
   - Mobil cihazlar için alt kısımda sabit WhatsApp & Telefon hızlı erişim çubuğu.
   - Footer'da kliniğin adı, adresi ve sayfanın en altında küçük, şık bir rozet: "Bu web sitesi ${clinic.name} için özel olarak hazırlanmış canlı önizleme demosudur."
5. Tüm metinler akıcı, doğal ve profesyonel Türkçe olsun. Harici kırık resim linki (\`<img>\`) kesinlikle koyma; tüm ikonlar/görseller inline SVG veya CSS tasarım olsun.`;
}

/**
 * Deterministic fallback template used only if ANTHROPIC_API_KEY is missing or dry-run offline mode is requested.
 */
export function renderFallbackSiteHtml(clinic) {
  const name = escapeHtml(clinic.name);
  const district = escapeHtml(clinic.district || 'İstanbul');
  const address = escapeHtml(clinic.address || `${district}, İstanbul`);
  const phone = escapeHtml(clinic.phone || '+90 212 000 00 00');
  const telHref = (clinic.phone || '').replace(/[^\d+]/g, '');
  const waHref = clinic.whatsapp_number
    ? `https://wa.me/${clinic.whatsapp_number}?text=${encodeURIComponent(`Merhaba ${clinic.name}, randevu hakkında bilgi almak istiyorum.`)}`
    : '#iletisim';
  const mapsUrl = escapeHtml(
    clinic.google_maps_url ||
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${clinic.name} ${clinic.district} İstanbul`)}`
  );
  const ratingBadge = clinic.rating
    ? `${clinic.rating} ★ (${clinic.review_count || 0} Google Yorumu)`
    : `${district} Veteriner Kliniği`;
  const reviews = parseReviews(clinic);

  const reviewCards = (
    reviews.length
      ? reviews
      : [
          { author: 'Ayşe K.', rating: 5, text: 'Kedimizin muayenesi ve aşı sürecinde çok ilgili ve özenli davrandılar.' },
          { author: 'Mehmet T.', rating: 5, text: `${district} bölgesinde gönül rahatlığıyla tercih ettiğimiz temiz ve güvenilir bir klinik.` },
          { author: 'Zeynep D.', rating: 5, text: 'Acil durumumuzda hızlı müdahale ettiler, her detayı sabırla açıkladılar.' }
        ]
  )
    .map(
      (r) => `
      <div class="bg-white rounded-2xl p-6 shadow-sm border border-slate-100">
        <div class="text-amber-500 text-sm font-semibold mb-2">${'★'.repeat(Math.max(1, Math.min(5, Math.round(r.rating || 5))))}</div>
        <p class="text-slate-600 text-sm leading-relaxed mb-4">"${escapeHtml(r.text)}"</p>
        <div class="text-xs font-semibold text-slate-900">${escapeHtml(r.author)}</div>
      </div>`
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${name} | ${district} Veteriner Kliniği</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <style>
    body { font-family: 'Plus Jakarta Sans', system-ui, sans-serif; }
  </style>
</head>
<body class="bg-slate-50 text-slate-900 antialiased">
  <div class="bg-teal-900 text-teal-50 text-xs py-2 px-4 text-center">
    Bu sayfa <strong>${name}</strong> için özel hazırlanmış etkileşimli web sitesi demosudur.
  </div>

  <header class="sticky top-0 z-40 bg-white/95 backdrop-blur border-b border-slate-200">
    <div class="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
      <div class="flex items-center gap-3">
        <div class="w-10 h-10 rounded-xl bg-teal-600 text-white flex items-center justify-center font-bold text-lg shadow-sm">
          🐾
        </div>
        <div>
          <div class="font-bold text-slate-900 leading-tight">${name}</div>
          <div class="text-xs text-teal-700 font-medium">${district}, İstanbul</div>
        </div>
      </div>
      <nav class="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
        <a href="#hizmetler" class="hover:text-teal-700">Hizmetlerimiz</a>
        <a href="#yorumlar" class="hover:text-teal-700">Yorumlar</a>
        <a href="#iletisim" class="hover:text-teal-700">İletişim & Konum</a>
      </nav>
      <div class="flex items-center gap-2">
        ${
          telHref
            ? `<a href="tel:${escapeHtml(telHref)}" class="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-sm font-semibold transition">Hemen Ara</a>`
            : ''
        }
      </div>
    </div>
  </header>

  <section class="relative overflow-hidden bg-gradient-to-br from-teal-50 via-white to-emerald-50 py-16 sm:py-24">
    <div class="max-w-6xl mx-auto px-4 sm:px-6 grid lg:grid-cols-2 gap-12 items-center">
      <div>
        <span class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-teal-100 text-teal-800 text-xs font-semibold mb-6">
          <span>★</span> ${escapeHtml(ratingBadge)}
        </span>
        <h1 class="text-3xl sm:text-5xl font-extrabold text-slate-900 tracking-tight leading-tight mb-5">
          ${district} Bölgesinde Dostlarınız İçin Güvenilir Veteriner Bakımı
        </h1>
        <p class="text-slate-600 text-lg leading-relaxed mb-8">
          <strong>${name}</strong> olarak kedi, köpek ve egzotik dostlarınızın koruyucu hekimlik, teşhis, aşılama ve tedavi süreçlerinde modern donanım ve sevgi dolu yaklaşımla yanınızdayız.
        </p>
        <div class="flex flex-wrap gap-3">
          <a href="${waHref}" target="_blank" rel="noopener" class="px-6 py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-sm transition">
            WhatsApp ile Randevu Al
          </a>
          <a href="#iletisim" class="px-6 py-3.5 rounded-xl bg-white hover:bg-slate-100 text-slate-800 border border-slate-200 font-semibold transition">
            Adres ve Çalışma Saatleri
          </a>
        </div>
      </div>

      <div class="bg-white rounded-3xl p-8 shadow-xl border border-slate-100">
        <div class="grid grid-cols-2 gap-4">
          <div class="p-5 rounded-2xl bg-teal-50 border border-teal-100">
            <div class="text-2xl font-extrabold text-teal-800 mb-1">${clinic.rating || '4.9'} ★</div>
            <div class="text-xs text-teal-700 font-medium">Google Hasta Memnuniyeti</div>
          </div>
          <div class="p-5 rounded-2xl bg-amber-50 border border-amber-100">
            <div class="text-2xl font-extrabold text-amber-800 mb-1">7/24</div>
            <div class="text-xs text-amber-700 font-medium">Acil Danışma Desteği</div>
          </div>
          <div class="col-span-2 p-5 rounded-2xl bg-slate-50 border border-slate-100">
            <div class="text-xs uppercase tracking-wider text-slate-400 font-semibold mb-1">Klinik Adresi</div>
            <div class="text-sm font-medium text-slate-800">${address}</div>
            <div class="mt-3 text-sm font-semibold text-teal-700">${phone}</div>
          </div>
        </div>
      </div>
    </div>
  </section>

  <section id="hizmetler" class="py-16 max-w-6xl mx-auto px-4 sm:px-6">
    <div class="text-center max-w-2xl mx-auto mb-12">
      <h2 class="text-2xl sm:text-3xl font-bold text-slate-900 mb-3">Klinik Hizmetlerimiz</h2>
      <p class="text-slate-600 text-sm sm:text-base">Patili dostlarınızın yaşam kalitesini artırmak için kapsamlı veteriner hekimliği çözümleri.</p>
    </div>
    <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
      ${[
        ['Genel Muayene & Teşhis', 'Detaylı fiziksel muayene, kan tahlilleri ve erken tanı odaklı koruyucu hekimlik.'],
        ['Aşılama & Parazit Takibi', 'Kedi ve köpekler için kişiye özel dijital aşı takvimi ve iç/dış parazit uygulamaları.'],
        ['Cerrahi Operasyonlar', 'Steril ameliyathane koşullarında güvenli kısırlaştırma ve yumuşak doku cerrahisi.'],
        ['Ağız ve Diş Sağlığı', 'Ultrasonik diş taşı temizliği, periodontal tedavi ve ağız bakımı.'],
        ['Görüntüleme & Laboratuvar', 'Hızlı hemogram, biyokimya ve görüntüleme destekli anında teşhis.'],
        ['Beslenme & Bakım Danışmanlığı', 'Yaş, ırk ve sağlık durumuna uygun tıbbi mama ve bakım rehberliği.']
      ]
        .map(
          ([title, desc]) => `
        <div class="bg-white rounded-2xl p-6 border border-slate-100 shadow-sm hover:shadow-md transition">
          <div class="w-10 h-10 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center font-bold mb-4">✓</div>
          <h3 class="font-bold text-slate-900 mb-2">${title}</h3>
          <p class="text-sm text-slate-600 leading-relaxed">${desc}</p>
        </div>`
        )
        .join('')}
    </div>
  </section>

  <section id="yorumlar" class="py-16 bg-slate-100/70">
    <div class="max-w-6xl mx-auto px-4 sm:px-6">
      <h2 class="text-2xl sm:text-3xl font-bold text-slate-900 mb-8 text-center">Hasta Sahiplerimizin Deneyimleri</h2>
      <div class="grid md:grid-cols-3 gap-6">${reviewCards}</div>
    </div>
  </section>

  <section id="iletisim" class="py-16 max-w-6xl mx-auto px-4 sm:px-6">
    <div class="bg-white rounded-3xl shadow-sm border border-slate-200 p-8 sm:p-10 grid md:grid-cols-2 gap-10">
      <div>
        <h2 class="text-2xl font-bold text-slate-900 mb-4">İletişim ve Konum</h2>
        <p class="text-slate-600 text-sm mb-6">Randevu oluşturmak veya acil durumlarda bilgi almak için bize doğrudan ulaşabilirsiniz.</p>
        <div class="space-y-4 text-sm">
          <div><span class="font-semibold text-slate-900">Adres:</span> <span class="text-slate-600">${address}</span></div>
          <div><span class="font-semibold text-slate-900">Telefon:</span> <span class="text-slate-600">${phone}</span></div>
          <div><span class="font-semibold text-slate-900">Çalışma Saatleri:</span> <span class="text-slate-600">${escapeHtml(clinic.opening_hours || 'Hafta içi & Cumartesi 09:00 - 20:00')}</span></div>
        </div>
        <div class="mt-6">
          <a href="${mapsUrl}" target="_blank" rel="noopener" class="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800">
            Google Haritalar'da Yol Tarifi Al →
          </a>
        </div>
      </div>

      <form onsubmit="event.preventDefault(); document.getElementById('demoToast').classList.remove('hidden');" class="space-y-4">
        <h3 class="font-bold text-slate-900">Hızlı Randevu Talebi</h3>
        <input type="text" required placeholder="Adınız Soyadınız" class="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm" />
        <input type="tel" required placeholder="Telefon Numaranız" class="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm" />
        <textarea rows="3" placeholder="Dostunuzun türü ve şikayeti / aşı talebi" class="w-full px-4 py-2.5 rounded-xl border border-slate-200 text-sm"></textarea>
        <button type="submit" class="w-full py-3 rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-semibold text-sm">Randevu Talebi Gönder</button>
        <p id="demoToast" class="hidden text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
          Önizleme modunda talep simüle edildi. Canlı yayında talepler doğrudan kliniğinizin WhatsApp/E-posta adresine iletilir.
        </p>
      </form>
    </div>
  </section>

  <footer class="border-t border-slate-200 py-8 text-center text-xs text-slate-500">
    © ${new Date().getFullYear()} ${name} — ${district}, İstanbul • Özel Web Sitesi Demo Tasarımı
  </footer>
</body>
</html>`;
}

/**
 * Captures a 1200x750 preview PNG of the generated clinic website so it can be
 * embedded inside outreach emails as a visual demo card.
 */
export async function captureSiteScreenshot(htmlPath, screenshotPath, browserExecutablePath = '') {
  const executablePath = findBrowserExecutable(browserExecutablePath);
  const launchOpts = {
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage']
  };
  if (executablePath) {
    launchOpts.executablePath = executablePath;
  } else {
    launchOpts.channel = 'msedge';
  }

  let browser;
  try {
    browser = await chromium.launch(launchOpts);
    const page = await browser.newPage({ viewport: { width: 1200, height: 750 } });
    const fileUrl = `file:///${htmlPath.replace(/\\/g, '/')}`;
    await page.goto(fileUrl, { waitUntil: 'networkidle', timeout: 25000 }).catch(() => {});
    await page.waitForTimeout(800);
    await page.screenshot({ path: screenshotPath, type: 'png' });
    return screenshotPath;
  } catch {
    return '';
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

/**
 * Generates a personalized website for the given clinic via Claude API (or fallback if no API key).
 */
export async function generateClinicWebsite(clinic, { useFallbackIfNoKey = true } = {}) {
  const cfg = getConfig();
  const slug = `${slugifyTurkish(clinic.name)}-${clinic.id}`;
  const siteDir = path.join(cfg.generatedSitesDir, slug);
  fs.mkdirSync(siteDir, { recursive: true });

  const htmlPath = path.join(siteDir, 'index.html');
  const screenshotPath = path.join(siteDir, 'preview.png');

  let htmlContent = '';
  let modelUsed = 'fallback-template';

  if (cfg.anthropicApiKey) {
    const client = new Anthropic({ apiKey: cfg.anthropicApiKey });
    const prompt = buildClaudeSitePrompt(clinic);

    const response = await client.messages.create({
      model: cfg.claudeModel,
      max_tokens: 8000,
      temperature: 0.4,
      messages: [{ role: 'user', content: prompt }]
    });

    const rawText = (response.content || [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n');

    htmlContent = extractHtmlFromClaudeResponse(rawText);
    modelUsed = cfg.claudeModel;

    if (!htmlContent.toLowerCase().includes('<html')) {
      htmlContent = renderFallbackSiteHtml(clinic);
      modelUsed = `${cfg.claudeModel}+fallback`;
    }
  } else {
    if (!useFallbackIfNoKey) {
      throw new Error('ANTHROPIC_API_KEY tanımlı değil.');
    }
    htmlContent = renderFallbackSiteHtml(clinic);
  }

  fs.writeFileSync(htmlPath, htmlContent, 'utf8');
  const capturedPath = await captureSiteScreenshot(htmlPath, screenshotPath, cfg.browserExecutablePath);

  return {
    slug,
    siteDir,
    htmlPath,
    screenshotPath: capturedPath,
    claudeModel: modelUsed,
    promptSummary: `${clinic.name} (${clinic.district}) için kişiselleştirilmiş veteriner web sitesi`
  };
}
