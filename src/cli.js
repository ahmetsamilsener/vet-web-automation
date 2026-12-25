import fs from 'node:fs';
import { getConfig } from './config.js';
import { AutomationDatabase } from './db/database.js';
import { AutomationPipeline } from './services/pipeline.js';

function parseArgs(argv) {
  const [command = 'help', ...rest] = argv;
  const flags = {};
  for (const arg of rest) {
    if (arg.startsWith('--')) {
      const [key, val = 'true'] = arg.slice(2).split('=');
      flags[key] = val;
    }
  }
  return { command, flags };
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const cfg = getConfig();
  const db = new AutomationDatabase(cfg.dbPath);
  const pipeline = new AutomationPipeline(db);

  try {
    if (command === 'collect') {
      const districts = (flags.districts || 'Kadıköy,Beşiktaş,Şişli')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const limit = Number(flags.limit || 15);
      const provider = flags.provider || 'auto';

      const res = await pipeline.collectLeads({
        districts,
        provider,
        maxPerDistrict: limit,
        onProgress: (p) => console.log(`[${p.district}] ${p.message}`)
      });
      console.log('Toplama tamamlandı:', res);
    } else if (command === 'generate') {
      const limit = Number(flags.limit || 5);
      const clinics = db
        .listClinics({ status: 'collected', onlyWithoutWebsite: true, limit })
        .map((c) => c.id);
      const res = await pipeline.generateDemosAndDrafts(clinics, {
        channels: (flags.channels || 'email,whatsapp').split(','),
        deploy: flags.deploy !== 'false'
      });
      console.log('Demo üretimi tamamlandı:', res);
    } else if (command === 'send') {
      const dryRunOverride = flags.live === 'true' ? false : flags['dry-run'] === 'true' ? true : undefined;
      const outcomes = await pipeline.sendApprovedMessages([], { dryRunOverride });
      console.log('Gönderim sonuçları:', outcomes);
    } else if (command === 'export') {
      const outPath = flags.out || './istanbul-websiz-veterinerler.json';
      const clinics = db.listClinics({ onlyWithoutWebsite: true, limit: 5000 });
      fs.writeFileSync(outPath, JSON.stringify(clinics, null, 2), 'utf8');
      console.log(`${clinics.length} klinik dışa aktarıldı -> ${outPath}`);
    } else {
      console.log(`
VetDijital Otomasyon CLI Kullanımı:
  node src/cli.js collect --districts=Kadıköy,Beşiktaş --limit=15 --provider=auto
  node src/cli.js generate --limit=5
  node src/cli.js send --dry-run
  node src/cli.js send --live
  node src/cli.js export --out=./clinics.json
      `);
    }
  } finally {
    db.close();
  }
}

main().catch((err) => {
  console.error('CLI Hatası:', err);
  process.exit(1);
});
