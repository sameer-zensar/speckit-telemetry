'use strict';
// Minimal, dependency-free decoder for OTLP/HTTP protobuf payloads (traces + logs).
// It produces objects shaped like OTLP/JSON, so one normalizer handles both encodings.
// Only the fields the dashboard needs are mapped; unknown fields are skipped safely.

class Reader {
  constructor(buf) { this.buf = buf; this.pos = 0; }
  eof() { return this.pos >= this.buf.length; }
  need(n) { if (this.pos + n > this.buf.length) throw new Error('truncated protobuf message'); }
  varint() {
    let result = 0n, shift = 0n, b;
    do {
      this.need(1);
      b = this.buf[this.pos++];
      result |= BigInt(b & 0x7f) << shift;
      shift += 7n;
    } while (b & 0x80);
    return result;
  }
  fixed64() { this.need(8); const v = this.buf.readBigUInt64LE(this.pos); this.pos += 8; return v; }
  double() { this.need(8); const v = this.buf.readDoubleLE(this.pos); this.pos += 8; return v; }
  fixed32() { this.need(4); const v = this.buf.readUInt32LE(this.pos); this.pos += 4; return v; }
  bytes() {
    const len = Number(this.varint());
    this.need(len);
    const s = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    return s;
  }
  skip(wt) {
    switch (wt) {
      case 0: this.varint(); break;
      case 1: this.need(8); this.pos += 8; break;
      case 2: this.bytes(); break;
      case 5: this.need(4); this.pos += 4; break;
      default: throw new Error(`unsupported protobuf wire type ${wt}`);
    }
  }
}

// field number -> [jsonName, type, repeated]
const SCHEMAS = {
  KeyValue: { 1: ['key', 'string'], 2: ['value', 'AnyValue'] },
  AnyValue: {
    1: ['stringValue', 'string'], 2: ['boolValue', 'bool'], 3: ['intValue', 'int64'],
    4: ['doubleValue', 'double'], 5: ['arrayValue', 'ArrayValue'], 6: ['kvlistValue', 'KeyValueList'],
    7: ['bytesValue', 'bytes'],
  },
  ArrayValue: { 1: ['values', 'AnyValue', true] },
  KeyValueList: { 1: ['values', 'KeyValue', true] },
  Resource: { 1: ['attributes', 'KeyValue', true] },
  InstrumentationScope: { 1: ['name', 'string'], 2: ['version', 'string'], 3: ['attributes', 'KeyValue', true] },

  ExportTraceServiceRequest: { 1: ['resourceSpans', 'ResourceSpans', true] },
  ResourceSpans: { 1: ['resource', 'Resource'], 2: ['scopeSpans', 'ScopeSpans', true] },
  ScopeSpans: { 1: ['scope', 'InstrumentationScope'], 2: ['spans', 'Span', true] },
  Span: {
    1: ['traceId', 'hex'], 2: ['spanId', 'hex'], 4: ['parentSpanId', 'hex'], 5: ['name', 'string'],
    6: ['kind', 'uint'], 7: ['startTimeUnixNano', 'fixed64'], 8: ['endTimeUnixNano', 'fixed64'],
    9: ['attributes', 'KeyValue', true], 11: ['events', 'SpanEvent', true], 15: ['status', 'Status'],
  },
  SpanEvent: { 1: ['timeUnixNano', 'fixed64'], 2: ['name', 'string'], 3: ['attributes', 'KeyValue', true] },
  Status: { 2: ['message', 'string'], 3: ['code', 'uint'] },

  ExportLogsServiceRequest: { 1: ['resourceLogs', 'ResourceLogs', true] },
  ResourceLogs: { 1: ['resource', 'Resource'], 2: ['scopeLogs', 'ScopeLogs', true] },
  ScopeLogs: { 1: ['scope', 'InstrumentationScope'], 2: ['logRecords', 'LogRecord', true] },
  LogRecord: {
    1: ['timeUnixNano', 'fixed64'], 2: ['severityNumber', 'uint'], 3: ['severityText', 'string'],
    5: ['body', 'AnyValue'], 6: ['attributes', 'KeyValue', true], 9: ['traceId', 'hex'],
    10: ['spanId', 'hex'], 11: ['observedTimeUnixNano', 'fixed64'], 12: ['eventName', 'string'],
  },
};

const WIRE = { string: 2, hex: 2, bytes: 2, fixed64: 1, double: 1, int64: 0, uint: 0, bool: 0, fixed32: 5 };

function decode(buf, schemaName) {
  const schema = SCHEMAS[schemaName];
  if (!schema) throw new Error(`unknown schema ${schemaName}`);
  const r = new Reader(buf);
  const out = {};
  while (!r.eof()) {
    const tag = Number(r.varint());
    const fieldNo = tag >>> 3, wt = tag & 7;
    const f = schema[fieldNo];
    const expected = f ? (WIRE[f[1]] ?? 2) : -1;
    if (!f || expected !== wt) { r.skip(wt); continue; }
    const [name, type, repeated] = f;
    let v;
    switch (type) {
      case 'string': v = r.bytes().toString('utf8'); break;
      case 'hex': v = r.bytes().toString('hex'); break;
      case 'bytes': v = r.bytes().toString('base64'); break;
      case 'fixed64': v = r.fixed64().toString(); break;
      case 'int64': v = BigInt.asIntN(64, r.varint()).toString(); break;
      case 'uint': v = Number(r.varint()); break;
      case 'bool': v = r.varint() !== 0n; break;
      case 'double': v = r.double(); break;
      case 'fixed32': v = r.fixed32(); break;
      default: v = decode(r.bytes(), type);
    }
    if (repeated) (out[name] || (out[name] = [])).push(v);
    else out[name] = v;
  }
  return out;
}

module.exports = { decode };
