'use strict';

(() => {
  const MAX_FILES = 5;
  const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg']);

  // State
  let uploadedImages = []; // { id, name, size, dataUrl }
  let lastReport = null;
  let isJiraConfigured = false;
  let isAnalyzing = false;
  let isPushingJira = false;

  // DOM - Views
  const mainView = document.getElementById('mainView');
  const settingsView = document.getElementById('settingsView');
  const reportSection = document.getElementById('reportSection');

  // DOM - Main
  const titleDropZone = document.getElementById('titleDropZone');
  const openSettingsBtn = document.getElementById('openSettingsBtn');
  const jiraDot = document.getElementById('jiraDot');
  const dropZone = document.getElementById('dropZone');
  const fileInput = document.getElementById('fileInput');
  const dropPlaceholder = document.getElementById('dropPlaceholder');
  const previewGrid = document.getElementById('previewGrid');
  const additionalNotesInput = document.getElementById('additionalNotes');
  const analyzeBtn = document.getElementById('analyzeBtn');
  const analyzeBtnText = document.getElementById('analyzeBtnText');
  const statusBanner = document.getElementById('statusBanner');

  // DOM - Report
  const reportModelChip = document.getElementById('reportModelChip');
  const jiraConnChip = document.getElementById('jiraConnChip');
  const reportTitle = document.getElementById('reportTitle');
  const reportSeverity = document.getElementById('reportSeverity');
  const reportPriority = document.getElementById('reportPriority');
  const reportEnvironment = document.getElementById('reportEnvironment');
  const reportSummary = document.getElementById('reportSummary');
  const reportDescription = document.getElementById('reportDescription');
  const reportSteps = document.getElementById('reportSteps');
  const reportExpected = document.getElementById('reportExpected');
  const reportActual = document.getElementById('reportActual');
  const reportLabels = document.getElementById('reportLabels');
  const jiraResultBanner = document.getElementById('jiraResultBanner');
  const copyReportBtn = document.getElementById('copyReportBtn');
  const copyReportText = document.getElementById('copyReportText');
  const pushJiraBtn = document.getElementById('pushJiraBtn');
  const pushJiraText = document.getElementById('pushJiraText');

  // DOM - Settings
  const backBtn = document.getElementById('backBtn');
  const settingsForm = document.getElementById('settingsForm');
  const jiraProjectKeyInput = document.getElementById('jiraProjectKey');
  const jiraEmailInput = document.getElementById('jiraEmail');
  const jiraApiTokenInput = document.getElementById('jiraApiToken');
  const jiraIssueTypeInput = document.getElementById('jiraIssueType');
  const jiraIssueUriInput = document.getElementById('jiraIssueUri');
  const groqApiKeyInput = document.getElementById('groqApiKey');
  const groqModelInput = document.getElementById('groqModel');
  const saveSettingsBtn = document.getElementById('saveSettingsBtn');
  const testConnBtn = document.getElementById('testConnBtn');
  const settingsStatus = document.getElementById('settingsStatus');

  function showBanner(el, type, message, html = false) {
    el.className = `inline-banner banner-${type}`;
    if (html) {
      el.innerHTML = message;
    } else {
      el.textContent = message;
    }
    el.hidden = false;
  }

  function hideBanner(el) {
    el.hidden = true;
    el.textContent = '';
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function switchView(viewName) {
    if (viewName === 'settings') {
      mainView.hidden = true;
      reportSection.hidden = true;
      settingsView.hidden = false;
      loadConfig();
    } else {
      settingsView.hidden = true;
      mainView.hidden = false;
      if (lastReport) {
        reportSection.hidden = false;
        syncPushJiraButton();
      }
    }
  }

  function syncPushJiraButton() {
    if (isJiraConfigured) {
      jiraConnChip.className = 'conn-chip conn-chip-ready';
      jiraConnChip.textContent = 'Jira Ready';
      pushJiraBtn.disabled = false;
      pushJiraBtn.title = 'Create this bug report in Jira and attach screenshots';
    } else {
      jiraConnChip.className = 'conn-chip conn-chip-missing';
      jiraConnChip.textContent = 'Jira Not Configured';
      pushJiraBtn.disabled = true;
      pushJiraBtn.title = 'Open Settings and configure Jira connection details first';
    }
  }

  function updateJiraStatusUI(cfg) {
    isJiraConfigured = Boolean(cfg.isJiraConfigured);
    jiraDot.className = 'status-dot ' + (isJiraConfigured ? 'dot-green' : 'dot-amber');
    jiraDot.title = isJiraConfigured
      ? 'Jira credentials configured (click Settings to test connection)'
      : 'Jira connection not configured yet';
    syncPushJiraButton();
  }

  async function loadConfig() {
    try {
      const res = await fetch('/api/config');
      const cfg = await res.json();
      jiraProjectKeyInput.value = cfg.jiraProjectKey || '';
      jiraEmailInput.value = cfg.jiraEmail || '';
      jiraApiTokenInput.value = cfg.jiraApiToken || '';
      jiraIssueTypeInput.value = cfg.jiraIssueType || 'Bug';
      jiraIssueUriInput.value = cfg.jiraIssueUri || '';
      groqApiKeyInput.value = cfg.groqApiKey || '';
      groqModelInput.value = cfg.groqModel || 'meta-llama/llama-4-scout-17b-16e-instruct';
      updateJiraStatusUI(cfg);
    } catch (err) {
      showBanner(settingsStatus, 'error', `Failed to load settings: ${err.message}`);
    }
  }

  function getSettingsPayload() {
    return {
      jiraProjectKey: jiraProjectKeyInput.value.trim(),
      jiraEmail: jiraEmailInput.value.trim(),
      jiraApiToken: jiraApiTokenInput.value.trim(),
      jiraIssueType: jiraIssueTypeInput.value.trim() || 'Bug',
      jiraIssueUri: jiraIssueUriInput.value.trim(),
      groqApiKey: groqApiKeyInput.value.trim(),
      groqModel: groqModelInput.value.trim(),
    };
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
      reader.readAsDataURL(file);
    });
  }

  function renderPreviews() {
    if (uploadedImages.length === 0) {
      dropPlaceholder.hidden = false;
      previewGrid.hidden = true;
      previewGrid.innerHTML = '';
      return;
    }

    dropPlaceholder.hidden = true;
    previewGrid.hidden = false;
    previewGrid.innerHTML = '';

    for (const img of uploadedImages) {
      const card = document.createElement('div');
      card.className = 'preview-item';

      const imageEl = document.createElement('img');
      imageEl.src = img.dataUrl;
      imageEl.alt = img.name;

      const metaEl = document.createElement('div');
      metaEl.className = 'preview-meta';
      metaEl.textContent = img.name;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'remove-img-btn';
      removeBtn.setAttribute('aria-label', `Remove ${img.name}`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        uploadedImages = uploadedImages.filter((item) => item.id !== img.id);
        renderPreviews();
      });

      card.appendChild(imageEl);
      card.appendChild(metaEl);
      card.appendChild(removeBtn);
      previewGrid.appendChild(card);
    }
  }

  async function handleFiles(fileList) {
    hideBanner(statusBanner);
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const valid = [];
    const rejected = [];

    for (const file of files) {
      const extOk = /\.(png|jpe?g)$/i.test(file.name);
      if (ALLOWED_TYPES.has(file.type) || extOk) {
        valid.push(file);
      } else {
        rejected.push(file.name);
      }
    }

    if (rejected.length > 0) {
      showBanner(
        statusBanner,
        'warning',
        `Unsupported file type skipped: ${rejected.join(', ')}. Allowed: png, jpg, jpeg.`
      );
    }

    if (valid.length === 0) return;

    const slotsLeft = MAX_FILES - uploadedImages.length;
    if (slotsLeft <= 0) {
      showBanner(statusBanner, 'warning', `Maximum of ${MAX_FILES} screenshots reached. Remove one to add another.`);
      return;
    }

    for (const file of valid.slice(0, slotsLeft)) {
      const dataUrl = await readFileAsDataUrl(file);
      uploadedImages.push({
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        name: file.name,
        size: file.size,
        dataUrl,
      });
    }

    renderPreviews();
  }

  function renderReport(report, jira) {
    lastReport = report;
    reportModelChip.textContent = `${report.model || groqModelInput.value.trim() || 'meta-llama/llama-4-scout-17b-16e-instruct'} · Groq`;
    reportTitle.textContent = report.title || 'Untitled Bug Report';
    reportSeverity.textContent = `Severity: ${report.severity || 'Medium'}`;
    reportPriority.textContent = `Priority: ${report.priority || 'Medium'}`;
    reportEnvironment.textContent = `Environment: ${report.environment || 'Chrome (Local)'}`;
    reportSummary.textContent = report.summary || '—';
    reportDescription.textContent = report.description || '—';
    reportExpected.textContent = report.expectedResult || '—';
    reportActual.textContent = report.actualResult || '—';

    reportSteps.innerHTML = '';
    const steps = Array.isArray(report.stepsToReproduce) && report.stepsToReproduce.length > 0
      ? report.stepsToReproduce
      : ['Review attached screenshot for reproduction context.'];
    for (const step of steps) {
      const li = document.createElement('li');
      li.textContent = step;
      reportSteps.appendChild(li);
    }

    reportLabels.innerHTML = '';
    for (const label of report.suggestedLabels || []) {
      const span = document.createElement('span');
      span.className = 'label-pill';
      span.textContent = `#${label}`;
      reportLabels.appendChild(span);
    }

    syncPushJiraButton();

    if (jira?.uploaded) {
      const linkHtml = jira.issueUrl
        ? `<a href="${escapeHtml(jira.issueUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(jira.issueKey)}</a>`
        : escapeHtml(jira.issueKey);
      showBanner(
        jiraResultBanner,
        'success',
        `Pushed to Jira: ${linkHtml} — ${escapeHtml(jira.message)}`,
        true
      );
      pushJiraText.textContent = 'Push Again';
    } else if (jira?.error) {
      showBanner(jiraResultBanner, 'error', `Jira upload failed: ${jira.message}`);
      pushJiraText.textContent = 'Retry Push to Jira';
    } else {
      pushJiraText.textContent = 'Push to Jira';
      showBanner(
        jiraResultBanner,
        isJiraConfigured ? 'info' : 'warning',
        isJiraConfigured
          ? 'Review the generated bug report below, then click "Push to Jira" to create the issue and attach screenshots.'
          : 'Jira is not configured yet. Open Settings to configure Jira credentials before pushing.'
      );
    }

    reportSection.hidden = false;
    reportSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function analyzeAndGenerate() {
    if (isAnalyzing) return;
    if (uploadedImages.length === 0) {
      showBanner(statusBanner, 'warning', 'Please drag and drop (or browse) at least one PNG/JPG screenshot first.');
      return;
    }

    isAnalyzing = true;
    analyzeBtn.disabled = true;
    analyzeBtnText.textContent = 'Analyzing...';
    showBanner(statusBanner, 'info', 'Analyzing screenshot(s) with Groq Vision model. This will NOT upload to Jira automatically.');

    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          images: uploadedImages,
          additionalNotes: additionalNotesInput.value.trim(),
          uploadToJira: false,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
      }

      renderReport(data.report, data.jira);
      showBanner(statusBanner, 'success', 'Bug report generated below. Click "Push to Jira" whenever you are ready to upload it.');
    } catch (err) {
      showBanner(statusBanner, 'error', `Error: ${err.message}`);
    } finally {
      isAnalyzing = false;
      analyzeBtn.disabled = false;
      analyzeBtnText.textContent = 'Analyze and Generate';
    }
  }

  async function pushToJira() {
    if (!lastReport || isPushingJira) return;
    if (!isJiraConfigured) {
      showBanner(jiraResultBanner, 'warning', 'Jira is not configured yet. Open Settings and save your Jira connection details.');
      return;
    }

    isPushingJira = true;
    pushJiraBtn.disabled = true;
    pushJiraText.textContent = 'Pushing to Jira...';
    showBanner(jiraResultBanner, 'info', 'Creating Jira issue and uploading screenshot attachment(s)...');

    try {
      const res = await fetch('/api/jira/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          report: lastReport,
          images: uploadedImages,
          additionalNotes: additionalNotesInput.value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Jira upload failed.');
      }
      if (data.jira?.uploaded) {
        renderReport(lastReport, data.jira);
      } else {
        showBanner(jiraResultBanner, 'warning', data.jira?.message || 'Jira upload skipped.');
        pushJiraText.textContent = 'Push to Jira';
      }
    } catch (err) {
      showBanner(jiraResultBanner, 'error', `Jira upload failed: ${err.message}`);
      pushJiraText.textContent = 'Retry Push to Jira';
    } finally {
      isPushingJira = false;
      syncPushJiraButton();
    }
  }

  function buildMarkdown(report) {
    const steps = (report.stepsToReproduce || []).map((s, i) => `${i + 1}. ${s}`).join('\n');
    return [
      `# ${report.title}`,
      '',
      `**Severity:** ${report.severity} | **Priority:** ${report.priority} | **Environment:** ${report.environment}`,
      '',
      `## Summary`,
      report.summary,
      '',
      `## Description`,
      report.description,
      '',
      `## Steps to Reproduce`,
      steps,
      '',
      `## Expected Result`,
      report.expectedResult,
      '',
      `## Actual Result`,
      report.actualResult,
      '',
      additionalNotesInput.value.trim()
        ? `## Additional QA Notes\n${additionalNotesInput.value.trim()}`
        : '',
    ].join('\n').trim();
  }

  function attachDropHandlers(targetEl) {
    ['dragenter', 'dragover'].forEach((evtName) => {
      targetEl.addEventListener(evtName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        targetEl.classList.add('drag-over');
      });
    });

    ['dragleave', 'drop'].forEach((evtName) => {
      targetEl.addEventListener(evtName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        targetEl.classList.remove('drag-over');
      });
    });

    targetEl.addEventListener('drop', (e) => {
      handleFiles(e.dataTransfer?.files);
    });
  }

  // Event Wiring
  attachDropHandlers(dropZone);
  attachDropHandlers(titleDropZone);

  dropZone.addEventListener('click', (e) => {
    if (e.target.classList.contains('remove-img-btn')) return;
    fileInput.click();
  });

  dropZone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });

  fileInput.addEventListener('change', () => {
    handleFiles(fileInput.files);
    fileInput.value = '';
  });

  analyzeBtn.addEventListener('click', analyzeAndGenerate);
  pushJiraBtn.addEventListener('click', pushToJira);

  copyReportBtn.addEventListener('click', async () => {
    if (!lastReport) return;
    try {
      await navigator.clipboard.writeText(buildMarkdown(lastReport));
      copyReportText.textContent = 'Copied!';
      setTimeout(() => { copyReportText.textContent = 'Copy Markdown'; }, 1500);
    } catch {
      copyReportText.textContent = 'Copy failed';
      setTimeout(() => { copyReportText.textContent = 'Copy Markdown'; }, 1500);
    }
  });

  openSettingsBtn.addEventListener('click', () => switchView('settings'));
  backBtn.addEventListener('click', () => switchView('main'));

  document.querySelectorAll('.toggle-vis').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = document.getElementById(btn.dataset.target);
      if (!target) return;
      const isHidden = target.type === 'password';
      target.type = isHidden ? 'text' : 'password';
      btn.textContent = isHidden ? 'Hide' : 'Show';
    });
  });

  settingsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    saveSettingsBtn.disabled = true;
    hideBanner(settingsStatus);

    try {
      const res = await fetch('/api/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(getSettingsPayload()),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Failed to save settings.');
      }
      jiraApiTokenInput.value = data.config.jiraApiToken || '';
      groqApiKeyInput.value = data.config.groqApiKey || '';
      groqModelInput.value = data.config.groqModel || 'meta-llama/llama-4-scout-17b-16e-instruct';
      updateJiraStatusUI(data.config);
      showBanner(settingsStatus, 'success', 'Settings saved locally. Click "Test Connection" to verify Jira.');
    } catch (err) {
      showBanner(settingsStatus, 'error', err.message);
    } finally {
      saveSettingsBtn.disabled = false;
    }
  });

  testConnBtn.addEventListener('click', async () => {
    testConnBtn.disabled = true;
    showBanner(settingsStatus, 'info', 'Testing Jira connection...');

    try {
      const res = await fetch('/api/test-connection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(getSettingsPayload()),
      });
      const data = await res.json();
      if (data.jira?.connected) {
        isJiraConfigured = true;
        jiraDot.className = 'status-dot dot-green';
        syncPushJiraButton();
        showBanner(
          settingsStatus,
          'success',
          `${data.jira.message} | Groq API key: ${data.groq?.configured ? 'Configured' : 'Missing'} (${data.groq?.model}).`
        );
      } else {
        isJiraConfigured = false;
        jiraDot.className = 'status-dot dot-amber';
        syncPushJiraButton();
        showBanner(
          settingsStatus,
          'warning',
          `${data.jira?.message || 'Jira is not connected.'} | Groq API key: ${data.groq?.configured ? 'Configured' : 'Missing'}.`
        );
      }
    } catch (err) {
      showBanner(settingsStatus, 'error', `Connection test failed: ${err.message}`);
    } finally {
      testConnBtn.disabled = false;
    }
  });

  // Initial load
  loadConfig();
})();
