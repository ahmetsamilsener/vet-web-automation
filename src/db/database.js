import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export class AutomationDatabase {
  constructor(dbPath) {
    this.dbPath = dbPath;
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS clinics (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        place_id TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        district TEXT NOT NULL DEFAULT 'İstanbul',
        address TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        whatsapp_number TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        website_url TEXT NOT NULL DEFAULT '',
        has_website INTEGER NOT NULL DEFAULT 0,
        rating REAL,
        review_count INTEGER NOT NULL DEFAULT 0,
        categories TEXT NOT NULL DEFAULT 'Veteriner Kliniği',
        opening_hours TEXT NOT NULL DEFAULT '',
        reviews_json TEXT NOT NULL DEFAULT '[]',
        google_maps_url TEXT NOT NULL DEFAULT '',
        source TEXT NOT NULL DEFAULT 'google_maps',
        status TEXT NOT NULL DEFAULT 'collected',
        opted_out INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS demos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        clinic_id INTEGER NOT NULL,
        slug TEXT UNIQUE NOT NULL,
        html_path TEXT NOT NULL,
        screenshot_path TEXT NOT NULL DEFAULT '',
        live_url TEXT NOT NULL DEFAULT '',
        deploy_provider TEXT NOT NULL DEFAULT 'local',
        claude_model TEXT NOT NULL DEFAULT '',
        prompt_summary TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (clinic_id) REFERENCES clinics(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        clinic_id INTEGER NOT NULL,
        channel TEXT NOT NULL CHECK (channel IN ('email', 'whatsapp')),
        recipient TEXT NOT NULL DEFAULT '',
        subject TEXT NOT NULL DEFAULT '',
        body_text TEXT NOT NULL DEFAULT '',
        body_html TEXT NOT NULL DEFAULT '',
        demo_url TEXT NOT NULL DEFAULT '',
        screenshot_path TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'rejected', 'sent', 'failed', 'skipped')),
        provider_message_id TEXT NOT NULL DEFAULT '',
        error_message TEXT NOT NULL DEFAULT '',
        approved_at TEXT,
        sent_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE(clinic_id, channel),
        FOREIGN KEY (clinic_id) REFERENCES clinics(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS job_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_type TEXT NOT NULL,
        status TEXT NOT NULL,
        summary TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);
  }

  close() {
    this.db.close();
  }

  upsertClinic(clinic) {
    const placeId =
      clinic.place_id ||
      `hash_${crypto
        .createHash('sha1')
        .update(`${clinic.name}|${clinic.address}`.toLowerCase())
        .digest('hex')
        .slice(0, 16)}`;

    const existing = this.db
      .prepare('SELECT * FROM clinics WHERE place_id = ?')
      .get(placeId);

    const hasWebsite = clinic.website_url && clinic.website_url.trim().length > 0 ? 1 : 0;
    const reviewsJson =
      typeof clinic.reviews_json === 'string'
        ? clinic.reviews_json
        : JSON.stringify(clinic.reviews || []);

    if (existing) {
      this.db
        .prepare(`
          UPDATE clinics SET
            name = ?,
            district = ?,
            address = ?,
            phone = CASE WHEN ? != '' THEN ? ELSE phone END,
            whatsapp_number = CASE WHEN whatsapp_number != '' THEN whatsapp_number ELSE ? END,
            email = CASE WHEN email != '' THEN email ELSE ? END,
            website_url = ?,
            has_website = ?,
            rating = COALESCE(?, rating),
            review_count = CASE WHEN ? > 0 THEN ? ELSE review_count END,
            categories = CASE WHEN ? != '' THEN ? ELSE categories END,
            opening_hours = CASE WHEN ? != '' THEN ? ELSE opening_hours END,
            reviews_json = CASE WHEN ? != '[]' THEN ? ELSE reviews_json END,
            google_maps_url = CASE WHEN ? != '' THEN ? ELSE google_maps_url END,
            source = ?,
            updated_at = datetime('now')
          WHERE id = ?
        `)
        .run(
          clinic.name,
          clinic.district || existing.district,
          clinic.address || existing.address,
          clinic.phone || '',
          clinic.phone || '',
          clinic.whatsapp_number || '',
          clinic.email || '',
          clinic.website_url || '',
          hasWebsite,
          clinic.rating ?? null,
          clinic.review_count || 0,
          clinic.review_count || 0,
          clinic.categories || '',
          clinic.categories || '',
          clinic.opening_hours || '',
          clinic.opening_hours || '',
          reviewsJson,
          reviewsJson,
          clinic.google_maps_url || '',
          clinic.google_maps_url || '',
          clinic.source || existing.source,
          existing.id
        );
      return { id: existing.id, inserted: false };
    }

    const result = this.db
      .prepare(`
        INSERT INTO clinics (
          place_id, name, district, address, phone, whatsapp_number, email,
          website_url, has_website, rating, review_count, categories,
          opening_hours, reviews_json, google_maps_url, source, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        placeId,
        clinic.name,
        clinic.district || 'İstanbul',
        clinic.address || '',
        clinic.phone || '',
        clinic.whatsapp_number || '',
        clinic.email || '',
        clinic.website_url || '',
        hasWebsite,
        clinic.rating ?? null,
        clinic.review_count || 0,
        clinic.categories || 'Veteriner Kliniği',
        clinic.opening_hours || '',
        reviewsJson,
        clinic.google_maps_url || '',
        clinic.source || 'google_maps',
        clinic.status || 'collected'
      );

    return { id: Number(result.lastInsertRowid), inserted: true };
  }

  listClinics({ district = '', status = '', onlyWithoutWebsite = true, search = '', limit = 200 } = {}) {
    const conditions = [];
    const params = [];

    if (onlyWithoutWebsite) {
      conditions.push('c.has_website = 0');
    }
    if (district) {
      conditions.push('c.district = ?');
      params.push(district);
    }
    if (status) {
      conditions.push('c.status = ?');
      params.push(status);
    }
    if (search) {
      conditions.push('(c.name LIKE ? OR c.address LIKE ? OR c.district LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(limit);

    return this.db
      .prepare(`
        SELECT
          c.*,
          d.slug AS demo_slug,
          d.live_url AS demo_live_url,
          d.screenshot_path AS demo_screenshot_path,
          d.deploy_provider AS demo_deploy_provider,
          d.created_at AS demo_created_at
        FROM clinics c
        LEFT JOIN demos d ON d.id = (
          SELECT id FROM demos WHERE clinic_id = c.id ORDER BY id DESC LIMIT 1
        )
        ${whereClause}
        ORDER BY c.updated_at DESC, c.id DESC
        LIMIT ?
      `)
      .all(...params);
  }

  getClinicById(id) {
    return this.db
      .prepare(`
        SELECT
          c.*,
          d.slug AS demo_slug,
          d.html_path AS demo_html_path,
          d.live_url AS demo_live_url,
          d.screenshot_path AS demo_screenshot_path,
          d.deploy_provider AS demo_deploy_provider
        FROM clinics c
        LEFT JOIN demos d ON d.id = (
          SELECT id FROM demos WHERE clinic_id = c.id ORDER BY id DESC LIMIT 1
        )
        WHERE c.id = ?
      `)
      .get(id);
  }

  updateClinicContact(id, updates = {}) {
    const current = this.getClinicById(id);
    if (!current) return null;

    const email = updates.email !== undefined ? updates.email.trim() : current.email;
    const whatsapp =
      updates.whatsapp_number !== undefined
        ? updates.whatsapp_number.trim()
        : current.whatsapp_number;
    const phone = updates.phone !== undefined ? updates.phone.trim() : current.phone;
    const optedOut =
      updates.opted_out !== undefined ? (updates.opted_out ? 1 : 0) : current.opted_out;
    const status = updates.status || current.status;

    this.db
      .prepare(`
        UPDATE clinics
        SET email = ?, whatsapp_number = ?, phone = ?, opted_out = ?, status = ?, updated_at = datetime('now')
        WHERE id = ?
      `)
      .run(email, whatsapp, phone, optedOut, status, id);

    // Sync recipient in pending draft/approved messages
    if (updates.email !== undefined) {
      this.db
        .prepare(`
          UPDATE messages SET recipient = ?, updated_at = datetime('now')
          WHERE clinic_id = ? AND channel = 'email' AND status IN ('draft', 'approved', 'failed')
        `)
        .run(email, id);
    }
    if (updates.whatsapp_number !== undefined) {
      this.db
        .prepare(`
          UPDATE messages SET recipient = ?, updated_at = datetime('now')
          WHERE clinic_id = ? AND channel = 'whatsapp' AND status IN ('draft', 'approved', 'failed')
        `)
        .run(whatsapp, id);
    }

    return this.getClinicById(id);
  }

  updateClinicStatus(id, status) {
    this.db
      .prepare(`UPDATE clinics SET status = ?, updated_at = datetime('now') WHERE id = ?`)
      .run(status, id);
  }

  saveDemo({ clinic_id, slug, html_path, screenshot_path = '', live_url = '', deploy_provider = 'local', claude_model = '', prompt_summary = '' }) {
    const existing = this.db.prepare('SELECT id FROM demos WHERE slug = ?').get(slug);
    if (existing) {
      this.db
        .prepare(`
          UPDATE demos
          SET html_path = ?, screenshot_path = ?, live_url = ?, deploy_provider = ?, claude_model = ?, prompt_summary = ?, updated_at = datetime('now')
          WHERE id = ?
        `)
        .run(html_path, screenshot_path, live_url, deploy_provider, claude_model, prompt_summary, existing.id);
      return existing.id;
    }

    const res = this.db
      .prepare(`
        INSERT INTO demos (clinic_id, slug, html_path, screenshot_path, live_url, deploy_provider, claude_model, prompt_summary)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(clinic_id, slug, html_path, screenshot_path, live_url, deploy_provider, claude_model, prompt_summary);

    return Number(res.lastInsertRowid);
  }

  getDemoBySlug(slug) {
    return this.db.prepare('SELECT * FROM demos WHERE slug = ?').get(slug);
  }

  getLatestDemoByClinicId(clinicId) {
    return this.db
      .prepare('SELECT * FROM demos WHERE clinic_id = ? ORDER BY id DESC LIMIT 1')
      .get(clinicId);
  }

  upsertDraftMessage({ clinic_id, channel, recipient, subject = '', body_text, body_html = '', demo_url = '', screenshot_path = '' }) {
    const existing = this.db
      .prepare('SELECT id, status FROM messages WHERE clinic_id = ? AND channel = ?')
      .get(clinic_id, channel);

    if (existing) {
      if (existing.status === 'sent') {
        return { id: existing.id, skipped: true };
      }
      this.db
        .prepare(`
          UPDATE messages
          SET recipient = ?, subject = ?, body_text = ?, body_html = ?, demo_url = ?, screenshot_path = ?,
              status = 'draft', error_message = '', updated_at = datetime('now')
          WHERE id = ?
        `)
        .run(recipient, subject, body_text, body_html, demo_url, screenshot_path, existing.id);
      return { id: existing.id, skipped: false };
    }

    const res = this.db
      .prepare(`
        INSERT INTO messages (clinic_id, channel, recipient, subject, body_text, body_html, demo_url, screenshot_path, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft')
      `)
      .run(clinic_id, channel, recipient, subject, body_text, body_html, demo_url, screenshot_path);

    return { id: Number(res.lastInsertRowid), skipped: false };
  }

  listMessages({ status = '', channel = '', limit = 200 } = {}) {
    const conditions = [];
    const params = [];

    if (status) {
      conditions.push('m.status = ?');
      params.push(status);
    }
    if (channel) {
      conditions.push('m.channel = ?');
      params.push(channel);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    params.push(limit);

    return this.db
      .prepare(`
        SELECT
          m.*,
          c.name AS clinic_name,
          c.district AS clinic_district,
          c.phone AS clinic_phone,
          c.email AS clinic_email,
          c.whatsapp_number AS clinic_whatsapp,
          c.opted_out AS clinic_opted_out
        FROM messages m
        JOIN clinics c ON c.id = m.clinic_id
        ${whereClause}
        ORDER BY m.updated_at DESC, m.id DESC
        LIMIT ?
      `)
      .all(...params);
  }

  getMessageById(id) {
    return this.db
      .prepare(`
        SELECT
          m.*,
          c.name AS clinic_name,
          c.district AS clinic_district,
          c.opted_out AS clinic_opted_out
        FROM messages m
        JOIN clinics c ON c.id = m.clinic_id
        WHERE m.id = ?
      `)
      .get(id);
  }

  updateMessageContent(id, { recipient, subject, body_text, body_html }) {
    const msg = this.getMessageById(id);
    if (!msg || msg.status === 'sent') return null;

    this.db
      .prepare(`
        UPDATE messages
        SET recipient = COALESCE(?, recipient),
            subject = COALESCE(?, subject),
            body_text = COALESCE(?, body_text),
            body_html = COALESCE(?, body_html),
            updated_at = datetime('now')
        WHERE id = ?
      `)
      .run(recipient ?? null, subject ?? null, body_text ?? null, body_html ?? null, id);

    return this.getMessageById(id);
  }

  approveMessages(ids = []) {
    if (!ids.length) return 0;
    let count = 0;
    const stmt = this.db.prepare(`
      UPDATE messages
      SET status = 'approved', approved_at = datetime('now'), error_message = '', updated_at = datetime('now')
      WHERE id = ? AND status IN ('draft', 'failed', 'rejected')
    `);
    for (const id of ids) {
      const info = stmt.run(id);
      count += info.changes;
    }
    return count;
  }

  rejectMessages(ids = []) {
    if (!ids.length) return 0;
    let count = 0;
    const stmt = this.db.prepare(`
      UPDATE messages
      SET status = 'rejected', updated_at = datetime('now')
      WHERE id = ? AND status IN ('draft', 'approved', 'failed')
    `);
    for (const id of ids) {
      const info = stmt.run(id);
      count += info.changes;
    }
    return count;
  }

  markMessageSent(id, providerMessageId = '') {
    this.db
      .prepare(`
        UPDATE messages
        SET status = 'sent', provider_message_id = ?, sent_at = datetime('now'), error_message = '', updated_at = datetime('now')
        WHERE id = ?
      `)
      .run(providerMessageId, id);
  }

  markMessageFailed(id, errorMessage = '') {
    this.db
      .prepare(`
        UPDATE messages
        SET status = 'failed', error_message = ?, updated_at = datetime('now')
        WHERE id = ?
      `)
      .run(errorMessage, id);
  }

  countSentToday(channel) {
    const row = this.db
      .prepare(`
        SELECT COUNT(*) AS cnt
        FROM messages
        WHERE channel = ?
          AND status = 'sent'
          AND date(sent_at) = date('now')
      `)
      .get(channel);
    return row ? Number(row.cnt) : 0;
  }

  getStats() {
    const clinicsTotal = this.db.prepare('SELECT COUNT(*) AS cnt FROM clinics WHERE has_website = 0').get().cnt;
    const withEmail = this.db.prepare("SELECT COUNT(*) AS cnt FROM clinics WHERE has_website = 0 AND email != ''").get().cnt;
    const withWhatsapp = this.db.prepare("SELECT COUNT(*) AS cnt FROM clinics WHERE has_website = 0 AND whatsapp_number != ''").get().cnt;
    const demosCount = this.db.prepare('SELECT COUNT(DISTINCT clinic_id) AS cnt FROM demos').get().cnt;
    const draftsCount = this.db.prepare("SELECT COUNT(*) AS cnt FROM messages WHERE status = 'draft'").get().cnt;
    const approvedCount = this.db.prepare("SELECT COUNT(*) AS cnt FROM messages WHERE status = 'approved'").get().cnt;
    const sentCount = this.db.prepare("SELECT COUNT(*) AS cnt FROM messages WHERE status = 'sent'").get().cnt;
    const failedCount = this.db.prepare("SELECT COUNT(*) AS cnt FROM messages WHERE status = 'failed'").get().cnt;

    return {
      clinicsWithoutWebsite: Number(clinicsTotal),
      withEmail: Number(withEmail),
      withWhatsapp: Number(withWhatsapp),
      demosGenerated: Number(demosCount),
      draftsPending: Number(draftsCount),
      approvedReady: Number(approvedCount),
      sentTotal: Number(sentCount),
      failedTotal: Number(failedCount)
    };
  }

  logJob(jobType, status, summary, details = {}) {
    this.db
      .prepare('INSERT INTO job_logs (job_type, status, summary, details_json) VALUES (?, ?, ?, ?)')
      .run(jobType, status, summary, JSON.stringify(details));
  }

  listJobLogs(limit = 30) {
    return this.db
      .prepare('SELECT * FROM job_logs ORDER BY id DESC LIMIT ?')
      .all(limit);
  }
}
