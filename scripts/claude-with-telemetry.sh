#!/usr/bin/env bash
# Runs Claude Code with OpenTelemetry export switched on for this process only,
# pointed at the local Spec Kit telemetry receiver. All arguments go to `claude`.
#   scripts/claude-with-telemetry.sh -p "/speckit-specify ..." --permission-mode acceptEdits
# The receiver must be running (node server.js) on TELEMETRY_ENDPOINT.
set -euo pipefail

export CLAUDE_CODE_ENABLE_TELEMETRY=1
export OTEL_LOGS_EXPORTER=otlp
export OTEL_METRICS_EXPORTER=otlp
export OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
export OTEL_EXPORTER_OTLP_ENDPOINT="${TELEMETRY_ENDPOINT:-http://localhost:4318}"
export OTEL_LOGS_EXPORT_INTERVAL=2000
export OTEL_METRIC_EXPORT_INTERVAL=10000
export OTEL_LOG_TOOL_DETAILS=1
# Lets the receiver read "/speckit-..." from the prompt if command_name is missing.
# Prompt text goes only to the local receiver, which keeps the command name, not the text.
export OTEL_LOG_USER_PROMPTS=1

# Don't let a launching Claude Code session leak its own session wiring into the child.
for v in $(env | grep -oE '^CLAUDE_CODE_(CHILD_[A-Z_]*|MESSAGING_[A-Z_]*|SESSION_[A-Z_]*|ENTRYPOINT|EMIT_STARTUP_TIMING)=' | tr -d '='); do
  unset "$v"
done
unset CLAUDE_CODE_SESSION_ID 2>/dev/null || true

# CLAUDE_BIN overrides; otherwise prefer the newest binary bundled with the VS Code extension
# (often newer than a global npm install), then fall back to `claude` on PATH.
if [ -z "${CLAUDE_BIN:-}" ]; then
  CLAUDE_BIN="$(ls -d "$HOME"/.vscode/extensions/anthropic.claude-code-*/resources/native-binary/claude.exe 2>/dev/null | sort -V | tail -1)"
  [ -n "$CLAUDE_BIN" ] || CLAUDE_BIN=claude
fi
exec "$CLAUDE_BIN" "$@"
