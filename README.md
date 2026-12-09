# speckit-telemetry

Local OpenTelemetry (OTLP/HTTP) receiver and dashboard for tracking Spec Kit tool calls, models and token usage in GitHub Copilot and Claude Code.

No dependencies, no admin rights, no Docker. Needs Node.js 18 or newer (`node -v`); no `npm install` needed.

## Run

1. **Start it:** double-click `start.cmd` (Windows), or run `node server.js` (or `npm start`).
   - Dashboard: http://localhost:4318/
   - Keep the window open; closing it stops the receiver.
   - On start it switches on Claude Code and GitHub Copilot telemetry for your user, pointed at this receiver. A backup of each settings file is made first.
2. **First time only:** quit VS Code completely (File > Exit) and start it again, and restart Claude Code, so they start sending telemetry.

## Options

| Command | What it does |
| --- | --- |
| `node server.js` | Start and switch telemetry on for Claude Code + Copilot |
| `node server.js --no-configure` | Start without changing any settings (same as `SPECKIT_TELEMETRY_CONFIGURE=0`) |
| `node server.js --raw` | Also dump every payload to `data/raw.jsonl` (same as `SPECKIT_TELEMETRY_RAW=1`, or `npm run start:raw`) |
| `node server.js --unconfigure` | Switch the telemetry settings off again and exit |

Environment variables:

- `PORT` — listen port (default `4318`)
- `DATA_DIR` — where data is stored (default `./data`)

Endpoints:

- `POST /v1/traces`, `/v1/logs`, `/v1/metrics` — OTLP/HTTP in (protobuf or JSON)
- `GET /` — dashboard

## Remove

From this folder:

```sh
node unconfigure.js          # or double-click unconfigure.cmd, or: npm run unconfigure
node unconfigure.js --claude-only    # Claude Code only
node unconfigure.js --copilot-only   # Copilot (VS Code) only
```

If the server ran on a non-default port, run this with the same `PORT`. Then close the server window and delete this folder (your data is in `data/`).

## Scripts

- `scripts/claude-with-telemetry.sh` — runs Claude Code with OTLP export enabled for that process only, pointed at the receiver (`TELEMETRY_ENDPOINT`, default `http://localhost:4318`). All arguments go to `claude`.
- `scripts/speckit-pipeline.sh` — runs the Spec Kit workflow headlessly, one Claude Code process per command, each with telemetry exported to the receiver.

## Layout

- `server.js` — receiver + dashboard server
- `lib/` — OTLP protobuf decoding, normalization, storage, settings configuration
- `public/index.html` — dashboard UI
- `data/telemetry.jsonl` — stored telemetry
