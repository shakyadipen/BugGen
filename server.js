'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const CONFIG_PATH = path.join(__dirname, 'config.json');
const DEFAULT_GROQ_MODEL = 'meta-llama/llama-4-scout-17b-16e-instruct';
const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MAX_BODY_BYTES = 30 * 1024 * 1024; // 30 MB for multiple screenshots
const MASK = '••••••••';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const DEFAULT_CONFIG = {
  jiraProjectKey: '',
  jiraEmail: '',
  jiraApiToken: '',
  jiraIssueType: 'Bug',
  jiraIssueUri: '',
  groqApiKey: '',
  groqModel: DEFAULT_GROQ_MODEL,
  autoUploadOnDrop: false,
};

function readConfig() {
  try {
    if (!fs.existsSync(CONFIG_PATH)) {
      return { ...DEFAULT_CONFIG };
    }
    const raw = fs.readFileSync(CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function writeConfig(config) {
  const safe = {
    jiraProjectKey: String(config.jiraProjectKey || '').trim(),
    jiraEmail: String(config.jiraEmail || '').trim(),
    jiraApiToken: String(config.jiraApiToken || '').trim(),
    jiraIssueType: String(config.jiraIssueType || 'Bug').trim() || 'Bug',
    jiraIssueUri: String(config.jiraIssueUri || '').trim(),
    groqApiKey: String(config.groqApiKey || '').trim(),
    groqModel: String(config.groqModel || DEFAULT_GROQ_MODEL).trim() || DEFAULT_GROQ_MODEL,
    autoUploadOnDrop: Boolean(config.autoUploadOnDrop),
  };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(safe, null, 2), 'utf8');
  return safe;
}

function sanitizeConfigForClient(cfg) {
  const isJiraConfigured = Boolean(
    cfg.jiraIssueUri && cfg.jiraProjectKey && cfg.jiraApiToken
  );
  return {
    jiraProjectKey: cfg.jiraProjectKey,
    jiraEmail: cfg.jiraEmail,
    jiraApiToken: cfg.jiraApiToken ? MASK : '',
    hasJiraApiToken: Boolean(cfg.jiraApiToken),
    jiraIssueType: cfg.jiraIssueType || 'Bug',
    jiraIssueUri: cfg.jiraIssueUri,
    groqApiKey: cfg.groqApiKey ? MASK : '',
    hasGroqApiKey: Boolean(cfg.groqApiKey),
    groqModel: cfg.groqModel || DEFAULT_GROQ_MODEL,
    autoUploadOnDrop: Boolean(cfg.autoUploadOnDrop),
    isJiraConfigured,
  };
}

function normalizeJiraBaseUrl(uri) {
  if (!uri) return '';
  let candidate = uri.trim();
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = 'https://' + candidate;
  }
  const parsed = new URL(candidate);
  return parsed.origin;
}

function buildJiraAuthHeader(cfg) {
  if (cfg.jiraEmail && cfg.jiraEmail.trim()) {
    const basic = Buffer.from(`${cfg.jiraEmail.trim()}:${cfg.jiraApiToken.trim()}`).toString('base64');
    return `Basic ${basic}`;
  }
  return `Bearer ${cfg.jiraApiToken.trim()}`;
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        req.destroy();
        reject(new Error('Request payload exceeds 30 MB limit.'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        reject(new Error('Invalid JSON payload.'));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(reqPath, res) {
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const fullPath = path.resolve(PUBLIC_DIR, '.' + safePath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500);
      res.end(err.code === 'ENOENT' ? 'Not Found' : 'Server Error');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

async function testJiraConnection(cfg) {
  const result = {
    jira: { connected: false, message: '', user: null, project: null },
    groq: { configured: Boolean(cfg.groqApiKey), model: cfg.groqModel || DEFAULT_GROQ_MODEL },
  };

  if (!cfg.jiraIssueUri || !cfg.jiraApiToken || !cfg.jiraProjectKey) {
    const missing = [];
    if (!cfg.jiraProjectKey) missing.push('Project Name/Key');
    if (!cfg.jiraApiToken) missing.push('Jira API Token');
    if (!cfg.jiraIssueUri) missing.push('Jira Issue URI');
    result.jira.message = `Jira is not fully configured. Missing: ${missing.join(', ')}.`;
    return result;
  }

  let baseUrl;
  try {
    baseUrl = normalizeJiraBaseUrl(cfg.jiraIssueUri);
  } catch {
    result.jira.message = 'Invalid Jira Issue URI format. Example: https://your-domain.atlassian.net';
    return result;
  }

  const headers = {
    Authorization: buildJiraAuthHeader(cfg),
    Accept: 'application/json',
  };

  // Try Jira Cloud REST API v3 first, fallback to v2 for Server/Data Center
  let apiVersion = '3';
  let myselfRes = await fetch(`${baseUrl}/rest/api/3/myself`, { headers });
  if (myselfRes.status === 404) {
    apiVersion = '2';
    myselfRes = await fetch(`${baseUrl}/rest/api/2/myself`, { headers });
  }

  if (!myselfRes.ok) {
    const errText = await myselfRes.text();
    if (myselfRes.status === 401) {
      result.jira.message = 'Authentication failed (401). Check your Jira API token (and email for Jira Cloud).';
    } else if (myselfRes.status === 403) {
      result.jira.message = 'Access forbidden (403). Your token lacks permission or is blocked by Jira.';
    } else {
      result.jira.message = `Jira connection failed (${myselfRes.status}): ${errText.slice(0, 180)}`;
    }
    return result;
  }

  const myselfData = await myselfRes.json();
  result.jira.user = myselfData.displayName || myselfData.name || myselfData.emailAddress || 'Authenticated User';

  // Verify project key/name
  const projectKey = encodeURIComponent(cfg.jiraProjectKey.trim());
  const projectRes = await fetch(`${baseUrl}/rest/api/${apiVersion}/project/${projectKey}`, { headers });

  if (!projectRes.ok) {
    result.jira.connected = false;
    result.jira.message = `Authenticated as ${result.jira.user}, but project "${cfg.jiraProjectKey}" was not found or inaccessible (${projectRes.status}). Use the exact Jira Project Key (e.g., QA, BUG).`;
    return result;
  }

  const projectData = await projectRes.json();
  result.jira.connected = true;
  result.jira.project = `${projectData.name} (${projectData.key})`;
  result.jira.message = `Connected to Jira (${baseUrl}) as ${result.jira.user}. Project verified: ${projectData.name} (${projectData.key}).`;
  return result;
}

async function analyzeWithGroq(images, additionalNotes, apiKey, modelName) {
  const activeModel = String(modelName || DEFAULT_GROQ_MODEL).trim() || DEFAULT_GROQ_MODEL;
  if (!apiKey) {
    throw new Error('Groq API Key is not configured. Open Settings and add your Groq API key.');
  }
  if (!Array.isArray(images) || images.length === 0) {
    throw new Error('Please upload or drag-and-drop at least one screenshot.');
  }

  const systemPrompt = [
    'You are a Senior QA Engineer with 10 years of experience in manual and automated testing (Playwright & Selenium).',
    'Analyze the provided screenshot(s) and any additional notes to produce an accurate, developer-ready Jira bug report.',
    'Do not hallucinate UI details not visible in the screenshot or mentioned in the notes.',
    'Respond strictly with a valid JSON object matching this exact schema:',
    '{',
    '  "title": "Concise, descriptive bug title (max 90 chars)",',
    '  "severity": "Critical | High | Medium | Low",',
    '  "priority": "Highest | High | Medium | Low",',
    '  "summary": "Brief 1-2 sentence overview of the defect",',
    '  "description": "Detailed technical description of what is wrong based on visual evidence",',
    '  "stepsToReproduce": ["Step 1", "Step 2", "Step 3"],',
    '  "expectedResult": "What should happen under normal behavior",',
    '  "actualResult": "What is actually happening as shown in the screenshot",',
    '  "environment": "Browser / OS / URL / context inferred or noted (mark unknown if not visible)",',
    '  "suggestedLabels": ["ui", "bug"]',
    '}',
  ].join('\n');

  const userContent = [
    {
      type: 'text',
      text: additionalNotes && additionalNotes.trim()
        ? `Analyze the attached bug screenshot(s).\nAdditional Notes from QA:\n${additionalNotes.trim()}`
        : 'Analyze the attached bug screenshot(s) and generate a complete, actionable Jira bug report.',
    },
  ];

  for (const img of images) {
    if (!img || !img.dataUrl) continue;
    userContent.push({
      type: 'image_url',
      image_url: { url: img.dataUrl },
    });
  }

  const response = await fetch(GROQ_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: activeModel,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      temperature: 0.2,
      max_tokens: 1500,
      response_format: { type: 'json_object' },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Groq API error (${response.status}): ${errText.slice(0, 300)}`);
  }

  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) {
    throw new Error('Groq API returned an empty response.');
  }

  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    const match = content.match(/\{[\s\S]*\}/);
    if (!match) {
      throw new Error('Could not parse JSON bug report from Llama 4 Scout response.');
    }
    parsed = JSON.parse(match[0]);
  }

  return {
    title: parsed.title || 'Untitled Bug Report',
    severity: parsed.severity || 'Medium',
    priority: parsed.priority || 'Medium',
    summary: parsed.summary || '',
    description: parsed.description || '',
    stepsToReproduce: Array.isArray(parsed.stepsToReproduce)
      ? parsed.stepsToReproduce
      : [],
    expectedResult: parsed.expectedResult || '',
    actualResult: parsed.actualResult || '',
    environment: parsed.environment || 'Chrome (Local)',
    suggestedLabels: Array.isArray(parsed.suggestedLabels)
      ? parsed.suggestedLabels.map((l) => String(l).replace(/\s+/g, '-').toLowerCase()).slice(0, 6)
      : ['bug'],
    model: activeModel,
  };
}

function buildAdfDescription(report, additionalNotes) {
  const heading = (text) => ({
    type: 'heading',
    attrs: { level: 3 },
    content: [{ type: 'text', text }],
  });
  const paragraph = (text) => ({
    type: 'paragraph',
    content: [{ type: 'text', text: String(text || 'N/A') }],
  });
  const bulletList = (items) => ({
    type: 'orderedList',
    content: items.map((item) => ({
      type: 'listItem',
      content: [paragraph(item)],
    })),
  });

  const content = [
    heading('Summary'),
    paragraph(report.summary),
    heading('Description'),
    paragraph(report.description),
    heading('Steps to Reproduce'),
    report.stepsToReproduce?.length
      ? bulletList(report.stepsToReproduce)
      : paragraph('See attached screenshot.'),
    heading('Expected Result'),
    paragraph(report.expectedResult),
    heading('Actual Result'),
    paragraph(report.actualResult),
    heading('Metadata'),
    paragraph(`Severity: ${report.severity} | Priority: ${report.priority} | Environment: ${report.environment}`),
  ];

  if (additionalNotes && additionalNotes.trim()) {
    content.push(heading('Additional QA Notes'));
    content.push(paragraph(additionalNotes.trim()));
  }

  return { type: 'doc', version: 1, content };
}

function buildPlainDescription(report, additionalNotes) {
  const steps = report.stepsToReproduce?.length
    ? report.stepsToReproduce.map((s, i) => `${i + 1}. ${s}`).join('\n')
    : 'See attached screenshot.';
  let text = [
    `h3. Summary`,
    report.summary || 'N/A',
    '',
    `h3. Description`,
    report.description || 'N/A',
    '',
    `h3. Steps to Reproduce`,
    steps,
    '',
    `h3. Expected Result`,
    report.expectedResult || 'N/A',
    '',
    `h3. Actual Result`,
    report.actualResult || 'N/A',
    '',
    `h3. Metadata`,
    `Severity: ${report.severity} | Priority: ${report.priority} | Environment: ${report.environment}`,
  ].join('\n');

  if (additionalNotes && additionalNotes.trim()) {
    text += `\n\nh3. Additional QA Notes\n${additionalNotes.trim()}`;
  }
  return text;
}

function parseDataUrl(dataUrl) {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl || '');
  if (!match) return null;
  return {
    mimeType: match[1],
    buffer: Buffer.from(match[2], 'base64'),
  };
}

async function createJiraIssue(report, images, additionalNotes, cfg) {
  if (!cfg.jiraIssueUri || !cfg.jiraProjectKey || !cfg.jiraApiToken) {
    return {
      uploaded: false,
      skipped: true,
      message: 'Jira is not configured yet. Open Settings to configure Jira connection details.',
    };
  }

  const baseUrl = normalizeJiraBaseUrl(cfg.jiraIssueUri);
  const authHeader = buildJiraAuthHeader(cfg);

  // Detect Jira Cloud v3 vs Server/DC v2 via /myself
  let apiVersion = '3';
  const probe = await fetch(`${baseUrl}/rest/api/3/myself`, {
    headers: { Authorization: authHeader, Accept: 'application/json' },
  });
  if (probe.status === 404) {
    apiVersion = '2';
  }

  const issuePayload = {
    fields: {
      project: { key: cfg.jiraProjectKey.trim() },
      summary: (report.title || 'Bug Report').slice(0, 240),
      issuetype: { name: cfg.jiraIssueType || 'Bug' },
      description: apiVersion === '3'
        ? buildAdfDescription(report, additionalNotes)
        : buildPlainDescription(report, additionalNotes),
    },
  };

  if (Array.isArray(report.suggestedLabels) && report.suggestedLabels.length > 0) {
    issuePayload.fields.labels = report.suggestedLabels;
  }

  const createRes = await fetch(`${baseUrl}/rest/api/${apiVersion}/issue`, {
    method: 'POST',
    headers: {
      Authorization: authHeader,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(issuePayload),
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Jira issue creation failed (${createRes.status}): ${errText.slice(0, 350)}`);
  }

  const created = await createRes.json();
  const issueKey = created.key;
  const issueUrl = `${baseUrl}/browse/${issueKey}`;

  // Attach screenshot(s)
  let attachmentsUploaded = 0;
  const attachmentErrors = [];

  if (Array.isArray(images) && images.length > 0) {
    for (let i = 0; i < images.length; i++) {
      const img = images[i];
      const parsed = parseDataUrl(img?.dataUrl);
      if (!parsed) continue;
      try {
        const form = new FormData();
        const ext = parsed.mimeType.split('/')[1] || 'png';
        const fileName = (img.name || `screenshot-${i + 1}.${ext}`).replace(/[^a-zA-Z0-9._-]/g, '_');
        form.append('file', new Blob([parsed.buffer], { type: parsed.mimeType }), fileName);

        const attachRes = await fetch(`${baseUrl}/rest/api/${apiVersion}/issue/${encodeURIComponent(issueKey)}/attachments`, {
          method: 'POST',
          headers: {
            Authorization: authHeader,
            'X-Atlassian-Token': 'no-check',
            Accept: 'application/json',
          },
          body: form,
        });
        if (attachRes.ok) {
          attachmentsUploaded++;
        } else {
          attachmentErrors.push(`${fileName} (${attachRes.status})`);
        }
      } catch (err) {
        attachmentErrors.push(err.message);
      }
    }
  }

  return {
    uploaded: true,
    issueKey,
    issueUrl,
    attachmentsUploaded,
    attachmentErrors,
    message: attachmentErrors.length
      ? `Created ${issueKey}, uploaded ${attachmentsUploaded} attachment(s) (some failed: ${attachmentErrors.join(', ')}).`
      : `Created ${issueKey} and attached ${attachmentsUploaded} screenshot(s).`,
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  try {
    if (req.method === 'GET' && pathname === '/api/config') {
      const cfg = readConfig();
      return sendJson(res, 200, sanitizeConfigForClient(cfg));
    }

    if (req.method === 'POST' && pathname === '/api/config') {
      const body = await readJsonBody(req);
      const existing = readConfig();
      const updated = writeConfig({
        jiraProjectKey: body.jiraProjectKey ?? existing.jiraProjectKey,
        jiraEmail: body.jiraEmail ?? existing.jiraEmail,
        jiraApiToken: body.jiraApiToken && body.jiraApiToken !== MASK
          ? body.jiraApiToken
          : existing.jiraApiToken,
        jiraIssueType: body.jiraIssueType || 'Bug',
        jiraIssueUri: body.jiraIssueUri ?? existing.jiraIssueUri,
        groqApiKey: body.groqApiKey && body.groqApiKey !== MASK
          ? body.groqApiKey
          : existing.groqApiKey,
        groqModel: body.groqModel !== undefined
          ? String(body.groqModel).trim() || DEFAULT_GROQ_MODEL
          : existing.groqModel,
        autoUploadOnDrop: body.autoUploadOnDrop !== undefined
          ? Boolean(body.autoUploadOnDrop)
          : existing.autoUploadOnDrop,
      });
      return sendJson(res, 200, {
        ok: true,
        message: 'Settings saved successfully.',
        config: sanitizeConfigForClient(updated),
      });
    }

    if (req.method === 'POST' && pathname === '/api/test-connection') {
      const body = await readJsonBody(req);
      const existing = readConfig();
      // Allow testing unsaved form values too
      const candidate = {
        jiraProjectKey: body.jiraProjectKey !== undefined ? body.jiraProjectKey : existing.jiraProjectKey,
        jiraEmail: body.jiraEmail !== undefined ? body.jiraEmail : existing.jiraEmail,
        jiraApiToken: body.jiraApiToken && body.jiraApiToken !== MASK
          ? body.jiraApiToken
          : existing.jiraApiToken,
        jiraIssueType: body.jiraIssueType || existing.jiraIssueType || 'Bug',
        jiraIssueUri: body.jiraIssueUri !== undefined ? body.jiraIssueUri : existing.jiraIssueUri,
        groqApiKey: body.groqApiKey && body.groqApiKey !== MASK
          ? body.groqApiKey
          : existing.groqApiKey,
        groqModel: body.groqModel !== undefined
          ? String(body.groqModel).trim() || DEFAULT_GROQ_MODEL
          : existing.groqModel,
      };
      const result = await testJiraConnection(candidate);
      return sendJson(res, 200, result);
    }

    if (req.method === 'POST' && pathname === '/api/analyze') {
      const body = await readJsonBody(req);
      const cfg = readConfig();
      const images = body.images || [];
      const additionalNotes = body.additionalNotes || '';
      const shouldUploadToJira = body.uploadToJira === true;

      const report = await analyzeWithGroq(images, additionalNotes, cfg.groqApiKey, cfg.groqModel);

      let jira = { uploaded: false, skipped: true, ready: Boolean(cfg.jiraIssueUri && cfg.jiraProjectKey && cfg.jiraApiToken), message: 'Report ready. Click "Push to Jira" when you want to create the issue.' };
      if (shouldUploadToJira) {
        try {
          jira = await createJiraIssue(report, images, additionalNotes, cfg);
        } catch (jiraErr) {
          jira = {
            uploaded: false,
            skipped: false,
            error: true,
            message: jiraErr.message,
          };
        }
      }

      return sendJson(res, 200, { ok: true, report, jira });
    }

    if (req.method === 'POST' && pathname === '/api/jira/upload') {
      const body = await readJsonBody(req);
      const cfg = readConfig();
      const jira = await createJiraIssue(body.report, body.images || [], body.additionalNotes || '', cfg);
      return sendJson(res, 200, { ok: true, jira });
    }

    if (req.method === 'GET') {
      return serveStaticFile(pathname, res);
    }

    sendJson(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, () => {
  console.log(`Bug Report Creator running at http://localhost:${PORT}`);
  console.log(`Default Groq model: ${DEFAULT_GROQ_MODEL}`);
});
