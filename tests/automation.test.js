import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { PassThrough } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import {
  ISTANBUL_DISTRICTS,
  normalizeTurkishPhone,
  slugifyTurkish,
  detectDistrict
} from '../src/utils/istanbul.js';
import { filterClinicsWithoutWebsite, parseImportedClinics } from '../src/services/googleMapsScraper.js';
import { AutomationDatabase } from '../src/db/database.js';
import { AutomationPipeline } from '../src/services/pipeline.js';
import { createApp } from '../src/server.js';

describe('İstanbul & Telefon Yardımcıları', () => {
  test('39 İstanbul ilçesini içerir', () => {
    assert.equal(ISTANBUL_DISTRICTS.length, 39);
    assert.ok(ISTANBUL_DISTRICTS.includes('Kadıköy'));
    assert.ok(ISTANBUL_DISTRICTS.includes('Beşiktaş'));
  });

  test('Türkçe slug dönüşümü doğru çalışır', () => {
    assert.equal(slugifyTurkish('Şişli Çiçek Veteriner Kliniği'), 'sisli-cicek-veteriner-klinigi');
  });

  test('Mobil ve sabit telefonları WhatsApp için doğru ayrıştırır', () => {
    const mobile = normalizeTurkishPhone('0532 410 22 10');
    assert.equal(mobile.isMobile, true);
    assert.equal(mobile.whatsappDigits, '905324102210');
    assert.equal(mobile.formatted, '+90 532 410 22 10');

    const landline = normalizeTurkishPhone('(0216) 345 67 89');
    assert.equal(landline.isMobile, false);
    assert.equal(landline.whatsappDigits, '');
  });

  test('Adresten İstanbul ilçesini tespit eder', () => {
    assert.equal(detectDistrict('Caferağa Mah. Moda Cad. Kadıköy/İstanbul'), 'Kadıköy');
  });
});

describe('Web Sitesi Olmayan Klinik Filtreleme', () => {
  test('Web sitesi olan klinikleri eler, olmayanları tutar', () => {
    const filtered = filterClinicsWithoutWebsite([
      { name: 'Sitesi Var Vet', website_url: 'https://example.com', phone: '05321112233' },
      { name: 'Sitesi Yok Vet', website_url: '', phone: '05334445566' },
      { name: 'Boşluklu Yok Vet', website_url: '   ', phone: '02123334455' }
    ]);
    assert.equal(filtered.length, 2);
    assert.equal(filtered[0].name, 'Sitesi Yok Vet');
    assert.equal(filtered[0].whatsapp_number, '905334445566');
    assert.equal(filtered[1].whatsapp_number, '');
  });

  test('parseImportedClinics Türkçe alan adlarını eşler', () => {
    const parsed = parseImportedClinics([
      { klinik_adi: 'Patiler Vet', ilce: 'Üsküdar', telefon: '05421112233', website: '' },
      { klinik_adi: 'Elit Vet', ilce: 'Şişli', telefon: '05321112233', website: 'https://elitvet.com' }
    ]);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].name, 'Patiler Vet');
    assert.equal(parsed[0].district, 'Üsküdar');
  });
});

