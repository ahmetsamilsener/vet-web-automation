import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PROJECT_ROOT = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(PROJECT_ROOT, '.env') });

function parseBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).toLowerCase() === 'true' || value === '1';
}

function parseNum(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function getConfig() {
  const dbPathRaw = process.env.DB_PATH || './data/automation.db';
  const dbPath = path.isAbsolute(dbPathRaw)
    ? dbPathRaw
    : path.resolve(PROJECT_ROOT, dbPathRaw);

  const port = parseNum(process.env.PORT, 3000);

  return {
    port,
    publicBaseUrl: (process.env.PUBLIC_BASE_URL || `http://localhost:${port}`).replace(/\/+$/, ''),
    dryRun: parseBool(process.env.DRY_RUN, true),
    dbPath,
    generatedSitesDir: path.join(PROJECT_ROOT, 'generated-sites'),

    anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
    claudeModel: process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514',

    googlePlacesApiKey: process.env.GOOGLE_PLACES_API_KEY || '',
    browserExecutablePath: process.env.BROWSER_EXECUTABLE_PATH || '',
    scrapeProvider: process.env.SCRAPE_PROVIDER || 'auto',

    deployProvider: process.env.DEPLOY_PROVIDER || 'local',
    vercelToken: process.env.VERCEL_TOKEN || '',
    vercelProjectPrefix: process.env.VERCEL_PROJECT_PREFIX || 'vet-demo',
    netlifyAuthToken: process.env.NETLIFY_AUTH_TOKEN || '',

    emailProvider: process.env.EMAIL_PROVIDER || 'smtp',
    emailFrom: process.env.EMAIL_FROM || 'VetDijital Stüdyo <merhaba@example.com>',
    emailReplyTo: process.env.EMAIL_REPLY_TO || '',
    smtpHost: process.env.SMTP_HOST || 'smtp.gmail.com',
    smtpPort: parseNum(process.env.SMTP_PORT, 587),
    smtpSecure: parseBool(process.env.SMTP_SECURE, false),
    smtpUser: process.env.SMTP_USER || '',
    smtpPass: process.env.SMTP_PASS || '',
    resendApiKey: process.env.RESEND_API_KEY || '',

    whatsappProvider: process.env.WHATSAPP_PROVIDER || 'cloud_api',
    whatsappAccessToken: process.env.WHATSAPP_ACCESS_TOKEN || '',
    whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
    whatsappTemplateName: process.env.WHATSAPP_TEMPLATE_NAME || '',
    whatsappTemplateLang: process.env.WHATSAPP_TEMPLATE_LANG || 'tr',
    twilioAccountSid: process.env.TWILIO_ACCOUNT_SID || '',
    twilioAuthToken: process.env.TWILIO_AUTH_TOKEN || '',
    twilioWhatsappFrom: process.env.TWILIO_WHATSAPP_FROM || '',

    maxDailyEmails: parseNum(process.env.MAX_DAILY_EMAILS, 30),
    maxDailyWhatsapp: parseNum(process.env.MAX_DAILY_WHATSAPP, 30),
    sendDelayMs: parseNum(process.env.SEND_DELAY_MS, 3000),
    agencyName: process.env.AGENCY_NAME || 'VetDijital Stüdyo',
    agencyContactPhone: process.env.AGENCY_CONTACT_PHONE || '+90 555 000 00 00'
  };
}

export function getPublicConfigStatus() {
  const cfg = getConfig();
  return {
    dryRun: cfg.dryRun,
    publicBaseUrl: cfg.publicBaseUrl,
    claudeConfigured: Boolean(cfg.anthropicApiKey),
    claudeModel: cfg.claudeModel,
    googlePlacesConfigured: Boolean(cfg.googlePlacesApiKey),
    scrapeProvider: cfg.scrapeProvider,
    deployProvider: cfg.deployProvider,
    vercelConfigured: Boolean(cfg.vercelToken),
    netlifyConfigured: Boolean(cfg.netlifyAuthToken),
    emailProvider: cfg.emailProvider,
    emailConfigured:
      cfg.emailProvider === 'resend'
        ? Boolean(cfg.resendApiKey)
        : Boolean(cfg.smtpHost && cfg.smtpUser && cfg.smtpPass),
    whatsappProvider: cfg.whatsappProvider,
    whatsappConfigured:
      cfg.whatsappProvider === 'twilio'
        ? Boolean(cfg.twilioAccountSid && cfg.twilioAuthToken && cfg.twilioWhatsappFrom)
        : Boolean(cfg.whatsappAccessToken && cfg.whatsappPhoneNumberId),
    maxDailyEmails: cfg.maxDailyEmails,
    maxDailyWhatsapp: cfg.maxDailyWhatsapp,
    agencyName: cfg.agencyName
  };
}
