const state = {
  districts: [],
  selectedDistricts: new Set(['Kadıköy', 'Beşiktaş', 'Şişli']),
  clinics: [],
  messages: [],
  selectedClinicIds: new Set(),
  selectedMessageIds: new Set(),
  editingMessageId: null,
  config: {}
};

const PRESETS = {
  popular: ['Kadıköy', 'Beşiktaş', 'Şişli', 'Üsküdar', 'Ataşehir'],
  anatolia: ['Adalar', 'Ataşehir', 'Beykoz', 'Çekmeköy', 'Kadıköy', 'Kartal', 'Maltepe', 'Pendik', 'Sancaktepe', 'Sultanbeyli', 'Şile', 'Tuzla', 'Ümraniye', 'Üsküdar'],
  europe: ['Arnavutköy', 'Avcılar', 'Bağcılar', 'Bahçelievler', 'Bakırköy', 'Başakşehir', 'Bayrampaşa', 'Beşiktaş', 'Beylikdüzü', 'Beyoğlu', 'Büyükçekmece', 'Çatalca', 'Esenler', 'Esenyurt', 'Eyüpsultan', 'Fatih', 'Gaziosmanpaşa', 'Güngören', 'Kağıthane', 'Küçükçekmece', 'Sarıyer', 'Silivri', 'Sultangazi', 'Şişli', 'Zeytinburnu']
};

function showToast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.style.background = isError ? '#991b1b' : '#0f172a';
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 4200);
}

