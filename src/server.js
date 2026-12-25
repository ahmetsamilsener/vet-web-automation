import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { getConfig, getPublicConfigStatus } from './config.js';
import { AutomationDatabase } from './db/database.js';
import { AutomationPipeline } from './services/pipeline.js';
import { ISTANBUL_DISTRICTS } from './utils/istanbul.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '../public');

function csvEscape(value = '') {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function createApp(customDb = null) {
  const cfg = getConfig();
  const db = customDb || new AutomationDatabase(cfg.dbPath);
  const pipeline = new AutomationPipeline(db);

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  app.use(express.static(PUBLIC_DIR));

  // Serve generated live clinic demo websites & preview screenshots
  app.get('/demo/:slug', (req, res) => {
    const slug = String(req.params.slug || '').replace(/[^a-z0-9-]/gi, '');
    const htmlPath = path.join(cfg.generatedSitesDir, slug, 'index.html');
    if (!fs.existsSync(htmlPath)) {
      return res.status(404).send('Demo sitesi bulunamadı.');
    }
    return res.sendFile(htmlPath);
  });

  app.get('/demo/:slug/preview.png', (req, res) => {
    const slug = String(req.params.slug || '').replace(/[^a-z0-9-]/gi, '');
    const imgPath = path.join(cfg.generatedSitesDir, slug, 'preview.png');
    if (!fs.existsSync(imgPath)) {
      return res.status(404).send('Önizleme görseli bulunamadı.');
    }
    return res.sendFile(imgPath);
  });

  // Dashboard status & stats
  app.get('/api/status', (_req, res) => {
    res.json({
      stats: db.getStats(),
      config: getPublicConfigStatus(),
      districts: ISTANBUL_DISTRICTS,
      logs: db.listJobLogs(20)
    });
  });

  // List Istanbul veterinary clinics without a website
  app.get('/api/clinics', (req, res) => {
    const clinics = db.listClinics({
      district: req.query.district || '',
      status: req.query.status || '',
      onlyWithoutWebsite: req.query.all !== 'true',
      search: req.query.search || '',
      limit: Number(req.query.limit) || 300
    });
    res.json({ clinics });
  });

  // Export collected no-website clinics list as UTF-8 BOM CSV
  app.get('/api/clinics/export.csv', (req, res) => {
    const clinics = db.listClinics({
      district: req.query.district || '',
      onlyWithoutWebsite: true,
      limit: 5000
    });

    const headers = [
      'ID',
      'Klinik Adı',
      'İlçe',
      'Adres',
      'Telefon',
      'WhatsApp',
      'E-posta',
      'Puan',
      'Yorum Sayısı',
      'Durum',
      'Demo Linki',
      'Google Haritalar URL'
    ];

    const rows = clinics.map((c) =>
      [
        c.id,
        c.name,
        c.district,
        c.address,
        c.phone,
        c.whatsapp_number,
        c.email,
        c.rating ?? '',
        c.review_count,
        c.status,
        c.demo_live_url || '',
        c.google_maps_url
      ]
        .map(csvEscape)
        .join(',')
    );

    const csvContent = '\uFEFF' + [headers.map(csvEscape).join(','), ...rows].join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="istanbul-websiz-veterinerler.csv"');
    res.send(csvContent);
  });

  // Collect leads from Google Maps
  app.post('/api/clinics/collect', async (req, res) => {
    try {
      const { districts = ['Kadıköy'], provider = 'auto', maxPerDistrict = 15 } = req.body || {};
      const result = await pipeline.collectLeads({
        districts: Array.isArray(districts) ? districts : [districts],
        provider,
        maxPerDistrict: Math.min(60, Math.max(1, Number(maxPerDistrict) || 15))
      });
      res.json({ ok: true, result });
    } catch (err) {
      db.logJob('collect_leads', 'error', err.message);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  // Import clinics manually or from CSV/JSON export
  app.post('/api/clinics/import', (req, res) => {
    try {
      const records = Array.isArray(req.body?.records) ? req.body.records : [];
      const result = pipeline.importClinics(records);
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err.message });
    }
  });

  // Update clinic email/phone/whatsapp/opt-out
  app.patch('/api/clinics/:id', (req, res) => {
    const id = Number(req.params.id);
    const updated = db.updateClinicContact(id, req.body || {});
    if (!updated) {
      return res.status(404).json({ ok: false, error: 'Klinik bulunamadı.' });
    }
    return res.json({ ok: true, clinic: updated });
  });

  // Generate Claude demo websites + auto-deploy + create draft outreach messages
  app.post('/api/demos/generate', async (req, res) => {
    try {
      const { clinicIds = [], channels = ['email', 'whatsapp'], deploy = true } = req.body || {};
      if (!Array.isArray(clinicIds) || clinicIds.length === 0) {
        return res.status(400).json({ ok: false, error: 'En az bir klinik seçmelisiniz.' });
      }
      const results = await pipeline.generateDemosAndDrafts(clinicIds.map(Number), {
        channels,
        deploy
      });
      return res.json({ ok: true, results });
    } catch (err) {
      db.logJob('generate_demos', 'error', err.message);
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  // List outreach messages
  app.get('/api/messages', (req, res) => {
    const messages = db.listMessages({
      status: req.query.status || '',
      channel: req.query.channel || '',
      limit: Number(req.query.limit) || 300
    });
    res.json({ messages });
  });

  // Edit draft message text/subject/recipient before approving
  app.patch('/api/messages/:id', (req, res) => {
    const id = Number(req.params.id);
    const updated = db.updateMessageContent(id, req.body || {});
    if (!updated) {
      return res.status(404).json({ ok: false, error: 'Mesaj bulunamadı veya zaten gönderilmiş.' });
    }
    return res.json({ ok: true, message: updated });
  });

  // Approve messages
  app.post('/api/messages/approve', (req, res) => {
    const ids = Array.isArray(req.body?.messageIds) ? req.body.messageIds.map(Number) : [];
    const approvedCount = db.approveMessages(ids);
    res.json({ ok: true, approvedCount });
  });

  // Reject messages
  app.post('/api/messages/reject', (req, res) => {
    const ids = Array.isArray(req.body?.messageIds) ? req.body.messageIds.map(Number) : [];
    const rejectedCount = db.rejectMessages(ids);
    res.json({ ok: true, rejectedCount });
  });

  // Send ONLY approved messages
  app.post('/api/messages/send', async (req, res) => {
    try {
      const ids = Array.isArray(req.body?.messageIds) ? req.body.messageIds.map(Number) : [];
      const dryRunOverride =
        typeof req.body?.dryRun === 'boolean' ? req.body.dryRun : undefined;

      const outcomes = await pipeline.sendApprovedMessages(ids, { dryRunOverride });
      res.json({ ok: true, outcomes });
    } catch (err) {
      db.logJob('send_messages', 'error', err.message);
      res.status(500).json({ ok: false, error: err.message });
    }
  });

  return { app, db, pipeline };
}

// Start HTTP server when executed directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const cfg = getConfig();
  const { app } = createApp();
  app.listen(cfg.port, () => {
    console.log(`\n🐾 VetDijital Otomasyon Paneli çalışıyor: http://localhost:${cfg.port}`);
    console.log(`   Mod: ${cfg.dryRun ? 'DRY-RUN (Güvenli Test Modu)' : 'CANLI GÖNDERİM'}`);
  });
}
