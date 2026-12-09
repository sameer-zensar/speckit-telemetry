#!/usr/bin/env bash
# Runs the Spec Kit workflow for the doc-pack starter kit, one headless Claude Code process per
# command, each with telemetry exported to the local receiver (see claude-with-telemetry.sh).
#   speckit-pipeline.sh spec      # constitution, specify, clarify, checklist, plan, tasks, analyze
#   speckit-pipeline.sh build     # implement (+ harness runs)
#   speckit-pipeline.sh console   # feature 002: operator console (specify, plan, tasks, implement)
#   speckit-pipeline.sh <step>    # any single step name below
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
KIT="${KIT:-$(cd "$HERE/../../doc-pack-implementation" && pwd)}"
MODEL="${MODEL:-claude-opus-5-5}"
LOGDIR="$KIT/evidence/doc-pack/agent-runs"
mkdir -p "$LOGDIR"

COMMON='
---
Run conditions (read carefully):
- This is a NON-INTERACTIVE run: no human will answer questions. Wherever the command would ask the user, decide from the evidence (inputs/contract/, inputs/recorded-traffic/, harness/tests/, PROBLEM-STATEMENT.md, worksheets/), record the decision with its evidence, and continue to the end.
- Never read or use anything in facilitator-only/. Never modify harness/, inputs/, db/seed/, db/scripts/ or db/migrations/0001_reference.sql.
- Scope: the contract service follows the PROBLEM-STATEMENT scope boundary exactly. The product owner has separately and explicitly requested an operator console UI; it is a separate feature (002) and a separate process that uses only the public API. It must never be needed for the harness to pass and must not add endpoints to the contract service.
- Evidence for the workshop goes in evidence/doc-pack/.'

prompt_for() {
  case "$1" in
    constitution) cat <<'EOF'
/speckit-constitution Doc Pack Service constitution. Principles, each checkable by a reviewer:
1. Contract fidelity over elegance: the upstream caller must not notice the switch from the incumbent vendor. inputs/contract/ and inputs/recorded-traffic/ are the evidence; the harness is the yardstick.
2. Idempotent creates: no retry, and no concurrent duplicate request, ever creates a second pack.
3. Durable on SQLite: anything the service has acknowledged survives a restart. DATABASE_PATH and db/pragmas.sql on every connection; kit-owned files untouched; our tables only in migrations 0002 onwards.
4. Spec first, evidence over opinion: every divergence between the guide and the recordings is decided in the spec with its evidence, never silently in code.
5. No scope creep in the service: no signature cryptography, audit/compliance layer or UI inside the contract service. Exception: the product owner explicitly requested a separate, optional operator console (own process, uses only the public contract API, never needed for the harness).
6. Progress is measured only by the harness summary, recorded in evidence/doc-pack/.
Conflict resolution order: contract fidelity > durability > idempotency > simplicity. Ratified today.
EOF
    ;;
    specify) cat <<'EOF'
/speckit-specify Build the document packaging and distribution service described by inputs/contract/ (openapi.yaml and integration-guide.md), behaving the way the incumbent's recorded traffic in inputs/recorded-traffic/ shows, for use cases UC1-UC8 in PROBLEM-STATEMENT.md: assembly from templates and sample documents with validation, dispatch with routing order (sequential and parallel signers), status tracking by polling and webhooks, decline, retrieval of the executed copy and completion record, void and corrected versions, idempotent creates (including concurrent duplicates), reminders and expiry under the test clock, and durability across a restart. Read harness/tests/*.test.mjs as executable examples of expected behaviour.
Integration target (also fill in worksheets/integration-target.md and copy it to evidence/doc-pack/): the broker's Policy Administration and Placement System (PAS). It produces packs for terms of business, renewals, mid-term endorsements, change of broker, claim discharge and premium finance (UC1-UC8); calls synchronously over HTTPS; uses its own transaction reference as external_ref; retries on timeout with the same Idempotency-Key; consumes webhooks, with polling as a fallback.
Use the short name doc-pack-service.
EOF
    ;;
    clarify) cat <<'EOF'
