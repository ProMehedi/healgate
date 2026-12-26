import fs from 'node:fs';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';

const dir = process.argv[2];
if (!dir) {
  console.error('Usage: node analyze.mjs <out-dir>');
  process.exit(1);
}

const reporterDump = JSON.parse(fs.readFileSync(path.join(dir, 'reporter-dump.json'), 'utf8'));

console.log(`=== Analyzing ${dir} (pwVersion=${reporterDump[0]?.pwVersion}) ===`);
console.log(`Total test results recorded: ${reporterDump.length}`);

// Check retry & attachments summary
console.log('\n--- 1. Reporter Data & Attachments ---');
for (const r of reporterDump) {
  const attSummary = r.attachments.map((a) => `${a.name}(${a.contentType}, path=${a.hasPath}, body=${a.hasBody})`).join(', ');
  const errStep = [...r.steps].reverse().find((s) => s.hasError);
  console.log(
    `  [${r.title}] retry=${r.retry} status=${r.status} errors=${r.errorsCount} steps=${r.steps.length} errStep=${errStep ? `${errStep.title} @ ${errStep.location?.file?.split('/').pop()}:${errStep.location?.line}:${errStep.location?.column} startMs=${errStep.startTimeMs}` : 'none'} attachments=[${attSummary}]`
  );
  const ec = r.attachments.find((a) => a.name === 'error-context');
  if (ec && r.retry === 0 && ['renamed-button-with-boundary-collapse', 'renamed-button-clean'].includes(r.title)) {
    const body = ec.bodyPreview ?? (ec.savedTo && fs.existsSync(ec.savedTo) ? fs.readFileSync(ec.savedTo, 'utf8').slice(0, 600) : null);
    console.log(`    error-context preview:\n${body?.split('\n').map((l) => '      ' + l).join('\n')}`);
  }
}

function parseJsonl(text) {
  const events = [];
  let badLines = 0;
  const lines = text.split('\n');
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      badLines++;
    }
  }
  return { events, badLines };
}

