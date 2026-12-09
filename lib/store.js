'use strict';
// Tiny append-only store: every upsert is written as one JSON line and replayed on start-up.
// Two entities:
//   call - one LLM request (model, tokens, cost, duration)
//   run  - one user turn / slash-command invocation that groups calls (holds the Spec Kit command)
const fs = require('fs');
const path = require('path');

function clean(obj) {
  const o = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined && v !== null && v !== '') o[k] = v;
  return o;
}

function merge(cur, patch) {
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'start') cur.start = cur.start == null ? v : Math.min(cur.start, v);
    else if (k === 'end') cur.end = cur.end == null ? v : Math.max(cur.end, v);
    else if (k === 'command') { if (!cur.command) cur.command = v; } // first detection wins
    else cur[k] = v;
  }
  return cur;
}

class Store {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'telemetry.jsonl');
    this.calls = new Map();
    this.runs = new Map();
    this.pending = [];
    this.load();
  }

  load() {
    if (!fs.existsSync(this.file)) return;
    let bad = 0;
    for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const { k, d } = JSON.parse(line); this.apply(k, d); } catch { bad++; }
    }
    if (bad) console.warn(`[store] skipped ${bad} unreadable line(s) in ${this.file}`);
  }

  apply(kind, d) {
    const map = kind === 'call' ? this.calls : this.runs;
    const cur = map.get(d.id);
    map.set(d.id, cur ? merge(cur, d) : { ...d });
  }

  upsert(kind, data) {
    const d = clean(data);
    if (!d.id) return;
    this.apply(kind, d);
    this.pending.push(JSON.stringify({ k: kind, d }));
  }

  flush() {
    if (!this.pending.length) return;
    fs.appendFileSync(this.file, this.pending.join('\n') + '\n');
    this.pending = [];
  }

  snapshot() {
    const calls = [];
    for (const c of this.calls.values()) {
      const r = c.runId ? this.runs.get(c.runId) : null;
      // Copilot: a per-request run may lack the command that its trace's invoke_agent span carries.
      const t = c.traceRunId ? this.runs.get(c.traceRunId) : null;
      calls.push({
        ...c,
        command: (r && r.command) || (t && t.command) || c.command || null,
        agent: c.agent || (r && r.agent) || (t && t.agent) || null,
      });
    }
    return { now: Date.now(), calls, runs: [...this.runs.values()] };
  }
}

module.exports = { Store };
