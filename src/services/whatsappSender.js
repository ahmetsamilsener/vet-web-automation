import { getConfig } from '../config.js';

/**
 * Sends an approved WhatsApp message via Official Meta WhatsApp Cloud API or Twilio.
 */
export async function sendWhatsappMessage(message, { clinicName = '', dryRunOverride } = {}) {
  const cfg = getConfig();
  const isDryRun = dryRunOverride !== undefined ? dryRunOverride : cfg.dryRun;

  const toDigits = String(message.recipient || '').replace(/\D/g, '');
  if (!toDigits || toDigits.length < 11) {
    throw new Error('Geçerli WhatsApp mobil numarası (905xxxxxxxxx) bulunamadı.');
  }

  if (isDryRun) {
    return {
      dryRun: true,
      provider: cfg.whatsappProvider,
      messageId: `dryrun-wa-${Date.now()}`
    };
  }

  if (cfg.whatsappProvider === 'twilio') {
    if (!cfg.twilioAccountSid || !cfg.twilioAuthToken || !cfg.twilioWhatsappFrom) {
      throw new Error('Twilio WhatsApp ayarları eksik.');
    }

    const endpoint = `https://api.twilio.com/2010-04-01/Accounts/${cfg.twilioAccountSid}/Messages.json`;
    const authHeader = Buffer.from(`${cfg.twilioAccountSid}:${cfg.twilioAuthToken}`).toString('base64');

    const form = new URLSearchParams();
    form.set('From', cfg.twilioWhatsappFrom.startsWith('whatsapp:') ? cfg.twilioWhatsappFrom : `whatsapp:${cfg.twilioWhatsappFrom}`);
    form.set('To', `whatsapp:+${toDigits}`);
    form.set('Body', message.body_text);

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: form.toString()
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Twilio WhatsApp hatası (${resp.status}): ${errText}`);
    }

    const data = await resp.json();
    return {
      dryRun: false,
      provider: 'twilio',
      messageId: data.sid || ''
    };
  }

  // Default: Official Meta WhatsApp Business Cloud API
  if (!cfg.whatsappAccessToken || !cfg.whatsappPhoneNumberId) {
    throw new Error('Meta WhatsApp Cloud API ayarları (WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID) eksik.');
  }

  const endpoint = `https://graph.facebook.com/v21.0/${cfg.whatsappPhoneNumberId}/messages`;

  // Cold business-initiated conversations on Meta Cloud API normally require an approved template.
  // If WHATSAPP_TEMPLATE_NAME is configured, we send a template with clinic_name & demo_url parameters;
  // otherwise we send a direct text message (valid for 24h session windows / sandbox testing).
  const payload = cfg.whatsappTemplateName
    ? {
        messaging_product: 'whatsapp',
        to: toDigits,
        type: 'template',
        template: {
          name: cfg.whatsappTemplateName,
          language: { code: cfg.whatsappTemplateLang || 'tr' },
          components: [
            {
              type: 'body',
              parameters: [
                { type: 'text', text: clinicName || 'Veteriner Kliniği' },
                { type: 'text', text: message.demo_url || '' }
              ]
            }
          ]
        }
      }
    : {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: toDigits,
        type: 'text',
        text: {
          preview_url: true,
          body: message.body_text
        }
      };

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.whatsappAccessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`WhatsApp Cloud API hatası (${resp.status}): ${errText}`);
  }

  const data = await resp.json();
  return {
    dryRun: false,
    provider: 'cloud_api',
    messageId: data.messages?.[0]?.id || ''
  };
}
