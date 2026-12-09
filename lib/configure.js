'use strict';
// Turns Spec Kit telemetry export on or off for Claude Code and GitHub Copilot (VS Code),
// for the current user only. Used by server.js at start-up and by the installers.
//
//   node lib/configure.js --claude on|off|skip --copilot on|off|skip [--port 4318]
//   require('./lib/configure').configure({ claude: 'on', copilot: 'on', port: 4318 })
//
// - Claude Code: merges an "env" block into ~/.claude/settings.json (strict JSON).
//   "off" removes only the keys whose value is still the one this script set.
// - VS Code: inserts the Copilot OTel settings between marker comments in the user
//   settings.json (JSON with comments). Edits are textual, so the user's comments and
//   formatting are kept. A key the user already had is changed in place and its old value
//   kept in a comment; "off" removes the marked block and puts those old values back.
// A file is only written when something changes, and a timestamped backup is made first.
const fs = require('fs');
const os = require('os');
const path = require('path');

const claudeEnv = (endpoint) => ({
  CLAUDE_CODE_ENABLE_TELEMETRY: '1',
  OTEL_LOGS_EXPORTER: 'otlp',
  OTEL_EXPORTER_OTLP_PROTOCOL: 'http/protobuf',
  OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
  OTEL_LOG_USER_PROMPTS: '1',
  OTEL_LOG_TOOL_DETAILS: '1',
});
const copilotSettings = (endpoint) => ({
  // Copilot Chat extension (legacy Local harness and extension-hosted sessions)
  'github.copilot.chat.otel.enabled': true,
  'github.copilot.chat.otel.exporterType': 'otlp-http',
  'github.copilot.chat.otel.otlpEndpoint': endpoint,
  'github.copilot.chat.otel.captureContent': true,
  // Agent Host sessions (VS Code 1.127+): separate settings, all off by default
  'chat.agentHost.otel.enabled': true,
  'chat.agentHost.otel.exporterType': 'otlp-http',
  'chat.agentHost.otel.otlpEndpoint': endpoint,
  'chat.agentHost.otel.captureContent': true,
});
const COPILOT_KEYS = Object.keys(copilotSettings(''));
const BEGIN = '// >>> speckit-telemetry (added by the Spec Kit Telemetry installer)';
const END = '// <<< speckit-telemetry';

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const readText = (f) => fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function configure({ claude = 'skip', copilot = 'skip', port = 4318, log = (m) => console.log('  ' + m) } = {}) {
  const endpoint = `http://localhost:${Number(port) || 4318}`;
  const result = { claude: false, copilot: false }; // true = a settings file was changed

  function backup(file) {
    if (!fs.existsSync(file)) return;
    const b = `${file}.bak-speckit-${stamp()}`;
    fs.copyFileSync(file, b);
    log(`backup: ${b}`);
  }

  // ---------------- Claude Code ----------------
  function doClaude(mode) {
    const file = path.join(os.homedir(), '.claude', 'settings.json');
    let settings = {};
    let original = '';
    if (fs.existsSync(file)) {
      original = readText(file);
      try { settings = original.trim() ? JSON.parse(original) : {}; } catch (e) {
        log(`Claude Code: could not parse ${file} (${e.message}).`);
        log('Claude Code: not changed. Add the "env" block from README.md by hand.');
        return;
      }
    } else if (mode === 'off') { log('Claude Code: no settings file, nothing to remove.'); return; }

    const wanted = claudeEnv(endpoint);
    const env = settings.env && typeof settings.env === 'object' ? settings.env : {};
    const before = JSON.stringify(env);
    if (mode === 'on') {
      Object.assign(env, wanted);
      settings.env = env;
    } else {
      for (const [k, v] of Object.entries(wanted)) if (env[k] === v) delete env[k];
      if (Object.keys(env).length) settings.env = env; else delete settings.env;
    }
    if (original && JSON.stringify(settings.env || {}) === before) {
      log(`Claude Code: ${file} already up to date.`);
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    backup(file);
    fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
    result.claude = true;
    log(`Claude Code: telemetry ${mode === 'on' ? 'ON' : 'removed'} in ${file}`);
    if (mode === 'on') log('Claude Code: restart Claude Code (or restart VS Code if you use the extension) to pick it up.');
  }

  // ---------------- VS Code / Copilot ----------------
  function vscodeSettingsFiles() {
    const flavours = ['Code', 'Code - Insiders'];
    const base = process.platform === 'win32' ? process.env.APPDATA
      : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support')
        : path.join(os.homedir(), '.config');
    if (!base) return [];
    return flavours.map((f) => path.join(base, f, 'User'))
      .filter((dir) => fs.existsSync(dir))
      .map((dir) => path.join(dir, 'settings.json'));
  }
  function removeBlock(text) {
    const re = new RegExp(`[ \\t]*${escRe(BEGIN)}[\\s\\S]*?${escRe(END)}[ \\t]*\\r?\\n?`, 'g');
    return text.replace(re, '');
  }
  // "key": true /* speckit-telemetry was: false */  ->  "key": false
  const VAL = 'true|false|"[^"\\n]*"';
  const WAS = (k) => new RegExp(`("${escRe(k)}"\\s*:\\s*)(?:${VAL})\\s*/\\* speckit-telemetry was: (${VAL}) \\*/`);
  function restoreValues(text) {
    for (const k of COPILOT_KEYS) text = text.replace(WAS(k), '$1$2');
    return text;
  }
  function copilotFile(file, mode) {
    const exists = fs.existsSync(file);
    if (!exists && mode === 'off') return;
    const original = exists ? readText(file) : '{\n}\n';
    let text = restoreValues(removeBlock(original));
    if (mode === 'on') {
      const nl = text.includes('\r\n') ? '\r\n' : '\n';
      const missing = [];
      for (const [k, v] of Object.entries(copilotSettings(endpoint))) {
        // A key the user already set outside our block: update it in place, remembering the old value.
        const re = new RegExp(`("${escRe(k)}"\\s*:\\s*)(${VAL})`);
        const m = text.match(re);
        if (!m) { missing.push([k, v]); continue; }
        const nv = JSON.stringify(v);
        if (m[2] !== nv) text = text.replace(re, `$1${nv} /* speckit-telemetry was: $2 */`);
      }
      if (missing.length) {
        const brace = text.indexOf('{');
        if (brace < 0) { log(`Copilot: ${file} has no top-level object; not changed.`); return; }
        // Each line ends with a comma and goes right after "{", so the user's existing
        // entries follow it unchanged. VS Code accepts a trailing comma in settings.json.
        const block = nl + '  ' + BEGIN + nl
          + missing.map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},`).join(nl) + nl
          + '  ' + END + nl;
        text = text.slice(0, brace + 1) + block + text.slice(brace + 1).replace(/^\r?\n/, '');
      }
    }
    if (text === original) { log(`Copilot: ${file} already up to date.`); return; }
    backup(file);
    fs.writeFileSync(file, text);
    result.copilot = true;
    log(`Copilot: telemetry ${mode === 'on' ? 'ON' : 'removed'} in ${file}`);
  }
  function doCopilot(mode) {
    const files = vscodeSettingsFiles();
    if (!files.length) { log('Copilot: VS Code user settings folder not found; skipped.'); return; }
    for (const f of files) {
      try { copilotFile(f, mode); } catch (e) { log(`Copilot: could not update ${f}: ${e.message}`); }
    }
    if (mode === 'on' && result.copilot) {
      log('Copilot: quit VS Code completely (File > Exit, or Cmd+Q on a Mac) and start it again.');
      log('Copilot: Reload Window is not enough - the Agent Host keeps running until VS Code exits.');
    }
  }

  // Problems are reported but never thrown: the receiver works without these settings.
  try { if (claude === 'on' || claude === 'off') doClaude(claude); } catch (e) { log(`Claude Code: ${e.message}`); }
  try { if (copilot === 'on' || copilot === 'off') doCopilot(copilot); } catch (e) { log(`Copilot: ${e.message}`); }
  return result;
}

function cli(argv = process.argv.slice(2)) {
  const opt = (name, def) => { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] ? argv[i + 1] : def; };
  return configure({ claude: opt('claude', 'skip'), copilot: opt('copilot', 'skip'), port: opt('port', '4318') });
}

module.exports = { configure, cli };
if (require.main === module) cli();