async function api(url, options = {}) {
  const resp = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await resp.json();
  if (!resp.ok || data.ok === false) {
    throw new Error(data.error || `İstek başarısız (${resp.status})`);
  }
  return data;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function statusBadge(status) {
  const map = {
    collected: ['Yeni', 'badge-neutral'],
    draft_ready: ['Taslak Hazır', 'badge-warn'],
    draft: ['Onay Bekliyor', 'badge-warn'],
    approved: ['Onaylandı', 'badge-ok'],
    sent: ['Gönderildi', 'badge-ok'],
    failed: ['Hatalı', 'badge-err'],
    rejected: ['Reddedildi', 'badge-neutral']
  };
  const [label, cls] = map[status] || [status, 'badge-neutral'];
  return `<span class="badge ${cls}">${label}</span>`;
}

async function loadStatus() {
  const data = await api('/api/status');
  state.districts = data.districts || [];
  state.config = data.config || {};

  // Stats
  const s = data.stats;
  document.getElementById('statClinics').textContent = s.clinicsWithoutWebsite;
  document.getElementById('statContacts').textContent = `${s.withEmail} E-posta • ${s.withWhatsapp} WhatsApp`;
  document.getElementById('statDemos').textContent = s.demosGenerated;
  document.getElementById('statDrafts').textContent = s.draftsPending;
  document.getElementById('statApproved').textContent = `${s.approvedReady} gönderime hazır`;
  document.getElementById('statSent').textContent = s.sentTotal;
  document.getElementById('statFailed').textContent = `${s.failedTotal} hatalı`;

  const dryBadge = document.getElementById('dryRunBadge');
  if (state.config.dryRun) {
    dryBadge.textContent = 'DRY-RUN (GÜVENLİ TEST MODU)';
    dryBadge.className = 'badge badge-warn';
  } else {
    dryBadge.textContent = 'CANLI GÖNDERİM AKTİF';
    dryBadge.className = 'badge badge-ok';
  }

  renderDistrictChips();
  renderConfigStatus(state.config);
  renderJobLogs(data.logs || []);
}

function renderDistrictChips() {
  const container = document.getElementById('districtChips');
  const filterSelect = document.getElementById('clinicDistrictFilter');
  const currentFilter = filterSelect.value;

  container.innerHTML = state.districts
    .map((d) => {
      const sel = state.selectedDistricts.has(d) ? 'selected' : '';
      return `<span class="chip ${sel}" data-district="${escapeHtml(d)}">${escapeHtml(d)}</span>`;
    })
    .join('');

  filterSelect.innerHTML =
    '<option value="">Tüm İlçeler</option>' +
    state.districts.map((d) => `<option value="${escapeHtml(d)}">${escapeHtml(d)}</option>`).join('');
  filterSelect.value = currentFilter;
}

function renderConfigStatus(cfg) {
  const items = [
    ['Claude API (Web Sitesi Üretimi)', cfg.claudeConfigured, cfg.claudeModel],
    ['Google Places API (Harita Veri Toplama)', cfg.googlePlacesConfigured, cfg.googlePlacesConfigured ? 'Resmi API Aktif' : 'Playwright Fallback'],
    ['Otomatik Deploy Sağlayıcı', true, `${cfg.deployProvider} (${cfg.publicBaseUrl})`],
    ['E-posta Sağlayıcı', cfg.emailConfigured, cfg.emailProvider],
    ['WhatsApp Sağlayıcı', cfg.whatsappConfigured, cfg.whatsappProvider],
    ['Günlük Limitler', true, `E-posta: ${cfg.maxDailyEmails} • WhatsApp: ${cfg.maxDailyWhatsapp}`]
  ];

  document.getElementById('configStatusList').innerHTML = items
    .map(
      ([label, ok, detail]) => `
      <div class="config-item">
        <div>
          <strong>${escapeHtml(label)}</strong>
          <div class="muted">${escapeHtml(detail)}</div>
        </div>
        <span class="badge ${ok ? 'badge-ok' : 'badge-warn'}">${ok ? 'Hazır' : 'Eksik (.env)'}</span>
      </div>`
    )
    .join('');
}

function renderJobLogs(logs) {
  const el = document.getElementById('jobLogsList');
  if (!logs.length) {
    el.innerHTML = '<p class="muted">Henüz kaydedilmiş işlem yok.</p>';
    return;
  }
  el.innerHTML = logs
    .map(
      (l) => `
      <div class="log-item">
        <div style="display:flex;justify-content:space-between;width:100%;">
          <strong>${escapeHtml(l.job_type)}</strong>
          <span class="muted">${escapeHtml(l.created_at)}</span>
        </div>
        <div>${escapeHtml(l.summary)}</div>
      </div>`
    )
    .join('');
}

async function loadClinics() {
  const params = new URLSearchParams();
  const search = document.getElementById('clinicSearch').value.trim();
  const district = document.getElementById('clinicDistrictFilter').value;
  const status = document.getElementById('clinicStatusFilter').value;
  if (search) params.set('search', search);
  if (district) params.set('district', district);
  if (status) params.set('status', status);

  const data = await api(`/api/clinics?${params.toString()}`);
  state.clinics = data.clinics || [];
  renderClinicsTable();
}

function renderClinicsTable() {
  const tbody = document.getElementById('clinicsTableBody');
  if (!state.clinics.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="muted" style="text-align:center;padding:24px;">Henüz web sitesi olmayan veteriner kaydı yok. Yukarıdan ilçe seçip tarayın veya CSV/JSON içe aktarın.</td></tr>`;
    return;
  }

  tbody.innerHTML = state.clinics
    .map((c) => {
      const checked = state.selectedClinicIds.has(c.id) ? 'checked' : '';
      const demoCell = c.demo_live_url
        ? `<a href="${escapeHtml(c.demo_live_url)}" target="_blank" class="btn btn-secondary btn-sm">Canlı Demo ↗</a>`
        : '<span class="muted">Henüz yok</span>';

      return `
      <tr data-clinic-id="${c.id}">
        <td><input type="checkbox" class="clinic-chk" data-id="${c.id}" ${checked} /></td>
        <td>
          <strong>${escapeHtml(c.name)}</strong>
          <div class="muted">${escapeHtml(c.address || '')}</div>
        </td>
        <td>
          <div>${escapeHtml(c.district)}</div>
          <div class="muted">${c.rating ? `${c.rating} ★ (${c.review_count})` : 'Puan yok'}</div>
        </td>
        <td>
          <div class="muted" style="margin-bottom:4px;">Tel: ${escapeHtml(c.phone || '-')}</div>
          <input type="text" class="input input-inline wa-input" data-id="${c.id}" value="${escapeHtml(c.whatsapp_number || '')}" placeholder="905xxxxxxxxx" />
        </td>
        <td>
          <input type="email" class="input input-inline email-input" data-id="${c.id}" value="${escapeHtml(c.email || '')}" placeholder="klinik@eposta.com" />
        </td>
        <td>${demoCell}</td>
        <td>${statusBadge(c.status)}</td>
      </tr>`;
    })
    .join('');
}

async function loadMessages() {
  const params = new URLSearchParams();
  const status = document.getElementById('msgStatusFilter').value;
  const channel = document.getElementById('msgChannelFilter').value;
  if (status) params.set('status', status);
  if (channel) params.set('channel', channel);

  const data = await api(`/api/messages?${params.toString()}`);
  state.messages = data.messages || [];
  renderMessagesTable();
}

function renderMessagesTable() {
  const tbody = document.getElementById('messagesTableBody');
  if (!state.messages.length) {
    tbody.innerHTML = `<tr><td colspan="7" class="muted" style="text-align:center;padding:24px;">Bu filtrede mesaj bulunamadı. Önce 1. sekmeden klinikler için demo ve taslak üretin.</td></tr>`;
    return;
  }

  tbody.innerHTML = state.messages
    .map((m) => {
      const checked = state.selectedMessageIds.has(m.id) ? 'checked' : '';
      const channelLabel = m.channel === 'email' ? 'E-posta' : 'WhatsApp';
      const demoLink = m.demo_url
        ? `<a href="${escapeHtml(m.demo_url)}" target="_blank" class="link-btn">Demoyu Aç ↗</a>`
        : '-';
      const errHtml = m.error_message
        ? `<div class="muted" style="color:#991b1b;font-size:11px;">${escapeHtml(m.error_message)}</div>`
        : '';

      return `
      <tr>
        <td><input type="checkbox" class="msg-chk" data-id="${m.id}" ${checked} /></td>
        <td>
          <strong>${escapeHtml(m.clinic_name)}</strong>
          <div class="muted">${escapeHtml(m.clinic_district)}</div>
        </td>
        <td><span class="badge badge-neutral">${channelLabel}</span></td>
        <td>${escapeHtml(m.recipient || '(Eksik — Düzenleyin)')}</td>
        <td>${demoLink}</td>
        <td>${statusBadge(m.status)}${errHtml}</td>
        <td>
          <div class="btn-group">
            <button class="btn btn-secondary btn-sm preview-msg-btn" data-id="${m.id}">Önizle / Düzenle</button>
            ${m.status === 'draft' || m.status === 'failed' ? `<button class="btn btn-primary btn-sm approve-one-btn" data-id="${m.id}">Onayla</button>` : ''}
            ${m.status === 'draft' || m.status === 'approved' ? `<button class="btn btn-danger btn-sm reject-one-btn" data-id="${m.id}">Reddet</button>` : ''}
          </div>
        </td>
      </tr>`;
    })
    .join('');
}

function openMessageModal(id) {
  const msg = state.messages.find((m) => m.id === id);
  if (!msg) return;
  state.editingMessageId = id;

  document.getElementById('modalTitle').textContent = `${msg.clinic_name} — ${msg.channel === 'email' ? 'E-posta' : 'WhatsApp'} Önizleme`;
  document.getElementById('editRecipient').value = msg.recipient || '';
  document.getElementById('editSubject').value = msg.subject || '';
  document.getElementById('editBodyText').value = msg.body_text || '';

  const isEmail = msg.channel === 'email';
  document.getElementById('subjectGroup').classList.toggle('hidden', !isEmail);
  const previewWrap = document.getElementById('htmlPreviewBox');
  const frame = document.getElementById('htmlPreviewFrame');

  if (isEmail && msg.body_html) {
    previewWrap.classList.remove('hidden');
    // Replace CID preview reference with live HTTP URL so iframe displays screenshot
    const slugMatch = (msg.demo_url || '').match(/\/demo\/([a-z0-9-]+)/i);
    const previewHttpUrl = slugMatch ? `/demo/${slugMatch[1]}/preview.png` : '';
    const renderHtml = previewHttpUrl
      ? msg.body_html.replace(/cid:vet-site-preview/g, previewHttpUrl)
      : msg.body_html;
    frame.srcdoc = renderHtml;
  } else {
    previewWrap.classList.add('hidden');
    frame.srcdoc = '';
  }

  document.getElementById('messageModal').classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

async function refreshAll() {
  await Promise.all([loadStatus(), loadClinics(), loadMessages()]);
}

// Event Listeners
document.addEventListener('DOMContentLoaded', async () => {
  await refreshAll();

  // Tabs
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  // District selection chips & presets
  document.getElementById('districtChips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const d = chip.dataset.district;
    if (state.selectedDistricts.has(d)) state.selectedDistricts.delete(d);
    else state.selectedDistricts.add(d);
    renderDistrictChips();
  });

  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.preset;
      state.selectedDistricts = p === 'clear' ? new Set() : new Set(PRESETS[p] || []);
      renderDistrictChips();
    });
  });

  // Collect leads
  document.getElementById('collectBtn').addEventListener('click', async () => {
    const districts = Array.from(state.selectedDistricts);
    if (!districts.length) return showToast('En az bir İstanbul ilçesi seçmelisiniz.', true);
    const btn = document.getElementById('collectBtn');
    btn.disabled = true;
    btn.textContent = 'Taranıyor...';
    try {
      const res = await api('/api/clinics/collect', {
        method: 'POST',
        body: JSON.stringify({
          districts,
          provider: document.getElementById('providerSelect').value,
          maxPerDistrict: Number(document.getElementById('limitInput').value) || 15
        })
      });
      showToast(`${res.result.totalFound} web sitesi olmayan klinik bulundu (${res.result.inserted} yeni).`);
      await refreshAll();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Verileri Topla';
    }
  });

  // Inline contact updates (email / whatsapp)
  document.getElementById('clinicsTableBody').addEventListener('change', async (e) => {
    if (e.target.classList.contains('email-input') || e.target.classList.contains('wa-input')) {
      const id = Number(e.target.dataset.id);
      const payload = e.target.classList.contains('email-input')
        ? { email: e.target.value }
        : { whatsapp_number: e.target.value };
      try {
        await api(`/api/clinics/${id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        showToast('İletişim bilgisi kaydedildi.');
        await loadStatus();
      } catch (err) {
        showToast(err.message, true);
      }
    }
  });

  document.getElementById('clinicsTableBody').addEventListener('change', (e) => {
    if (e.target.classList.contains('clinic-chk')) {
      const id = Number(e.target.dataset.id);
      if (e.target.checked) state.selectedClinicIds.add(id);
      else state.selectedClinicIds.delete(id);
    }
  });

  document.getElementById('selectAllClinics').addEventListener('change', (e) => {
    state.selectedClinicIds = e.target.checked ? new Set(state.clinics.map((c) => c.id)) : new Set();
    renderClinicsTable();
  });

  // Generate demos & drafts
  document.getElementById('generateSelectedBtn').addEventListener('click', async () => {
    const clinicIds = Array.from(state.selectedClinicIds);
    if (!clinicIds.length) return showToast('Önce listeden klinik seçmelisiniz.', true);
    const btn = document.getElementById('generateSelectedBtn');
    btn.disabled = true;
    btn.textContent = 'Claude Demo Üretiyor...';
    try {
      const res = await api('/api/demos/generate', {
        method: 'POST',
        body: JSON.stringify({ clinicIds, channels: ['email', 'whatsapp'], deploy: true })
      });
      showToast(`${res.results.length} klinik için demo site ve onay taslakları hazır!`);
      await refreshAll();
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Seçililer İçin Claude Demo & Taslak Üret';
    }
  });

  // Filters
  ['clinicSearch', 'clinicDistrictFilter', 'clinicStatusFilter'].forEach((id) => {
    document.getElementById(id).addEventListener('input', loadClinics);
    document.getElementById(id).addEventListener('change', loadClinics);
  });

  ['msgStatusFilter', 'msgChannelFilter'].forEach((id) => {
    document.getElementById(id).addEventListener('change', loadMessages);
  });

  // Message queue table actions
  document.getElementById('messagesTableBody').addEventListener('click', async (e) => {
    const previewBtn = e.target.closest('.preview-msg-btn');
    if (previewBtn) return openMessageModal(Number(previewBtn.dataset.id));

    const approveBtn = e.target.closest('.approve-one-btn');
    if (approveBtn) {
      await api('/api/messages/approve', {
        method: 'POST',
        body: JSON.stringify({ messageIds: [Number(approveBtn.dataset.id)] })
      });
      showToast('Mesaj onaylandı.');
      return refreshAll();
    }

    const rejectBtn = e.target.closest('.reject-one-btn');
    if (rejectBtn) {
      await api('/api/messages/reject', {
        method: 'POST',
        body: JSON.stringify({ messageIds: [Number(rejectBtn.dataset.id)] })
      });
      showToast('Mesaj reddedildi.');
      return refreshAll();
    }
  });

  document.getElementById('messagesTableBody').addEventListener('change', (e) => {
    if (e.target.classList.contains('msg-chk')) {
      const id = Number(e.target.dataset.id);
      if (e.target.checked) state.selectedMessageIds.add(id);
      else state.selectedMessageIds.delete(id);
    }
  });

  document.getElementById('selectAllMessages').addEventListener('change', (e) => {
    state.selectedMessageIds = e.target.checked ? new Set(state.messages.map((m) => m.id)) : new Set();
    renderMessagesTable();
  });

  document.getElementById('approveSelectedBtn').addEventListener('click', async () => {
    const ids = Array.from(state.selectedMessageIds);
    if (!ids.length) return showToast('Önce mesaj seçin.', true);
    const res = await api('/api/messages/approve', {
      method: 'POST',
      body: JSON.stringify({ messageIds: ids })
    });
    showToast(`${res.approvedCount} mesaj onaylandı.`);
    await refreshAll();
  });

  async function triggerSend(dryRun) {
    const ids = Array.from(state.selectedMessageIds);
    const res = await api('/api/messages/send', {
      method: 'POST',
      body: JSON.stringify({ messageIds: ids, dryRun })
    });
    const sent = res.outcomes.filter((o) => o.status === 'sent' || o.status === 'dry_run_ok').length;
    const failed = res.outcomes.filter((o) => o.status === 'failed').length;
    showToast(`İşlem tamamlandı: ${sent} başarılı, ${failed} hatalı.`);
    await refreshAll();
  }

  document.getElementById('sendDryRunBtn').addEventListener('click', () => triggerSend(true));
  document.getElementById('sendLiveBtn').addEventListener('click', () => {
    if (confirm('Onaylanmış mesajları seçili kanallar üzerinden göndermek istediğinize emin misiniz?')) {
      triggerSend(false);
    }
  });

  // Modals
  document.querySelectorAll('[data-close]').forEach((el) => {
    el.addEventListener('click', () => closeModal(el.dataset.close));
  });

  async function saveModalEdit(alsoApprove) {
    if (!state.editingMessageId) return;
    await api(`/api/messages/${state.editingMessageId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        recipient: document.getElementById('editRecipient').value,
        subject: document.getElementById('editSubject').value,
        body_text: document.getElementById('editBodyText').value
      })
    });
    if (alsoApprove) {
      await api('/api/messages/approve', {
        method: 'POST',
        body: JSON.stringify({ messageIds: [state.editingMessageId] })
      });
    }
    closeModal('messageModal');
    showToast(alsoApprove ? 'Kaydedildi ve onaylandı.' : 'Taslak güncellendi.');
    await refreshAll();
  }

  document.getElementById('saveMsgEditBtn').addEventListener('click', () => saveModalEdit(false));
  document.getElementById('saveAndApproveBtn').addEventListener('click', () => saveModalEdit(true));

  // Import Modal
  document.getElementById('openImportBtn').addEventListener('click', () => {
    document.getElementById('importModal').classList.remove('hidden');
  });

  document.getElementById('fillSampleDataBtn').addEventListener('click', () => {
    const sample = [
      {
        name: 'Moda Patiler Veteriner Kliniği',
        district: 'Kadıköy',
        address: 'Caferağa Mah. Moda Cad. No:48 Kadıköy/İstanbul',
        phone: '0532 410 22 10',
        email: 'bilgi@modapatiler.example',
        rating: 4.9,
        review_count: 112,
        opening_hours: 'Pazartesi - Cumartesi 09:30 - 20:30'
      },
      {
        name: 'Ihlamur Veteriner Muayenehanesi',
        district: 'Beşiktaş',
        address: 'Türkali Mah. Ihlamurdere Cad. No:76 Beşiktaş/İstanbul',
        phone: '0533 650 88 45',
        email: 'iletisim@ihlamurvet.example',
        rating: 4.8,
        review_count: 67,
        opening_hours: 'Hafta içi 09:00 - 19:30'
      }
    ];
    document.getElementById('importTextarea').value = JSON.stringify(sample, null, 2);
  });

  document.getElementById('runImportBtn').addEventListener('click', async () => {
    try {
      const raw = document.getElementById('importTextarea').value.trim();
      const records = JSON.parse(raw);
      const res = await api('/api/clinics/import', {
        method: 'POST',
        body: JSON.stringify({ records })
      });
      closeModal('importModal');
      showToast(`${res.result.totalImported} web sitesi olmayan klinik içe aktarıldı.`);
      await refreshAll();
    } catch (err) {
      showToast(`İçe aktarma hatası: ${err.message}`, true);
    }
  });

  document.getElementById('refreshBtn').addEventListener('click', refreshAll);
});
