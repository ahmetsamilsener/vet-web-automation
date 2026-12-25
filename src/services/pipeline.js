import { getConfig } from '../config.js';
import { collectIstanbulVets, parseImportedClinics } from './googleMapsScraper.js';
import { generateClinicWebsite } from './claudeSiteGenerator.js';
import { deployDemoSite } from './deployService.js';
import { composeOutreachMessages } from './messageComposer.js';
import { sendEmailMessage } from './emailSender.js';
import { sendWhatsappMessage } from './whatsappSender.js';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class AutomationPipeline {
  constructor(db) {
    this.db = db;
  }

  /**
   * Step 1: Collect Istanbul veterinary clinics without websites and store them in SQLite.
   */
  async collectLeads({ districts, provider = 'auto', maxPerDistrict = 15, onProgress } = {}) {
    const leads = await collectIstanbulVets({
      districts,
      provider,
      maxPerDistrict,
      onProgress
    });

    let inserted = 0;
    let updated = 0;

    for (const clinic of leads) {
      const res = this.db.upsertClinic(clinic);
      if (res.inserted) inserted += 1;
      else updated += 1;
    }

    const summary = `${districts?.join(', ') || 'İstanbul'} taraması: ${leads.length} web sitesi olmayan klinik (${inserted} yeni, ${updated} güncel).`;
    this.db.logJob('collect_leads', 'success', summary, { districts, provider, count: leads.length });

    return { totalFound: leads.length, inserted, updated };
  }

  importClinics(records = []) {
    const filtered = parseImportedClinics(records);
    let inserted = 0;
    let updated = 0;
    for (const clinic of filtered) {
      const res = this.db.upsertClinic(clinic);
      if (res.inserted) inserted += 1;
      else updated += 1;
    }
    this.db.logJob('import_leads', 'success', `${filtered.length} web sitesi olmayan klinik içe aktarıldı.`, {
      inserted,
      updated
    });
    return { totalImported: filtered.length, inserted, updated };
  }

  /**
   * Step 2 & 3: Generate personalized website via Claude, capture screenshot,
   * auto-deploy live URL, and create draft Email + WhatsApp messages for approval.
   */
  async generateDemosAndDrafts(clinicIds = [], { channels = ['email', 'whatsapp'], deploy = true } = {}) {
    const results = [];

    for (const id of clinicIds) {
      const clinic = this.db.getClinicById(id);
      if (!clinic || clinic.opted_out || clinic.has_website) {
        continue;
      }

      const generated = await generateClinicWebsite(clinic);
      let liveUrl = `${getConfig().publicBaseUrl}/demo/${generated.slug}`;
      let deployProvider = 'local';

      if (deploy) {
        const deployed = await deployDemoSite({
          slug: generated.slug,
          siteDir: generated.siteDir
        });
        liveUrl = deployed.liveUrl || liveUrl;
        deployProvider = deployed.provider;
      }

      this.db.saveDemo({
        clinic_id: clinic.id,
        slug: generated.slug,
        html_path: generated.htmlPath,
        screenshot_path: generated.screenshotPath,
        live_url: liveUrl,
        deploy_provider: deployProvider,
        claude_model: generated.claudeModel,
        prompt_summary: generated.promptSummary
      });

      this.db.updateClinicStatus(clinic.id, 'draft_ready');

      const demoRecord = {
        slug: generated.slug,
        live_url: liveUrl,
        screenshot_path: generated.screenshotPath,
        deploy_provider: deployProvider
      };

      const composed = composeOutreachMessages(clinic, demoRecord);

      if (channels.includes('email')) {
        this.db.upsertDraftMessage({
          clinic_id: clinic.id,
          channel: 'email',
          recipient: clinic.email || '',
          subject: composed.email.subject,
          body_text: composed.email.body_text,
          body_html: composed.email.body_html,
          demo_url: liveUrl,
          screenshot_path: generated.screenshotPath
        });
      }

      if (channels.includes('whatsapp')) {
        this.db.upsertDraftMessage({
          clinic_id: clinic.id,
          channel: 'whatsapp',
          recipient: clinic.whatsapp_number || '',
          subject: '',
          body_text: composed.whatsapp.body_text,
          body_html: '',
          demo_url: liveUrl,
          screenshot_path: ''
        });
      }

      results.push({
        clinicId: clinic.id,
        clinicName: clinic.name,
        slug: generated.slug,
        liveUrl,
        deployProvider,
        claudeModel: generated.claudeModel
      });
    }

    this.db.logJob(
      'generate_demos',
      'success',
      `${results.length} klinik için demo web sitesi ve onay taslakları oluşturuldu.`,
      { count: results.length }
    );

    return results;
  }

  /**
   * Step 4: Send ONLY messages that are explicitly in `approved` state.
   * Enforces opt-out checks, daily limits, and throttling delays.
   */
  async sendApprovedMessages(messageIds = [], { dryRunOverride } = {}) {
    const cfg = getConfig();
    const candidates = messageIds.length
      ? messageIds.map((id) => this.db.getMessageById(id)).filter(Boolean)
      : this.db.listMessages({ status: 'approved', limit: 100 });

    const outcomes = [];

    for (let i = 0; i < candidates.length; i++) {
      const msg = candidates[i];

      if (msg.status !== 'approved') {
        outcomes.push({
          id: msg.id,
          channel: msg.channel,
          status: 'skipped',
          reason: `Mesaj onaylı değil (durum: ${msg.status}).`
        });
        continue;
      }

      if (msg.clinic_opted_out) {
        this.db.markMessageFailed(msg.id, 'Klinik iletişim iznini iptal etmiş (opted_out).');
        outcomes.push({ id: msg.id, channel: msg.channel, status: 'skipped', reason: 'Opt-out' });
        continue;
      }

      const sentToday = this.db.countSentToday(msg.channel);
      const dailyLimit = msg.channel === 'email' ? cfg.maxDailyEmails : cfg.maxDailyWhatsapp;

      if (sentToday >= dailyLimit) {
        outcomes.push({
          id: msg.id,
          channel: msg.channel,
          status: 'skipped',
          reason: `Günlük ${msg.channel} limiti (${dailyLimit}) doldu.`
        });
        continue;
      }

      try {
        let res;
        if (msg.channel === 'email') {
          res = await sendEmailMessage(msg, { dryRunOverride });
        } else {
          res = await sendWhatsappMessage(msg, {
            clinicName: msg.clinic_name,
            dryRunOverride
          });
        }

        if (res.dryRun) {
          outcomes.push({
            id: msg.id,
            channel: msg.channel,
            status: 'dry_run_ok',
            messageId: res.messageId
          });
        } else {
          this.db.markMessageSent(msg.id, res.messageId);
          this.db.updateClinicStatus(msg.clinic_id, 'sent');
          outcomes.push({
            id: msg.id,
            channel: msg.channel,
            status: 'sent',
            messageId: res.messageId
          });
        }
      } catch (err) {
        this.db.markMessageFailed(msg.id, err.message);
        outcomes.push({
          id: msg.id,
          channel: msg.channel,
          status: 'failed',
          error: err.message
        });
      }

      if (i < candidates.length - 1 && cfg.sendDelayMs > 0) {
        await sleep(cfg.sendDelayMs);
      }
    }

    this.db.logJob(
      'send_messages',
      'completed',
      `${outcomes.length} onaylı mesaj işlendi.`,
      { outcomes }
    );

    return outcomes;
  }
}