/speckit-clarify Focus on where the vendor guide/OpenAPI and the recorded traffic or harness tests disagree or are silent: status codes and error codes, field names and formats, timestamps and time zones, webhook payloads, ordering and retries, reminders and expiry timing, void and corrected-version rules, idempotency (same key with a different body, concurrent requests), and what must survive a restart. Answer each question yourself from the evidence (cite file and seq / test name), encode the answers in the spec's Clarifications section and the affected FRs, and fill in the divergence log as specs/<feature>/divergence-log.md and evidence/doc-pack/divergence-log.md. Also complete the data rules (worksheets/data-rules.md) as FRs.
EOF
    ;;
    checklist) cat <<'EOF'
/speckit-checklist Requirement-quality checklist focused on completeness, testability, failure paths and data rules (uniqueness, restart survival, void retention, immutability after completion). After the checklist, add an FR-to-test traceability table to spec.md (FR | harness test(s) as "capability › [UCn] name" from harness/tests/*.test.mjs | gap?) and list every FR without a test and every test without an FR. Fix the requirement gaps you find in spec.md.
EOF
    ;;
    plan) cat <<'EOF'
/speckit-plan Stack: Node.js 22+ with ES modules and the built-in node:http server (no web framework), SQLite through better-sqlite3 13.2.0 (already in package.json; .npmrc ignore-scripts=true so the bundled binary is used). Read DATABASE_PATH from the environment or .env exactly as db/config.mjs does, and apply db/pragmas.sql on every connection. Our tables go in db/migrations/0002_*.sql onwards and are applied by npm run db:init (check db/scripts/ to see how migrations are discovered). Service code in src/, started with npm start on PORT (default 8080). The plan must cover: how POST /test/reset restores the seeded baseline; a persisted test clock; webhook delivery from a durable outbox with retries; a scheduler for reminders and expiry driven by the test clock; concurrency-safe idempotency backed by a constraint; and a RESTART_CMD script that works from Git Bash and PowerShell on Windows (stops the service, relaunches it detached, returns). Produce plan.md, research.md, data-model.md (each table and constraint annotated with the FR it enforces), contracts/, quickstart.md and the list of 0002+ migrations (also write evidence/doc-pack/migrations.md). No new runtime dependencies.
EOF
    ;;
    tasks) cat <<'EOF'
/speckit-tasks Order the tasks so that each phase ends with one harness capability turning green, in harness order: assembly, dispatch, status, retrieval, void, idempotency, expiry, persistence. Each phase ends with a harness run task (BASE_URL=http://127.0.0.1:8080 npm run harness -- <capability>) and an evidence task (copy harness/results/latest.json to evidence/doc-pack/harness/ and add a line to evidence/doc-pack/harness-timeline.md).
EOF
    ;;
    analyze) cat <<'EOF'
/speckit-analyze Check spec.md, plan.md, data-model.md and tasks.md against each other and the constitution. Because this run is non-interactive and the owner has pre-approved remediation, after producing the report apply the fixes for every CRITICAL and HIGH finding directly in the artefacts, then list the remaining MEDIUM/LOW findings with an owner (a role) in evidence/doc-pack/analyze-findings.md.
EOF
    ;;
    implement) cat <<'EOF'
/speckit-implement Implement every task in tasks.md, phase by phase. Run npm run db:reset before the first harness run (stop the service first). Start the service in the background on port 8080 and, after each phase, run the harness for that capability; at the end run the full harness with RESTART_CMD set. After each run copy harness/results/latest.json into evidence/doc-pack/harness/ and add a line to evidence/doc-pack/harness-timeline.md. When a test fails, decide whether it is a spec gap or a code gap; fix the spec first if the spec was wrong, then the code. Keep going until the full harness (including persistence) passes or you have exhausted reasonable fixes, then write the final summary to evidence/doc-pack/harness-timeline.md. Stop the service before you finish.
EOF
    ;;
    console-specify) cat <<'EOF'
/speckit-specify Operator console for the doc pack service: a separate, professional web UI for the broker operations team who look after document packs. It runs as its own small process and uses only the service's public API (the contract in inputs/contract/openapi.yaml: list and get packs, dispatch, void, executed copy, completion record, and in test mode the clock plus simulated view/sign/decline). It must add no endpoints to the contract service and is never needed for the harness. Capabilities: an overview with pack counts per status and packs needing attention (expiring soon, declined, partially signed); a pack list with status filter, search by external_ref or pack id, and sorting; a pack detail page with documents in order, signers grouped by routing order with their state, the status history and webhook/reminder activity when the API exposes it; actions with confirmation (dispatch, void with a reason, and in test mode simulate view/sign/decline and move the test clock); viewing the completion record and opening the executed copy. Quality bar: looks like a polished enterprise product, responsive from phone to desktop, keyboard accessible, WCAG 2.1 AA contrast, light and dark themes, clear empty, loading and error states. Use the short name operator-console.
EOF
    ;;
    console-plan) cat <<'EOF'
/speckit-plan Put the console in console/ with no build step and no new npm dependencies: a small Node.js node:http server (console/server.mjs, port CONSOLE_PORT default 5180) that serves static files and proxies /api/* to SERVICE_URL (default http://127.0.0.1:8080) so the browser needs no CORS; the UI is semantic HTML, modern CSS (custom properties for light/dark design tokens, CSS grid) and vanilla ES modules with a hash router. Define a small design system (typography scale, spacing, colour tokens, status badges, buttons, tables, dialogs, toasts) in the plan. Add npm script "console". Produce plan.md, research.md, data-model.md (view models only, no tables), contracts/ (which service endpoints each screen uses) and quickstart.md.
EOF
    ;;
    console-tasks) cat <<'EOF'
/speckit-tasks Order by user story priority; each story independently demoable against a running service seeded with npm run db:reset. Include a final polish phase for accessibility (keyboard, focus, contrast), responsive layout checks and empty/error states.
EOF
    ;;
    console-implement) cat <<'EOF'
/speckit-implement Implement every task for the operator console. To verify, run npm run db:reset, start the service (npm start) and the console (npm run console) in the background, create and drive a few packs through the API (for example the fixtures in db/seed/use-cases/), and check every screen and action with HTTP requests. Make sure the contract service code and the harness result are unaffected: run the full harness again at the end and record it in evidence/doc-pack/harness-timeline.md. Stop both processes before you finish.
EOF
    ;;
    # ---------- fast track (15-minute demo): subset of capabilities, lean artefacts ----------
    fast-plan) cat <<'EOF'
/speckit-plan DEMO FAST TRACK - time-box 3 minutes, lean artefacts only (plan.md and data-model.md; skip research.md, contracts/ and quickstart.md). Scope for this iteration: assembly, dispatch, status (polling, webhooks, decline) and retrieval - use cases UC1-UC5. Void, idempotency, expiry and persistence are deferred to a later iteration (list them as deferred). Stack: Node.js 22+ ES modules, built-in node:http (no framework), better-sqlite3 (already installed), DATABASE_PATH as in db/config.mjs and db/pragmas.sql on every connection, our tables in db/migrations/0002_*.sql applied by npm run db:init. Service in src/, npm start on PORT (default 8080). POST /test/reset and /test/clock must work because the harness calls them before every group. Webhooks POSTed to callback_url directly (simple retry).
EOF
    ;;
    fast-tasks) cat <<'EOF'
/speckit-tasks DEMO FAST TRACK - time-box 2 minutes. Only these phases: setup, foundational (db, http router, errors, /health, /test/reset, /test/clock), assembly, dispatch, status, retrieval. Keep it to about 20 tasks. Put void, idempotency, expiry and persistence in a single "Deferred" section with no task breakdown.
EOF
    ;;
    fast-implement) cat <<'EOF'
/speckit-implement DEMO FAST TRACK - time-box about 10 minutes; write the code in few, large edits rather than many small ones. Implement the tasks in tasks.md (skip the Deferred section; those endpoints may answer 501 NOT_IMPLEMENTED in the contract's error shape). Add "start": "node src/server.mjs" (or your entry point) to package.json scripts. Then: npm run db:reset, start the service in the background on port 8080, run BASE_URL=http://127.0.0.1:8080 npm run harness -- assembly dispatch status retrieval, fix failures for at most two rounds, copy harness/results/latest.json to evidence/doc-pack/harness/ and add a line to evidence/doc-pack/harness-timeline.md. Stop the service before you finish and report the pass/fail numbers.
EOF
    ;;
    fast-console-specify) cat <<'EOF'
/speckit-specify DEMO FAST TRACK - time-box 3 minutes, keep the spec short (3 user stories, about 12 FRs). Operator console: a separate, professional web UI for the broker operations team, running as its own process and using only the doc pack service's public API (inputs/contract/openapi.yaml): an overview with pack counts per status, a searchable/filterable pack list, a pack detail page (documents in order, signers by routing order with their state, status), and actions - dispatch, and in test mode simulate sign/decline for a signer - plus links to the completion record and executed copy. Polished enterprise look, responsive, keyboard accessible, light and dark themes. Use the short name operator-console.
EOF
    ;;
    fast-console-plan) cat <<'EOF'
/speckit-plan DEMO FAST TRACK - time-box 2 minutes, plan.md only. console/ folder, no build step, no npm dependencies: console/server.mjs (node:http, port CONSOLE_PORT default 5180) serves static files and proxies /api/* to SERVICE_URL (default http://127.0.0.1:8080). UI: semantic HTML, modern CSS with design tokens (light/dark), vanilla ES modules, hash router. Define a compact design system: Inter/system font stack, spacing scale, colour tokens, status badges, buttons, tables, dialogs, toasts.
EOF
    ;;
    fast-console-tasks) cat <<'EOF'
/speckit-tasks DEMO FAST TRACK - time-box 2 minutes, about 10 tasks, grouped by user story.
EOF
    ;;
    fast-console-implement) cat <<'EOF'
/speckit-implement DEMO FAST TRACK - time-box about 8 minutes; write each file in one go. Implement the operator console tasks. Do NOT edit package.json, src/ or db/ (another agent is building the service at the same time) - the console starts with: node console/server.mjs. Do not start or test the contract service. Verify only that the console server starts, serves the pages and that /api/* is proxied (a 502 JSON error while the service is down is expected and must be shown nicely in the UI). Stop the console server before you finish.
EOF
    ;;
    *) return 1 ;;
  esac
}

run_step() {
  local step="$1" prompt
  prompt="$(prompt_for "$step")" || { echo "unknown step: $step" >&2; return 2; }
  prompt="$prompt$COMMON"
  local log="$LOGDIR/$(date +%Y%m%d-%H%M%S)-$step.jsonl"
  echo "==> [$(date +%H:%M:%S)] $step  (log: $log)"
  ( cd "$KIT" && bash "$HERE/claude-with-telemetry.sh" -p "$prompt" \
      --model "$MODEL" \
      --permission-mode acceptEdits \
      --allowedTools "Bash" "PowerShell" "Read" "Edit" "Write" "Glob" "Grep" "Skill" "TodoWrite" \
      --output-format stream-json --verbose ) > "$log" 2>&1
  local rc=$?
  # last result line: cost, turns, duration
  node -e '
    const fs=require("fs"); const lines=fs.readFileSync(process.argv[1],"utf8").trim().split("\n");
    for (let i=lines.length-1;i>=0;i--) { try { const j=JSON.parse(lines[i]); if (j.type==="result") {
      console.log(`    ${j.subtype}  turns=${j.num_turns}  cost=$${(j.total_cost_usd||0).toFixed(2)}  time=${Math.round((j.duration_ms||0)/1000)}s`);
      console.log("    " + String(j.result||"").split("\n").slice(-6).join("\n    ")); process.exit(0);} } catch {} }
    console.log("    (no result line — see log)");' "$log"
  return $rc
}

case "${1:-}" in
  spec)    steps=(constitution specify clarify checklist plan tasks analyze) ;;
  build)   steps=(implement) ;;
  console) steps=(console-specify console-plan console-tasks console-implement) ;;
  fast-service) steps=(fast-plan fast-tasks fast-implement) ;;
  fast-console) steps=(fast-console-specify fast-console-plan fast-console-tasks fast-console-implement) ;;
  "")      echo "usage: $0 spec|build|console|<step>"; exit 2 ;;
  *)       steps=("$1") ;;
esac

for s in "${steps[@]}"; do
  run_step "$s" || { echo "!! step $s failed (exit $?) - stopping"; exit 1; }
done
echo "==> [$(date +%H:%M:%S)] done: ${steps[*]}"
