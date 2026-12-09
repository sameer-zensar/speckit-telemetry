'use strict';
// Turns OTLP traces/logs from GitHub Copilot Chat and Claude Code into "call" and "run" records.
//
// GitHub Copilot Chat (VS Code)   -> traces
//   invoke_agent <agent>  span = one agent turn  -> run  (Spec Kit command detected here)
//   chat <model>          span = one LLM call    -> call (gen_ai.usage.* tokens)
// Claude Code                     -> log events
//   claude_code.user_prompt  event -> run  (command_name, linked by prompt.id)
//   claude_code.api_request  event -> call (tokens + cost_usd)
// Claude Code spans and metrics are ignored on purpose: they repeat the same numbers and
// would double count.

function anyVal(v) {
  if (!v || typeof v !== 'object') return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('intValue' in v) return Number(v.intValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('boolValue' in v) return v.boolValue;
  if (v.arrayValue) return (v.arrayValue.values || []).map(anyVal);
  if (v.kvlistValue) return attrs(v.kvlistValue.values);
  if ('bytesValue' in v) return v.bytesValue;
  return undefined;
}

function attrs(list) {
  const o = {};
  for (const kv of list || []) if (kv && kv.key) o[kv.key] = anyVal(kv.value);
  return o;
}

const num = (v) => {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

function nanoToMs(v) {
  if (v === undefined || v === null || v === '' || v === 0 || v === '0') return undefined;
  try {
    const ms = Number(BigInt(String(v).split('.')[0]) / 1000000n);
    return ms > 0 ? ms : undefined;
  } catch { return undefined; }
}

function toolFromService(name) {
  const s = String(name || '').toLowerCase();
  if (s.startsWith('claude-code')) return 'claude-code';
  if (s.includes('copilot')) return 'copilot';
  return s || 'unknown';
}

// "/speckit.plan", "speckit-plan", "speckit.plan.prompt.md" -> "speckit.plan"
function detectCommand(text) {
  if (typeof text !== 'string' || !text) return undefined;
  const m = text.match(/speckit[.\-_:]([a-z][a-z0-9_]*(?:-[a-z0-9_]+)*)/i);
  return m ? `speckit.${m[1].toLowerCase()}` : undefined;
}

// gen_ai.input.messages is a JSON string; only the latest user message identifies the command.
function lastUserText(messages) {
  if (typeof messages !== 'string' || !messages) return undefined;
  let parsed;
  try { parsed = JSON.parse(messages); } catch { return messages; }
  if (!Array.isArray(parsed)) return messages;
  for (let i = parsed.length - 1; i >= 0; i--) {
    const m = parsed[i];
    if (!m || m.role !== 'user') continue;
    if (typeof m.content === 'string') return m.content;
    const parts = m.parts || m.content || [];
    if (Array.isArray(parts)) {
      return parts.map((p) => (typeof p === 'string' ? p : p && (p.content || p.text || p.uri || ''))).join('\n');
    }
  }
  return undefined;
}

function ingestTraces(payload, store) {
  let n = 0;
  for (const rs of payload.resourceSpans || []) {
    const res = attrs(rs.resource && rs.resource.attributes);
    const tool = toolFromService(res['service.name']);
    for (const ss of rs.scopeSpans || []) {
      for (const sp of ss.spans || []) {
        const name = sp.name || '';
        if (name.startsWith('claude_code.')) continue; // Claude Code is read from its log events
        const a = attrs(sp.attributes);
        const start = nanoToMs(sp.startTimeUnixNano);
        const end = nanoToMs(sp.endTimeUnixNano);
        const runId = sp.traceId ? `t:${sp.traceId}` : undefined;

        if (name.startsWith('invoke_agent')) {
          store.upsert('run', {
            id: runId, tool, start, end,
            agent: a['gen_ai.agent.name'],
            agentType: a['github.copilot.agent.type'],
            sessionId: a['gen_ai.conversation.id'] || res['session.id'],
            command: detectCommand(a['gen_ai.agent.name']) || detectCommand(lastUserText(a['gen_ai.input.messages'])),
          });
          n++;
          continue;
        }

        const hasUsage = a['gen_ai.usage.input_tokens'] !== undefined || a['gen_ai.usage.output_tokens'] !== undefined;
        const isChat = name.startsWith('chat') || a['gen_ai.operation.name'] === 'chat';
        if (!isChat || !hasUsage) continue;

        // In the VS Code Agent Host (Copilot CLI runtime) one trace spans the whole chat session
        // and there is no invoke_agent span; github.copilot.interaction_id identifies one user
        // request (stable across its follow-up LLM turns), so group calls by it when present.
        // The trace-level run stays as a fallback for invoke_agent commands (Copilot Chat extension).
        const interaction = a['github.copilot.interaction_id'];
        const callRunId = interaction && sp.traceId ? `t:${sp.traceId}:${interaction}` : runId;
        store.upsert('call', {
          id: `s:${sp.spanId || `${sp.traceId}:${start}`}`,
          ts: start || Date.now(),
          tool,
          model: a['gen_ai.response.model'] || a['gen_ai.request.model'] || name.replace(/^chat\s*/, '') || 'unknown',
          input: num(a['gen_ai.usage.input_tokens']) || 0, // includes cached tokens (GenAI semconv)
          output: num(a['gen_ai.usage.output_tokens']) || 0,
          cacheRead: num(a['gen_ai.usage.cache_read.input_tokens']) || 0,
          cacheWrite: num(a['gen_ai.usage.cache_creation.input_tokens']) || 0,
          reasoning: num(a['gen_ai.usage.reasoning.output_tokens']),
          durationMs: start && end ? end - start : undefined,
          runId: callRunId,
          traceRunId: callRunId !== runId ? runId : undefined,
          sessionId: a['gen_ai.conversation.id'] || res['session.id'],
          error: a['error.type'],
        });
        const cmd = detectCommand(lastUserText(a['gen_ai.input.messages']));
        if (callRunId) {
          store.upsert('run', {
            id: callRunId, tool, start, end, command: cmd,
            sessionId: a['gen_ai.conversation.id'] || res['session.id'],
          });
        }
        n++;
      }
    }
  }
  return n;
}

function ingestLogs(payload, store) {
  let n = 0;
  for (const rl of payload.resourceLogs || []) {
    const res = attrs(rl.resource && rl.resource.attributes);
    const tool = toolFromService(res['service.name']);
    for (const sl of rl.scopeLogs || []) {
      for (const lr of sl.logRecords || []) {
        const a = attrs(lr.attributes);
        const ev = String(lr.eventName || a['event.name'] || '').replace(/^claude_code\./, '');
        if (ev !== 'user_prompt' && ev !== 'api_request') continue;

        const ts = Date.parse(a['event.timestamp']) || nanoToMs(lr.timeUnixNano) || nanoToMs(lr.observedTimeUnixNano) || Date.now();
        const promptId = a['prompt.id'];
        const runId = promptId ? `p:${promptId}` : undefined;
        const sessionId = a['session.id'] || res['session.id'];

        if (ev === 'user_prompt') {
          if (!runId) continue;
          store.upsert('run', {
            id: runId, tool, sessionId, start: ts, end: ts,
            command: detectCommand(a.command_name) || detectCommand(a.prompt) || detectCommand(a.prompt_text),
          });
          n++;
          continue;
        }

        // api_request: Claude Code reports input_tokens WITHOUT cache tokens; store total input.
        const fresh = num(a.input_tokens) || 0;
        const cacheRead = num(a.cache_read_tokens) || 0;
        const cacheWrite = num(a.cache_creation_tokens) || 0;
        const dur = num(a.duration_ms);
        store.upsert('call', {
          id: `cc:${a.request_id || a.client_request_id || `${promptId}:${a['event.sequence']}:${ts}`}`,
          ts: dur ? ts - dur : ts,
          tool,
          model: a.model || 'unknown',
          input: fresh + cacheRead + cacheWrite,
          output: num(a.output_tokens) || 0,
          cacheRead,
          cacheWrite,
          cost: num(a.cost_usd),
          durationMs: dur,
          runId,
          sessionId,
          agent: a['agent.name'],
        });
        if (runId) {
          store.upsert('run', {
            id: runId, tool, sessionId, end: ts,
            command: detectCommand(a['skill.name']) || detectCommand(a['agent.name']),
          });
        }
        n++;
      }
    }
  }
  return n;
}

module.exports = { ingestTraces, ingestLogs, detectCommand, lastUserText };
