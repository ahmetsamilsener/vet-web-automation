import fs from 'node:fs';
import { getConfig } from '../config.js';
import { escapeHtml } from '../utils/istanbul.js';

/**
 * Composes personalized Email (subject, plain text, rich HTML with demo preview card)
 * and WhatsApp message for a veterinary clinic and its generated live demo URL.
 */
export function composeOutreachMessages(clinic, demo) {
  const cfg = getConfig();
  const demoUrl = demo?.live_url || `${cfg.publicBaseUrl}/demo/${demo?.slug || ''}`;
  const hasScreenshot = Boolean(demo?.screenshot_path && fs.existsSync(demo.screenshot_path));
  const previewImgSrc = hasScreenshot ? 'cid:vet-site-preview' : '';
  const hostedPreviewUrl =
    demo?.deploy_provider && demo.deploy_provider !== 'local'
      ? `${demoUrl.replace(/\/+$/, '')}/preview.png`
      : `${cfg.publicBaseUrl}/demo/${demo?.slug || ''}/preview.png`;

  const ratingSentence = clinic.rating
    ? `Google Haritalar'daki ${clinic.rating} yıldızlı (${clinic.review_count || 0} yorum) güçlü hasta memnuniyetinizi`
    : `${clinic.district} bölgesindeki veteriner hizmetlerinizi`;

  const subject = `${clinic.name} için hazırladığımız özel web sitesi demosu hazır`;

  const emailText = [
    `Merhaba ${clinic.name} Ekibi,`,
    '',
    `${clinic.district} bölgesinde Google Haritalar profilinizi incelerken kliniğinizin henüz aktif bir web sitesine sahip olmadığını fark ettik.`,
    `${ratingSentence} dijital ortamda daha görünür kılmak ve randevu taleplerini doğrudan WhatsApp'ınıza yönlendirmek için kliniğinize özel bir web sitesi demosu hazırladık.`,
    '',
    `Canlı Demo Linkiniz: ${demoUrl}`,
    '',
    'Hazırladığımız demoda kliniğinizin adresi, telefon/WhatsApp randevu butonları, hizmet alanları ve Google yorumlarınız yer almaktadır.',
    'Beğenmeniz halinde alan adınıza özel olarak aynı gün yayına alabiliriz.',
    '',
    `Saygılarımızla,`,
    `${cfg.agencyName}`,
    `${cfg.agencyContactPhone}`,
    '',
    'Bu bilgilendirmeyi bir daha almak istemiyorsanız "İPTAL" yanıtı verebilirsiniz.'
  ].join('\n');

  const previewCardHtml = previewImgSrc
    ? `
      <div style="margin:24px 0;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;background:#ffffff;">
        <a href="${escapeHtml(demoUrl)}" target="_blank" rel="noopener" style="display:block;text-decoration:none;">
          <img src="${previewImgSrc}" alt="${escapeHtml(clinic.name)} Web Sitesi Önizlemesi" style="display:block;width:100%;height:auto;border-bottom:1px solid #e2e8f0;" />
        </a>
        <div style="padding:16px 20px;background:#f8fafc;display:flex;align-items:center;justify-content:space-between;">
          <div style="font-size:13px;color:#334155;">
            <strong style="color:#0f172a;display:block;">${escapeHtml(clinic.name)} — Canlı Demo Tasarımı</strong>
            <span>${escapeHtml(clinic.district)}, İstanbul • Mobil & WhatsApp Uyumlu</span>
          </div>
        </div>
      </div>`
    : `
      <div style="margin:24px 0;padding:20px;border:1px solid #cbd5e1;border-radius:16px;background:linear-gradient(135deg,#f0fdfa,#ecfdf5);">
        <div style="font-size:12px;font-weight:700;color:#0f766e;text-transform:uppercase;letter-spacing:0.06em;">Özel Demo Hazır</div>
        <div style="font-size:18px;font-weight:700;color:#0f172a;margin:6px 0;">${escapeHtml(clinic.name)} Web Sitesi Önizlemesi</div>
        <div style="font-size:13px;color:#475569;">${escapeHtml(clinic.district)} odaklı, WhatsApp randevu butonlu, mobil uyumlu klinik vitrini.</div>
        ${hasScreenshot ? `<div style="margin-top:12px;font-size:12px;color:#64748b;">Önizleme görseli: ${escapeHtml(hostedPreviewUrl)}</div>` : ''}
      </div>`;

  const emailHtml = `<!DOCTYPE html>
<html lang="tr">
<head><meta charset="UTF-8" /></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:'Segoe UI',Arial,sans-serif;color:#1e293b;">
  <div style="max-width:620px;margin:24px auto;background:#ffffff;border-radius:20px;overflow:hidden;border:1px solid #e2e8f0;">
    <div style="background:#0f766e;padding:24px 28px;color:#ffffff;">
      <div style="font-size:12px;opacity:0.9;letter-spacing:0.05em;text-transform:uppercase;">${escapeHtml(cfg.agencyName)}</div>
      <h1 style="margin:6px 0 0;font-size:20px;line-height:1.35;">${escapeHtml(clinic.name)} İçin Özel Web Sitesi Demosu</h1>
    </div>
    <div style="padding:28px;font-size:15px;line-height:1.65;">
      <p style="margin-top:0;">Merhaba <strong>${escapeHtml(clinic.name)}</strong> Ekibi,</p>
      <p>
        <strong>${escapeHtml(clinic.district)}</strong> bölgesinde Google Haritalar profilinizi incelerken kliniğinizin henüz aktif bir web sitesine sahip olmadığını gördük.
        ${escapeHtml(ratingSentence)} daha fazla evcil hayvan sahibine ulaştırmak için kliniğinize özel çalışan bir <strong>web sitesi demosu</strong> hazırladık.
      </p>

      ${previewCardHtml}

      <div style="text-align:center;margin:26px 0;">
        <a href="${escapeHtml(demoUrl)}" target="_blank" rel="noopener"
           style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:700;padding:14px 28px;border-radius:12px;font-size:15px;">
          Canlı Web Sitesi Demosunu İncele →
        </a>
      </div>

      <p style="font-size:14px;color:#475569;">
        Demoda adresiniz, çalışma saatleriniz, hizmet başlıklarınız ve tek tıkla WhatsApp randevu bağlantınız hazır durumdadır.
        Dilerseniz kliniğinize özel alan adıyla aynı gün yayına alabilir veya istediğiniz revizeleri ücretsiz uygulayabiliriz.
      </p>

      <p style="margin-bottom:0;">
        Saygılarımızla,<br/>
        <strong>${escapeHtml(cfg.agencyName)}</strong><br/>
        <span style="font-size:13px;color:#64748b;">${escapeHtml(cfg.agencyContactPhone)}</span>
      </p>
    </div>
    <div style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;text-align:center;">
      Bu mesaj ${escapeHtml(clinic.name)} Google Haritalar iletişim bilgileri üzerinden hazırlanmıştır.
      Gelecekte bilgilendirme almak istemiyorsanız bu e-postayı "İPTAL" yazarak yanıtlayabilirsiniz.
    </div>
  </div>
</body>
</html>`;

  const whatsappText = [
    `Merhaba ${clinic.name} ekibi 👋`,
    `${clinic.district} bölgesindeki Google Haritalar profilinizi incelerken kliniğinizin web sitesi olmadığını fark ettik ve sizin için özel bir demo site hazırladık:`,
    ``,
    `🔗 Canlı Demo: ${demoUrl}`,
    ``,
    `İçerisinde tek tıkla WhatsApp randevu butonu, hizmetleriniz ve harita konumunuz hazır. İnceleyip beğenirseniz aynı gün kliniğinizin adıyla yayına alabiliriz.`,
    ``,
    `Bilgilendirme almak istemezseniz İPTAL yazabilirsiniz.`
  ].join('\n');

  return {
    demoUrl,
    email: {
      subject,
      body_text: emailText,
      body_html: emailHtml,
      screenshot_path: demo?.screenshot_path || ''
    },
    whatsapp: {
      body_text: whatsappText
    }
  };
}
