import fs from 'node:fs';
import path from 'node:path';

const OUT_DIR = process.env.SPIKE_OUT_DIR || './out';
fs.mkdirSync(OUT_DIR, { recursive: true });

function walkSteps(steps, out = []) {
  for (const s of steps || []) {
    out.push({
      title: s.title,
      category: s.category,
      startTime: s.startTime?.toISOString?.() ?? s.startTime,
      startTimeMs: s.startTime instanceof Date ? s.startTime.getTime() : undefined,
      duration: s.duration,
      hasError: Boolean(s.error),
      errorMessage: s.error?.message?.slice(0, 200),
      location: s.location ?? null,
      childCount: s.steps?.length ?? 0,
    });
    if (s.steps?.length) walkSteps(s.steps, out);
  }
  return out;
}

class SpikeReporter {
  constructor() {
    this.records = [];
    this.pwVersion = null;
  }
  onBegin(config) {
    this.pwVersion = config.version;
    this.rootDir = config.rootDir;
  }
  onTestEnd(test, result) {
    const attachments = result.attachments.map((a) => {
      let dest = null;
      if (a.path && fs.existsSync(a.path)) {
        const slug = test.title.replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
        const ext = path.extname(a.path) || (a.name === 'error-context' ? '.md' : '.bin');
        dest = path.join(OUT_DIR, `${slug}-retry${result.retry}-${a.name.replace(/[^a-z0-9-]+/gi, '_')}${ext}`);
        fs.copyFileSync(a.path, dest);
      }
      return {
        name: a.name,
        contentType: a.contentType,
        hasPath: Boolean(a.path),
        path: a.path,
        savedTo: dest,
        hasBody: Boolean(a.body),
        bodyPreview: a.body ? a.body.toString('utf8').slice(0, 400) : null,
      };
    });
    this.records.push({
      pwVersion: this.pwVersion,
      title: test.title,
      file: test.location.file,
      line: test.location.line,
      retry: result.retry,
      status: result.status,
      startTimeMs: result.startTime.getTime(),
      duration: result.duration,
      errorsCount: result.errors.length,
      errors: result.errors.map((e) => ({ message: e.message?.slice(0, 250), location: e.location })),
      attachments,
      steps: walkSteps(result.steps),
    });
  }
  onEnd() {
    fs.writeFileSync(path.join(OUT_DIR, 'reporter-dump.json'), JSON.stringify(this.records, null, 2));
  }
}

export default SpikeReporter;
