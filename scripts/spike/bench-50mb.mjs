import crypto from 'node:crypto';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';

// Build a synthetic ~50 MB uncompressed trace.zip:
// - 5000 trace events (~2 MB JSONL)
// - 200 network events (~200 KB JSONL)
// - 48 MB of resources (binary blobs + 100 KB JSON bodies)
const lines = [];
for (let i = 0; i < 5000; i++) {
  lines.push(JSON.stringify({
    type: i % 2 === 0 ? 'before' : 'after',
    callId: `call@${i}`,
    startTime: i * 10,
    endTime: i * 10 + 5,
    method: 'click',
    class: 'Frame',
    params: { selector: `role=button[name="Item ${i}"]` },
    payload: 'a'.repeat(300),
  }));
}
const traceBuf = strToU8(lines.join('\n'));
const netLines = [];
const files = { '0-trace.trace': traceBuf };
for (let i = 0; i < 48; i++) {
  const isJson = i < 8;
  const buf = isJson ? strToU8(JSON.stringify({ data: 'j'.repeat(1_000_000) })) : crypto.randomBytes(1_000_000);
  const sha1 = `blob${i}.${isJson ? 'json' : 'bin'}`;
  files[`resources/${sha1}`] = buf;
  netLines.push(JSON.stringify({
    type: 'resource-snapshot',
    snapshot: {
      request: { method: 'GET', url: `http://127.0.0.1:4311/item/${i}` },
      response: { status: 200, content: { size: buf.length, mimeType: isJson ? 'application/json' : 'application/octet-stream', _sha1: sha1 } },
      _monotonicTime: i * 100,
    },
  }));
}
files['0-trace.network'] = strToU8(netLines.join('\n'));

// Store level 0 (fast) vs level 1
const zipped = zipSync(files, { level: 0 });
console.log(`Synthetic trace.zip (level 0): ${(zipped.byteLength / 1024 / 1024).toFixed(1)} MB compressed, ${(Object.values(files).reduce((s, b) => s + b.byteLength, 0) / 1024 / 1024).toFixed(1)} MB uncompressed`);

// Measure naive unzip ALL vs selective unzip (filter callback!)
global.gc?.();
const memBeforeAll = process.memoryUsage();
const t0 = performance.now();
const allEntries = unzipSync(zipped);
let countAll = 0;
for (const l of strFromU8(allEntries['0-trace.trace']).split('\n')) {
  if (l) { JSON.parse(l); countAll++; }
}
for (const l of strFromU8(allEntries['0-trace.network']).split('\n')) {
  if (l) { JSON.parse(l); countAll++; }
}
const msAll = performance.now() - t0;
const memAfterAll = process.memoryUsage();
console.log(`Unzip ALL + parse JSONL: ${msAll.toFixed(1)} ms | events=${countAll} | rssDelta=${((memAfterAll.rss - memBeforeAll.rss) / 1024 / 1024).toFixed(1)} MB | heapUsed=${(memAfterAll.heapUsed / 1024 / 1024).toFixed(1)} MB`);

// Measure selective unzip (skip binary resources via fflate filter!)
const t1 = performance.now();
const selEntries = unzipSync(zipped, {
  filter: (file) => file.name.endsWith('.trace') || file.name.endsWith('.network') || file.name.endsWith('.json') || file.name.endsWith('.txt'),
});
let countSel = 0;
for (const l of strFromU8(selEntries['0-trace.trace']).split('\n')) {
  if (l) { JSON.parse(l); countSel++; }
}
for (const l of strFromU8(selEntries['0-trace.network']).split('\n')) {
  if (l) { JSON.parse(l); countSel++; }
}
const msSel = performance.now() - t1;
const memAfterSel = process.memoryUsage();
console.log(`Selective unzip (skip bin) + parse JSONL: ${msSel.toFixed(1)} ms | events=${countSel} | rss=${(memAfterSel.rss / 1024 / 1024).toFixed(1)} MB | heapUsed=${(memAfterSel.heapUsed / 1024 / 1024).toFixed(1)} MB`);

// Also test deflate-compressed ~50MB JSON-heavy trace
const jsonFiles = { '0-trace.trace': traceBuf, '0-trace.network': files['0-trace.network'] };
for (let i = 0; i < 48; i++) {
  jsonFiles[`resources/doc${i}.json`] = strToU8(JSON.stringify({ ok: true, i, pad: 'z'.repeat(1_000_000) }));
}
const zippedDeflate = zipSync(jsonFiles, { level: 1 });
console.log(`Synthetic JSON-heavy trace.zip (level 1): ${(zippedDeflate.byteLength / 1024 / 1024).toFixed(2)} MB compressed, ~50 MB uncompressed`);
const t2 = performance.now();
const onlyMeta = unzipSync(zippedDeflate, {
  filter: (file) => file.name.endsWith('.trace') || file.name.endsWith('.network'),
});
let countMeta = 0;
for (const l of strFromU8(onlyMeta['0-trace.trace']).split('\n')) { if (l) { JSON.parse(l); countMeta++; } }
for (const l of strFromU8(onlyMeta['0-trace.network']).split('\n')) { if (l) { JSON.parse(l); countMeta++; } }
const msMeta = performance.now() - t2;
console.log(`Selective unzip (.trace+.network only on 50MB JSON zip): ${msMeta.toFixed(1)} ms | events=${countMeta}`);