console.log('\n--- 2. Trace Zip Inspection ---');
const zips = fs.readdirSync(dir).filter((f) => f.endsWith('.zip') && f.includes('retry0')).sort();
for (const z of zips) {
  const full = path.join(dir, z);
  const zipBytes = fs.readFileSync(full);
  const t0 = performance.now();
  const entries = unzipSync(zipBytes);
  const unzipMs = performance.now() - t0;
  const names = Object.keys(entries).sort();
  const nonRes = names.filter((n) => !n.startsWith('resources/'));
  const resCount = names.length - nonRes.length;
  console.log(`\n[${z}] zipBytes=${zipBytes.length} unzipMs=${unzipMs.toFixed(1)} nonRes=[${nonRes.join(', ')}] resources=${resCount}`);

  const traceFiles = names.filter((n) => n.endsWith('.trace'));
  const netFiles = names.filter((n) => n.endsWith('.network'));

  // Parse first trace (and summarize additional trace files)
  let ctxOpts = null;
  for (const tf of traceFiles) {
    const { events, badLines } = parseJsonl(strFromU8(entries[tf]));
    const typeCounts = {};
    for (const e of events) typeCounts[e.type] = (typeCounts[e.type] || 0) + 1;
    const ctx = events.find((e) => e.type === 'context-options');
    if (ctx && !ctxOpts) ctxOpts = ctx;
    console.log(`  ${tf}: events=${events.length} badLines=${badLines} version=${ctx?.version} origin=${ctx?.origin} pw=${ctx?.playwrightVersion} wallTime=${ctx?.wallTime} monotonicTime=${ctx?.monotonicTime} types=${JSON.stringify(typeCounts)}`);

    // Check console / pageerror / error events
    const consoles = events.filter((e) => e.type === 'console');
    if (consoles.length) {
      for (const c of consoles) {
        console.log(`    console: type=${c.messageType} pageId=${c.pageId} time=${c.time?.toFixed?.(1)} loc=${JSON.stringify(c.location)} text=${JSON.stringify(c.text?.slice(0, 120))}`);
      }
    }
    const pageErrors = events.filter((e) => e.type === 'event' && (e.method === 'pageError' || e.method === 'pageerror' || /error/i.test(e.method || '')));
    for (const pe of pageErrors) {
      console.log(`    event.${pe.method}: pageId=${pe.pageId} time=${pe.time?.toFixed?.(1)} params=${JSON.stringify(pe.params).slice(0, 260)}`);
    }
    const topErrors = events.filter((e) => e.type === 'error');
    for (const te of topErrors) {
      console.log(`    error-event: msg=${JSON.stringify(te.message?.slice(0, 200))}`);
    }

    // Check frame-snapshot count and structure
    const snaps = events.filter((e) => e.type === 'frame-snapshot');
    if (snaps.length) {
      const firstSnap = snaps[0].snapshot;
      const lastSnap = snaps[snaps.length - 1].snapshot;
      const textOf = (node) => {
        if (typeof node === 'string') return node;
        if (!Array.isArray(node)) return '';
        if (Array.isArray(node[0])) return '[REF]';
        const [, attrs, ...children] = node;
        const hasAttrs = attrs && typeof attrs === 'object' && !Array.isArray(attrs);
        const kids = (hasAttrs ? children : [attrs, ...children]).map(textOf).join(' ');
        return kids;
      };
      console.log(
        `    frame-snapshots=${snaps.length} first(callId=${firstSnap.callId}, url=${firstSnap.frameUrl}, t=${firstSnap.timestamp?.toFixed?.(1)}, wt=${firstSnap.wallTime}) last(callId=${lastSnap.callId}, url=${lastSnap.frameUrl}, t=${lastSnap.timestamp?.toFixed?.(1)}, wt=${lastSnap.wallTime}, hasText=${JSON.stringify(textOf(lastSnap.html).replace(/\s+/g, ' ').trim().slice(0, 180))})`
      );
      if (z.includes('boundary')) {
        console.log(`    firstSnap html sample: ${JSON.stringify(textOf(firstSnap.html).replace(/\s+/g, ' ').trim().slice(0, 180))}`);
        console.log(`    lastSnap raw html keys/len: isArray=${Array.isArray(lastSnap.html)} len=${lastSnap.html?.length} snippet=${JSON.stringify(lastSnap.html).slice(0, 300)}`);
      }
    }

    // Time-base check against reporterDump
    if (z.includes('graphql-200') || z.includes('renamed-button-clean')) {
      const titleSlug = z.replace(/-retry0-.*\.zip$/, '');
      const rec = reporterDump.find((r) => r.retry === 0 && r.title.replace(/[^a-z0-9-]+/gi, '-').toLowerCase() === titleSlug);
      const errStep = rec && [...rec.steps].reverse().find((s) => s.hasError);
      const afterWithErr = events.filter((e) => e.type === 'after' && e.error);
      const beforeCalls = events.filter((e) => e.type === 'before');
      if (ctx && errStep && afterWithErr.length) {
        const lastErr = afterWithErr[afterWithErr.length - 1];
        const matchingBefore = beforeCalls.find((b) => b.callId === lastErr.callId);
        if (matchingBefore) {
          const mappedStartWall = ctx.wallTime + (matchingBefore.startTime - ctx.monotonicTime);
          const diffMs = mappedStartWall - errStep.startTimeMs;
          console.log(`    TIMEBASE CHECK: ctx.wallTime=${ctx.wallTime} ctx.mono=${ctx.monotonicTime.toFixed(2)} call.startMono=${matchingBefore.startTime.toFixed(2)} mappedWall=${mappedStartWall.toFixed(1)} step.startWall=${errStep.startTimeMs} deltaMs=${diffMs.toFixed(1)} callTitle=${JSON.stringify(matchingBefore.title || matchingBefore.method)}`);
        }
      }
    }

    // Check timeout trace incomplete actions
    if (z.includes('timeout')) {
      const befores = new Set(events.filter((e) => e.type === 'before').map((e) => e.callId));
      const afters = new Set(events.filter((e) => e.type === 'after').map((e) => e.callId));
      const dangling = [...befores].filter((id) => !afters.has(id));
      console.log(`    TIMEOUT TRACE: befores=${befores.size} afters=${afters.size} danglingCallIds=${dangling.length} lastEventType=${events[events.length - 1]?.type}`);
    }
  }

  for (const nf of netFiles) {
    const { events, badLines } = parseJsonl(strFromU8(entries[nf]));
    console.log(`  ${nf}: entries=${events.length} badLines=${badLines}`);
    for (const ev of events) {
      const s = ev.snapshot;
      if (!s) continue;
      const sha1 = s.response?.content?._sha1;
      const inlineText = s.response?.content?.text;
      const resEntry = sha1 ? entries[`resources/${sha1}`] : null;
      const resLen = resEntry ? resEntry.length : null;
      let tailCheck = '';
      if (resEntry && s.request.url.includes('/large')) {
        const txt = strFromU8(resEntry);
        tailCheck = ` endsWithBrace=${txt.endsWith('}')} hasEndMarker=${txt.includes('END_MARKER')}`;
      }
      if (s.request.url.includes('/action') && resEntry) {
        tailCheck = ` bodyPreview=${JSON.stringify(strFromU8(resEntry).slice(0, 120))}`;
      }
      if (s.request.url.includes('/graphql') && resEntry) {
        tailCheck = ` bodyPreview=${JSON.stringify(strFromU8(resEntry).slice(0, 120))}`;
      }
      const extraFlags = {};
      for (const k of Object.keys(s)) {
        if (k.startsWith('_')) extraFlags[k] = s[k];
      }
      const failure = s.response?._failureText;
      if (failure) extraFlags._failureText = failure;
      const resInfo = `status=${s.response?.status} mime=${s.response?.content?.mimeType} contentSize=${s.response?.content?.size} sha1=${sha1 ? sha1.slice(0, 16) : 'none'} resBytes=${resLen} inlineTextLen=${inlineText?.length ?? 0}`;
      console.log(`    ${s.request.method} ${s.request.url} | ${resInfo} | flags=${JSON.stringify(extraFlags)}${tailCheck}`);
    }
  }
}
