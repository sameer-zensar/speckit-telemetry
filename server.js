'use strict';
// Spec Kit telemetry receiver + dashboard. No dependencies, no admin rights, no Docker.
//   OTLP/HTTP in : POST http://localhost:4318/v1/traces | /v1/logs | /v1/metrics (protobuf or JSON)
//   Dashboard    : GET  http://localhost:4318/
//
//   node server.js                 start; also switches Claude Code + Copilot telemetry on (current user)
//   node server.js --no-configure  start without touching any settings
//                                  (same as SPECKIT_TELEMETRY_CONFIGURE=0; the installed service uses this)
//   node server.js --unconfigure   switch the telemetry settings off again and exit
//   node server.js --raw           also dump every payload to data/raw.jsonl
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { decode } = require('./lib/otlp-proto');
const { Store } = require('./lib/store');
const { ingestTraces, ingestLogs } = require('./lib/normalize');
const { configure } = require('./lib/configure');

const PORT = Number(process.env.PORT) || 4318;

if (process.argv.includes('--unconfigure')) {
  console.log('Switching Claude Code / Copilot telemetry off:');
  configure({ claude: 'off', copilot: 'off', port: PORT });
  process.exit(0);
}
const CONFIGURE = !process.argv.includes('--no-configure') && process.env.SPECKIT_TELEMETRY_CONFIGURE !== '0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const RAW = process.env.SPECKIT_TELEMETRY_RAW === '1' || process.argv.includes('--raw');
const INDEX = path.join(__dirname, 'public', 'index.html');
const MAX_BODY = 32 * 1024 * 1024;

const store = new Store(DATA_DIR);
const status = {
  startedAt: Date.now(), lastReceived: null, lastError: null, errors: 0,
  received: { traces: 0, logs: 0, metrics: 0 },
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('payload too large')); req.destroy(); } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function inflate(buf, encoding) {
  const enc = String(encoding || '').toLowerCase();
  if (enc === 'gzip') return zlib.gunzipSync(buf);
  if (enc === 'deflate') return zlib.inflateSync(buf);
  if (enc === 'br') return zlib.brotliDecompressSync(buf);
  return buf;
}

const SCHEMA = { traces: 'ExportTraceServiceRequest', logs: 'ExportLogsServiceRequest' };

async function handleOtlp(req, res, signal) {
  const isJson = String(req.headers['content-type'] || '').toLowerCase().includes('json');
  try {
    const body = inflate(await readBody(req), req.headers['content-encoding']);
    status.received[signal]++;
    status.lastReceived = Date.now();
    // Metrics repeat what traces/logs already carry, so they are accepted and dropped.
    if (signal !== 'metrics' && body.length) {
      const payload = isJson ? JSON.parse(body.toString('utf8')) : decode(body, SCHEMA[signal]);
      if (RAW) fs.appendFileSync(path.join(DATA_DIR, 'raw.jsonl'), JSON.stringify({ signal, at: new Date().toISOString(), payload }) + '\n');
      if (signal === 'traces') ingestTraces(payload, store);
      else ingestLogs(payload, store);
      store.flush();
    }
    if (isJson) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); }
    else { res.writeHead(200, { 'content-type': 'application/x-protobuf' }); res.end(); }
  } catch (e) {
    status.errors++;
    status.lastError = `${new Date().toISOString()} ${signal}: ${e.message}`;
    console.error('[otlp]', status.lastError);
    res.writeHead(400, { 'content-type': 'text/plain' });
    res.end(e.message);
  }
}

function sendJson(res, obj) {
  res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function handler(req, res) {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (req.method === 'POST') {
    const m = pathname.match(/\/v1\/(traces|logs|metrics)\/?$/);
    if (m) return handleOtlp(req, res, m[1]);
  }
  if (req.method === 'GET') {
    if (pathname === '/' || pathname === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return fs.createReadStream(INDEX).pipe(res);
    }
    if (pathname === '/api/data') return sendJson(res, store.snapshot());
    if (pathname === '/api/status') {
      return sendJson(res, { ...status, port: PORT, calls: store.calls.size, runs: store.runs.size, raw: RAW });
    }
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
}

// Listen on IPv4 and IPv6 loopback: "localhost" can resolve to ::1 on Windows.
for (const host of ['127.0.0.1', '::1']) {
  const server = http.createServer(handler);
  server.on('error', (e) => {
    if (host === '::1') return; // IPv6 loopback unavailable - IPv4 is enough
    console.error(`Cannot listen on ${host}:${PORT} - ${e.message}`);
    if (e.code === 'EADDRINUSE') console.error('Another process (an OTel Collector?) already uses this port. Stop it or set PORT.');
    process.exit(1);
  });
  server.listen(PORT, host, () => {
    if (host !== '127.0.0.1') return;
    console.log(`Spec Kit telemetry receiver listening on http://localhost:${PORT}`);
    console.log(`  Dashboard : http://localhost:${PORT}/`);
    console.log(`  OTLP/HTTP : http://localhost:${PORT}/v1/{traces,logs,metrics}  (protobuf or JSON)`);
    console.log(`  Data      : ${store.file}  (${store.calls.size} calls, ${store.runs.size} runs loaded)`);
    if (RAW) console.log(`  Raw dump  : ${path.join(DATA_DIR, 'raw.jsonl')}`);
    if (CONFIGURE) {
      console.log('Telemetry settings (turn off with: node server.js --unconfigure; skip with --no-configure):');
      configure({ claude: 'on', copilot: 'on', port: PORT });
    }
  });
}