describe('Otomasyon Pipeline & Onay Kapısı', () => {
  test('Onaylanmayan taslak mesajlar gönderilmez, onay sonrası dry-run çalışır', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vet-auto-test-'));
    const dbPath = path.join(tempDir, 'test.db');
    const prevKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;

    const db = new AutomationDatabase(dbPath);
    const pipeline = new AutomationPipeline(db);

    try {
      const imp = pipeline.importClinics([
        {
          name: 'Moda Patiler Veteriner Kliniği',
          district: 'Kadıköy',
          address: 'Moda Cad. No:10 Kadıköy/İstanbul',
          phone: '0532 555 44 33',
          email: 'moda@example.com',
          rating: 4.9,
          review_count: 55
        },
        {
          name: 'Sitesi Olan Klinik',
          district: 'Beşiktaş',
          website_url: 'https://var.example.com',
          phone: '0532 000 00 00'
        }
      ]);

      assert.equal(imp.totalImported, 1);

      const clinics = db.listClinics();
      assert.equal(clinics.length, 1);

      const demos = await pipeline.generateDemosAndDrafts([clinics[0].id], {
        channels: ['email', 'whatsapp'],
        deploy: false
      });

      assert.equal(demos.length, 1);
      assert.ok(demos[0].liveUrl.includes('/demo/moda-patiler-veteriner-klinigi-'));
      fs.rmSync(path.join(process.cwd(), 'generated-sites', path.basename(demos[0].liveUrl)), {
        recursive: true,
        force: true
      });

      const drafts = db.listMessages({ status: 'draft' });
      assert.equal(drafts.length, 2);

      // Verify approval gate: trying to send draft IDs before approval must skip them
      const blockedOutcomes = await pipeline.sendApprovedMessages(
        drafts.map((d) => d.id),
        { dryRunOverride: true }
      );
      assert.ok(blockedOutcomes.every((o) => o.status === 'skipped'));

      // Approve and test dry-run send
      const approvedCount = db.approveMessages(drafts.map((d) => d.id));
      assert.equal(approvedCount, 2);

      const sentOutcomes = await pipeline.sendApprovedMessages([], { dryRunOverride: true });
      assert.equal(sentOutcomes.length, 2);
      assert.ok(sentOutcomes.every((o) => o.status === 'dry_run_ok'));
    } finally {
      db.close();
      if (prevKey !== undefined) process.env.ANTHROPIC_API_KEY = prevKey;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

function invokeApp(app, method, urlPath, bodyObj = null) {
  return new Promise((resolve, reject) => {
    const socket = new PassThrough();
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = urlPath;
    req.headers = { host: 'localhost' };

    if (bodyObj !== null) {
      const payload = Buffer.from(JSON.stringify(bodyObj), 'utf8');
      req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(payload.length);
      req.push(payload);
    }
    req.push(null);

    const res = new http.ServerResponse(req);
    const chunks = [];
    res.assignSocket(socket);
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      return origWrite(chunk, encoding, cb);
    };
    res.end = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      const raw = Buffer.concat(chunks).toString('utf8');
      // ServerResponse writes HTTP headers when assigned a socket; strip header block if present
      const sep = raw.indexOf('\r\n\r\n');
      const body = sep !== -1 && raw.startsWith('HTTP/') ? raw.slice(sep + 4) : raw;
      resolve({ status: res.statusCode, body, json: () => JSON.parse(body) });
      return origEnd(chunk, encoding, cb);
    };

    app.handle(req, res, reject);
  });
}

describe('HTTP Sunucusu & API Entegrasyonu', () => {
  test('API uç noktaları ve canlı /demo/:slug sayfası çalışır', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vet-http-test-'));
    const db = new AutomationDatabase(path.join(tempDir, 'http.db'));
    const prevKey = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;

    const { app } = createApp(db);

    try {
      const statusRes = await invokeApp(app, 'GET', '/api/status');
      assert.equal(statusRes.status, 200);
      const statusData = statusRes.json();
      assert.equal(statusData.districts.length, 39);

      const importRes = await invokeApp(app, 'POST', '/api/clinics/import', {
        records: [
          {
            name: 'Acıbadem Can Dostları Veteriner',
            district: 'Üsküdar',
            address: 'Acıbadem Cad. No:22 Üsküdar/İstanbul',
            phone: '0535 123 45 67',
            email: 'info@acibademvet.example'
          }
        ]
      });
      assert.equal(importRes.status, 200);

      const clinicsRes = await invokeApp(app, 'GET', '/api/clinics');
      const { clinics } = clinicsRes.json();
      assert.equal(clinics.length, 1);

      const genRes = await invokeApp(app, 'POST', '/api/demos/generate', {
        clinicIds: [clinics[0].id],
        deploy: false
      });
      const genData = genRes.json();
      assert.equal(genData.ok, true);
      const slug = genData.results[0].slug;

      const demoHtmlRes = await invokeApp(app, 'GET', `/demo/${slug}`);
      assert.equal(demoHtmlRes.status, 200);
      assert.ok(demoHtmlRes.body.includes('Acıbadem Can Dostları Veteriner'));

      const csvRes = await invokeApp(app, 'GET', '/api/clinics/export.csv');
      assert.equal(csvRes.status, 200);
      assert.ok(csvRes.body.includes('Klinik Adı'));
      assert.ok(csvRes.body.includes('Acıbadem Can Dostları Veteriner'));

      fs.rmSync(path.join(process.cwd(), 'generated-sites', slug), {
        recursive: true,
        force: true
      });
    } finally {
      db.close();
      if (prevKey !== undefined) process.env.ANTHROPIC_API_KEY = prevKey;
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
