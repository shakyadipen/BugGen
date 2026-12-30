# Bug Report Creator

A local JavaScript web application (runs in Chrome) that follows the **BGR-1** and **BGR-2** wireframes to analyze bug screenshots using **Groq API (`meta-llama/llama-4-scout-17b-16e-instruct`)** and automatically create Bug issues (with attached screenshots) in **Jira**.

Zero external npm dependencies are required — it runs on built-in Node.js (v18+) APIs.

## Prerequisites
- **Node.js 18+**
- **Google Chrome**
- A **Groq API Key**
- **Jira** project details (optional for generating reports, required for uploading to Jira)

## Run Locally
1. Open a terminal in this folder:
   ```powershell
   cd "d:\AutomationTesting\Antigravity\Bug Report Creator"
   node server.js
   ```
   *(Or run `npm start`)*
2. Open Chrome and navigate to:
   ```text
   http://localhost:3000
   ```

## Configure Settings (BGR-1)
1. Click the circular **Settings** button in the top-right corner.
2. Fill in **1. JIRA Connection Details**:
   - **Project Name / Key in Jira**: Exact project key (e.g. `QA`, `BUG`).
   - **API - Jira (Token)**: Your Jira API token (stored locally in `config.json`, which is gitignored).
   - **Jira Account Email**: Required for Jira Cloud Basic Auth (`email:token`). Leave blank only for Jira Server/Data Center Bearer tokens.
   - **Issue Type**: Defaults to `Bug`.
   - **Jira ISSUE URI**: Base URL such as `https://your-domain.atlassian.net` (any board or issue URL is normalized automatically).
3. Fill in **2. GROQ API**:
   - **Groq API Key**: Your Groq key (`gsk_...`).
   - **Vision Model**: Editable Groq model ID input (defaults to `meta-llama/llama-4-scout-17b-16e-instruct`).
   - Optional: Enable **"Auto-generate bug report & upload to Jira immediately when an image is dropped"**.
4. Click **Save**, then click **Test Connection** to verify Jira authentication and project access.

## Usage (BGR-2)
1. Drag and drop `.png`, `.jpg`, or `.jpeg` screenshots into the yellow **Drag and Drop** zone (or click to browse). Dropping onto the **Bug Report Creator** title pill is also supported.
2. Optionally type extra context into the coral **Additional Notes** field.
3. Click **Analyze and Generate** (green button).
4. The app sends the screenshot(s) to **Llama 4 Scout** via Groq, renders the structured bug report (Title, Severity, Priority, Summary, Description, Steps to Reproduce, Expected/Actual Result, Environment, Labels), and creates the Jira Bug issue with the screenshot(s) attached.
5. Use **Copy Markdown** to copy the report, or **Upload to Jira** to retry if Jira wasn't configured initially.

## Project Structure
- `server.js` — Node.js HTTP server + Groq Vision & Jira REST API v3/v2 integration
- `public/index.html` — BGR-2 main screen & BGR-1 settings screen
- `public/styles.css` — Wireframe-faithful styling
- `public/app.js` — Drag & drop, image previews, settings, and report rendering
- `package.json` — Project metadata & `start` script
- `.gitignore` — Excludes local `config.json` secrets
