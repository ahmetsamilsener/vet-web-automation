import fs from 'node:fs';
import nodemailer from 'nodemailer';
import { getConfig } from '../config.js';

/**
 * Sends an approved email message via SMTP (Nodemailer) or Resend API.
 * Attaches the site preview screenshot inline (CID) if available.
 */
export async function sendEmailMessage(message, { dryRunOverride } = {}) {
  const cfg = getConfig();
  const isDryRun = dryRunOverride !== undefined ? dryRunOverride : cfg.dryRun;

  if (!message.recipient || !message.recipient.includes('@')) {
    throw new Error('Geçerli alıcı e-posta adresi bulunamadı.');
  }

  if (isDryRun) {
    return {
      dryRun: true,
      provider: cfg.emailProvider,
      messageId: `dryrun-email-${Date.now()}`
    };
  }

  const hasScreenshot = Boolean(message.screenshot_path && fs.existsSync(message.screenshot_path));

  if (cfg.emailProvider === 'resend') {
    if (!cfg.resendApiKey) {
      throw new Error('RESEND_API_KEY tanımlı değil.');
    }

    const attachments = [];
    let htmlBody = message.body_html || '';

    if (hasScreenshot) {
      const content = fs.readFileSync(message.screenshot_path).toString('base64');
      attachments.push({
        filename: 'website-demo-onizleme.png',
        content,
        content_id: 'vet-site-preview'
      });
    } else {
      htmlBody = htmlBody.replace(/<img[^>]*src="cid:vet-site-preview"[^>]*>/gi, '');
    }

    const payload = {
      from: cfg.emailFrom,
      to: [message.recipient],
      subject: message.subject,
      html: htmlBody,
      text: message.body_text
    };
    if (cfg.emailReplyTo) payload.reply_to = cfg.emailReplyTo;
    if (attachments.length) payload.attachments = attachments;

    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.resendApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Resend API hatası (${resp.status}): ${errText}`);
    }

    const data = await resp.json();
    return {
      dryRun: false,
      provider: 'resend',
      messageId: data.id || ''
    };
  }

  // Default: SMTP / Gmail via Nodemailer
  if (!cfg.smtpHost || !cfg.smtpUser || !cfg.smtpPass) {
    throw new Error('SMTP ayarları (SMTP_HOST, SMTP_USER, SMTP_PASS) eksik.');
  }

  const transporter = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpSecure,
    auth: {
      user: cfg.smtpUser,
      pass: cfg.smtpPass
    }
  });

  const attachments = [];
  let htmlBody = message.body_html || '';

  if (hasScreenshot) {
    attachments.push({
      filename: 'website-demo-onizleme.png',
      path: message.screenshot_path,
      cid: 'vet-site-preview'
    });
  } else {
    htmlBody = htmlBody.replace(/<img[^>]*src="cid:vet-site-preview"[^>]*>/gi, '');
  }

  const info = await transporter.sendMail({
    from: cfg.emailFrom,
    replyTo: cfg.emailReplyTo || undefined,
    to: message.recipient,
    subject: message.subject,
    text: message.body_text,
    html: htmlBody,
    attachments
  });

  return {
    dryRun: false,
    provider: 'smtp',
    messageId: info.messageId || ''
  };
}
