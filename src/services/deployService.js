import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { getConfig } from '../config.js';

/**
 * Deploys the generated clinic site directory to the configured provider:
 * - `local`: Served by this server at `${PUBLIC_BASE_URL}/demo/${slug}`
 * - `vercel`: Deployed via Vercel REST API (`VERCEL_TOKEN`)
 * - `netlify`: Deployed via Netlify File Digest REST API (`NETLIFY_AUTH_TOKEN`)
 */
export async function deployDemoSite({ slug, siteDir }) {
  const cfg = getConfig();
  const provider = (cfg.deployProvider || 'local').toLowerCase();

  if (provider === 'vercel' && cfg.vercelToken) {
    return deployToVercel({ slug, siteDir, token: cfg.vercelToken, projectPrefix: cfg.vercelProjectPrefix });
  }

  if (provider === 'netlify' && cfg.netlifyAuthToken) {
    return deployToNetlify({ slug, siteDir, token: cfg.netlifyAuthToken });
  }

  return {
    provider: 'local',
    liveUrl: `${cfg.publicBaseUrl}/demo/${slug}`
  };
}

async function deployToVercel({ slug, siteDir, token, projectPrefix = 'vet-demo' }) {
  const files = [];
  for (const filename of fs.readdirSync(siteDir)) {
    const fullPath = path.join(siteDir, filename);
    if (!fs.statSync(fullPath).isFile()) continue;
    const data = fs.readFileSync(fullPath);
    files.push({
      file: filename,
      data: data.toString('base64'),
      encoding: 'base64'
    });
  }

  const projectName = `${projectPrefix}-${slug}`.toLowerCase().slice(0, 64);
  const resp = await fetch('https://api.vercel.com/v13/deployments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      name: projectName,
      files,
      projectSettings: { framework: null },
      target: 'production'
    })
  });

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`Vercel deploy hatası (${resp.status}): ${errText}`);
  }

  const data = await resp.json();
  const liveUrl = data.url ? `https://${data.url}` : '';
  return { provider: 'vercel', liveUrl };
}

async function deployToNetlify({ slug, siteDir, token }) {
  // Step 1: Create site (or reuse by name)
  const siteName = `vet-demo-${slug}`.toLowerCase().slice(0, 60);
  const createResp = await fetch('https://api.netlify.com/api/v1/sites', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ name: siteName })
  });

  let site;
  if (createResp.ok) {
    site = await createResp.json();
  } else {
    // Try looking up existing site by name
    const listResp = await fetch(`https://api.netlify.com/api/v1/sites?name=${encodeURIComponent(siteName)}`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const list = listResp.ok ? await listResp.json() : [];
    site = list[0];
    if (!site) {
      const errText = await createResp.text();
      throw new Error(`Netlify site oluşturma hatası (${createResp.status}): ${errText}`);
    }
  }

  // Step 2: Calculate SHA1 file digests
  const fileEntries = [];
  const filesMap = {};
  for (const filename of fs.readdirSync(siteDir)) {
    const fullPath = path.join(siteDir, filename);
    if (!fs.statSync(fullPath).isFile()) continue;
    const buffer = fs.readFileSync(fullPath);
    const sha1 = crypto.createHash('sha1').update(buffer).digest('hex');
    const netlifyPath = `/${filename}`;
    filesMap[netlifyPath] = sha1;
    fileEntries.push({ netlifyPath, buffer, sha1 });
  }

  const deployResp = await fetch(`https://api.netlify.com/api/v1/sites/${site.id}/deploys`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ files: filesMap })
  });

  if (!deployResp.ok) {
    const errText = await deployResp.text();
    throw new Error(`Netlify deploy başlatma hatası (${deployResp.status}): ${errText}`);
  }

  const deploy = await deployResp.json();
  const required = new Set(deploy.required || []);

  // Step 3: Upload required files
  for (const item of fileEntries) {
    if (!required.has(item.sha1)) continue;
    const upResp = await fetch(
      `https://api.netlify.com/api/v1/deploys/${deploy.id}/files${item.netlifyPath}`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/octet-stream'
        },
        body: item.buffer
      }
    );
    if (!upResp.ok) {
      const errText = await upResp.text();
      throw new Error(`Netlify dosya yükleme hatası (${upResp.status}): ${errText}`);
    }
  }

  const liveUrl = deploy.ssl_url || deploy.url || site.ssl_url || site.url;
  return { provider: 'netlify', liveUrl };
}
