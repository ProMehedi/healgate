import { useMemo, useState } from 'react';
import type { RunRecord, TriageVerdict } from '../types';

interface ActivityPoint {
  key: string;
  label: string;
  fullLabel: string;
  passed: number;
  failed: number;
  total: number;
  passRate: number;
}

function buildActivitySeries(runs: RunRecord[]): { modeLabel: string; points: ActivityPoint[] } {
  const ordered = [...runs].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  if (ordered.length === 0) {
    return { modeLabel: 'No run history yet', points: [] };
  }

  // Group by calendar day when runs span multiple days; otherwise plot individual runs
  const dayKeys = new Set(ordered.map((r) => r.startedAt.slice(0, 10)));
  if (dayKeys.size >= 3) {
    const map = new Map<string, ActivityPoint>();
    for (const run of ordered) {
      const dayKey = run.startedAt.slice(0, 10);
      const dateObj = new Date(run.startedAt);
      const shortDate = dateObj.toLocaleDateString([], { month: 'short', day: 'numeric' });
      const existing = map.get(dayKey);
      const isPass = run.status === 'passed';
      if (existing) {
        existing.passed += isPass ? 1 : 0;
        existing.failed += isPass ? 0 : 1;
        existing.total += 1;
        existing.passRate = Math.round((existing.passed / existing.total) * 100);
      } else {
        map.set(dayKey, {
          key: dayKey,
          label: shortDate,
          fullLabel: dateObj.toLocaleDateString([], {
            weekday: 'short',
            month: 'short',
            day: 'numeric',
          }),
          passed: isPass ? 1 : 0,
          failed: isPass ? 0 : 1,
          total: 1,
          passRate: isPass ? 100 : 0,
        });
      }
    }
    return {
      modeLabel: `Grouped by day (${map.size} active days)`,
      points: Array.from(map.values()).slice(-14),
    };
  }

  const recent = ordered.slice(-12);
  return {
    modeLabel: `Last ${recent.length} ${recent.length === 1 ? 'run' : 'runs'}`,
    points: recent.map((run, idx) => {
      const dateObj = new Date(run.finishedAt);
      const timeLabel = dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const passedCount = run.testCounts.passed;
      const failedCount = run.testCounts.failed;
      const totalTests = Math.max(1, passedCount + failedCount);
      const passRate =
        run.testCounts.total > 0
          ? Math.round((passedCount / totalTests) * 100)
          : run.status === 'passed'
            ? 100
            : 0;
      return {
        key: run.runId,
        label: `#${idx + 1}`,
        fullLabel: `${run.flowSlug ?? 'Suite'} · ${timeLabel}`,
        passed: passedCount || (run.status === 'passed' ? 1 : 0),
        failed: failedCount || (run.status === 'passed' ? 0 : 1),
        total: Math.max(1, passedCount + failedCount),
        passRate,
      };
    }),
  };
}

export function TestActivityChart({ runs }: { runs: RunRecord[] }) {
  const [mode, setMode] = useState<'trend' | 'volume'>('volume');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const { modeLabel, points } = useMemo(() => buildActivitySeries(runs), [runs]);

  const width = 620;
  const height = 224;
  const pad = { top: 18, right: 16, bottom: 30, left: 38 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const maxVol = Math.max(4, ...points.map((p) => p.passed + p.failed));
  const hovered = hoverIdx !== null ? (points[hoverIdx] ?? null) : null;

  // Compute SVG area path for pass rate trend
  const trendCoords = points.map((p, i) => {
    const x =
      points.length === 1 ? pad.left + plotW / 2 : pad.left + (i / (points.length - 1)) * plotW;
    const y = pad.top + plotH - (p.passRate / 100) * plotH;
    return { x, y, point: p };
  });

  const linePath = trendCoords
    .map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');
  const firstCoord = trendCoords[0];
  const lastCoord = trendCoords[trendCoords.length - 1];
  const areaPath =
    firstCoord && lastCoord && trendCoords.length > 1
      ? `${linePath} L ${lastCoord.x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} L ${firstCoord.x.toFixed(1)} ${(pad.top + plotH).toFixed(1)} Z`
      : '';

  return (
    <section className="hg-card flex flex-col p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[0.9375rem] font-semibold" style={{ color: 'var(--hg-text)' }}>
            Test activity
          </h2>
          <p className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
            {hovered
              ? `${hovered.fullLabel} — ${hovered.passed} passed, ${hovered.failed} failed (${hovered.passRate}%)`
              : modeLabel}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {mode === 'volume' ? (
            <div
              className="hidden items-center gap-3 text-[0.6875rem] sm:flex"
              style={{ color: 'var(--hg-text-2)' }}
            >
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-[3px]"
                  style={{ background: 'var(--hg-accent)' }}
                />
                Passed
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-[3px]"
                  style={{ background: 'var(--hg-fail)' }}
                />
                Failed
              </span>
            </div>
          ) : null}

          <fieldset
            className="inline-flex rounded-lg border p-0.5 text-[0.6875rem] font-medium"
            style={{
              borderColor: 'var(--hg-border)',
              background: 'var(--hg-surface-2)',
            }}
          >
            <legend className="visually-hidden">Chart display mode</legend>
            <button
              type="button"
              onClick={() => setMode('volume')}
              aria-pressed={mode === 'volume'}
              className="rounded-md px-2.5 py-1 transition"
              style={
                mode === 'volume'
                  ? {
                      background: 'var(--hg-surface)',
                      color: 'var(--hg-text)',
                      boxShadow: 'var(--hg-shadow)',
                    }
                  : { color: 'var(--hg-text-2)' }
              }
            >
              Volume
            </button>
            <button
              type="button"
              onClick={() => setMode('trend')}
              aria-pressed={mode === 'trend'}
              className="rounded-md px-2.5 py-1 transition"
              style={
                mode === 'trend'
                  ? {
                      background: 'var(--hg-surface)',
                      color: 'var(--hg-text)',
                      boxShadow: 'var(--hg-shadow)',
                    }
                  : { color: 'var(--hg-text-2)' }
              }
            >
              Pass %
            </button>
          </fieldset>
        </div>
      </div>

      {points.length === 0 ? (
        <div
          className="mt-4 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed py-12 text-center"
          style={{ borderColor: 'var(--hg-border-strong)' }}
        >
          <p className="text-[0.8125rem] font-medium" style={{ color: 'var(--hg-text-2)' }}>
            No Playwright runs recorded yet
          </p>
          <p className="mt-1 text-[0.75rem]" style={{ color: 'var(--hg-muted)' }}>
            Run your suite at $0 tokens to populate live pass/fail trends.
          </p>
        </div>
      ) : (
        <div className="relative mt-4 flex-1">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={
              mode === 'volume'
                ? 'Stacked bar chart of passed and failed test runs'
                : 'Line chart showing test pass rate percentage'
            }
            className="block h-56 w-full"
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width === 0 || points.length === 0) return;
              const svgX = ((e.clientX - rect.left) / rect.width) * width;
              const relX = svgX - pad.left;
              if (relX < 0 || relX > plotW) {
                setHoverIdx(null);
                return;
              }
              const idx = Math.min(
                points.length - 1,
                Math.max(0, Math.floor((relX / plotW) * points.length)),
              );
              setHoverIdx(idx);
            }}
            onPointerLeave={() => setHoverIdx(null)}
          >
            <defs>
              <linearGradient id="hg-area-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--hg-accent)" stopOpacity="0.28" />
                <stop offset="100%" stopColor="var(--hg-accent)" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {/* Horizontal grid lines */}
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
              const y = pad.top + plotH - frac * plotH;
              const label =
                mode === 'trend' ? `${Math.round(frac * 100)}%` : `${Math.round(frac * maxVol)}`;
              return (
                <g key={frac}>
                  <line
                    x1={pad.left}
                    x2={width - pad.right}
                    y1={y}
                    y2={y}
                    stroke="var(--hg-border)"
                    strokeDasharray={frac === 0 ? undefined : '3 4'}
                  />
                  <text
                    x={pad.left - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize="10"
                    fill="var(--hg-muted)"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  >
                    {label}
                  </text>
                </g>
              );
            })}

            {mode === 'volume' ? (
              points.map((p, i) => {
                const slotW = plotW / Math.max(points.length, 1);
                const barW = Math.min(28, Math.max(10, slotW * 0.54));
                const cx = pad.left + slotW * i + slotW / 2;
                const x = cx - barW / 2;
                const passH = (p.passed / maxVol) * plotH;
                const failH = (p.failed / maxVol) * plotH;
                const passY = pad.top + plotH - passH;
                const failY = passY - failH;
                const showLabel =
                  points.length <= 8 || i === 0 || i === points.length - 1 || i % 2 === 0;

                return (
                  <g key={p.key}>
                    <rect
                      x={cx - slotW / 2}
                      y={pad.top}
                      width={slotW}
                      height={plotH}
                      fill={hoverIdx === i ? 'var(--hg-surface-hover)' : 'transparent'}
                      opacity="0.55"
                      rx="4"
                    />
                    {p.passed > 0 ? (
                      <rect
                        x={x}
                        y={passY}
                        width={barW}
                        height={Math.max(3, passH)}
                        rx="4"
                        fill="var(--hg-accent)"
                        opacity={hoverIdx === null || hoverIdx === i ? 0.92 : 0.45}
                      />
                    ) : null}
                    {p.failed > 0 ? (
                      <rect
                        x={x}
                        y={failY - (p.passed > 0 ? 2 : 0)}
                        width={barW}
                        height={Math.max(3, failH)}
                        rx="4"
                        fill="var(--hg-fail)"
                        opacity={hoverIdx === null || hoverIdx === i ? 0.9 : 0.45}
                      />
                    ) : null}
                    {showLabel ? (
                      <text
                        x={cx}
                        y={height - 10}
                        textAnchor="middle"
                        fontSize="10"
                        fill="var(--hg-muted)"
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      >
                        {p.label}
                      </text>
                    ) : null}
                  </g>
                );
              })
            ) : (
              <g>
                {areaPath ? <path d={areaPath} fill="url(#hg-area-fill)" /> : null}
                {trendCoords.length > 1 ? (
                  <path
                    d={linePath}
                    fill="none"
                    stroke="var(--hg-accent)"
                    strokeWidth="2.25"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                ) : null}
                {trendCoords.map((c, i) => {
                  const showLabel =
                    points.length <= 8 || i === 0 || i === points.length - 1 || i % 2 === 0;
                  return (
                    <g key={c.point.key}>
                      <circle
                        cx={c.x}
                        cy={c.y}
                        r={hoverIdx === i ? 6 : 4}
                        fill="var(--hg-surface)"
                        stroke={
                          c.point.failed > 0 && c.point.passRate < 100
                            ? 'var(--hg-fail)'
                            : 'var(--hg-accent)'
                        }
                        strokeWidth="2.5"
                      />
                      <circle cx={c.x} cy={c.y} r="14" fill="transparent" />
                      {showLabel ? (
                        <text
                          x={c.x}
                          y={height - 10}
                          textAnchor="middle"
                          fontSize="10"
                          fill="var(--hg-muted)"
                          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        >
                          {c.point.label}
                        </text>
                      ) : null}
                    </g>
                  );
                })}
              </g>
            )}
          </svg>
        </div>
      )}
    </section>
  );
}

const VERDICT_META: Array<{
  verdict: TriageVerdict;
  label: string;
  color: string;
}> = [
  { verdict: 'APP_ERROR', label: 'App error (blocked)', color: 'var(--hg-fail)' },
  { verdict: 'UI_DRIFT', label: 'UI drift (safe to heal)', color: 'var(--hg-drift)' },
  { verdict: 'VALUE_MISMATCH', label: 'Value mismatch', color: 'var(--hg-warn)' },
  { verdict: 'UNKNOWN', label: 'Needs review', color: '#8b5cf6' },
  { verdict: 'FLAKE', label: 'Flake', color: 'var(--hg-pass)' },
];

export function VerdictBreakdownCard({
  runs,
  onInspectFailures,
}: {
  runs: RunRecord[];
  onInspectFailures: () => void;
}) {
  const counts = useMemo(() => {
    const map: Record<TriageVerdict, number> = {
      APP_ERROR: 0,
      UI_DRIFT: 0,
      VALUE_MISMATCH: 0,
      UNKNOWN: 0,
      FLAKE: 0,
    };
    for (const run of runs) {
      if (!run.triage?.available) continue;
      for (const item of VERDICT_META) {
        map[item.verdict] += run.triage.counts[item.verdict] ?? 0;
      }
    }
    return map;
  }, [runs]);

  const total = VERDICT_META.reduce((sum, item) => sum + counts[item.verdict], 0);
  const radius = 50;
  const circumference = 2 * Math.PI * radius;

  let offset = 0;
  const segments =
    total > 0
      ? VERDICT_META.filter((m) => counts[m.verdict] > 0).map((m) => {
          const val = counts[m.verdict];
          const dash = (val / total) * circumference;
          const seg = { ...m, value: val, dash, offset };
          offset += dash;
          return seg;
        })
      : [];

  const pct = (v: number) => (total > 0 ? Math.round((v / total) * 100) : 0);

  return (
    <section className="hg-card flex flex-col p-5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-[0.9375rem] font-semibold" style={{ color: 'var(--hg-text)' }}>
            Verdict breakdown
          </h2>
          <p className="mt-0.5 text-[0.75rem]" style={{ color: 'var(--hg-text-2)' }}>
            Pre-Heal Gate triage across {runs.length} {runs.length === 1 ? 'run' : 'runs'}
          </p>
        </div>

        <span
          className="rounded-full px-2.5 py-0.5 font-mono text-[0.6875rem] font-semibold"
          style={
            total === 0
              ? { background: 'var(--hg-pass-soft)', color: 'var(--hg-pass)' }
              : { background: 'var(--hg-surface-2)', color: 'var(--hg-text-2)' }
          }
        >
          {total === 0 ? 'All clean' : `${total} triaged`}
        </span>
      </div>

      <div className="mt-5 flex flex-1 flex-col items-center gap-5 sm:flex-row">
        <div className="relative h-32 w-32 shrink-0">
          <svg
            viewBox="0 0 128 128"
            role="img"
            aria-label={
              total === 0 ? '0 failures triaged — gate clean' : `${total} triaged failure verdicts`
            }
            className="block h-full w-full -rotate-90"
          >
            <circle
              cx="64"
              cy="64"
              r={radius}
              fill="none"
              stroke={total === 0 ? 'var(--hg-pass)' : 'var(--hg-border)'}
              strokeOpacity={total === 0 ? '0.28' : '1'}
              strokeWidth="12"
            />
            {segments.map((seg) => (
              <circle
                key={seg.verdict}
                cx="64"
                cy="64"
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth="12"
                strokeDasharray={`${Math.max(2, seg.dash - 2)} ${circumference}`}
                strokeDashoffset={-seg.offset}
              />
            ))}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span
              className="font-mono text-[1.5rem] font-bold leading-none tabular-nums"
              style={{ color: 'var(--hg-text)' }}
            >
              {total}
            </span>
            <span className="mt-1 text-[0.6875rem]" style={{ color: 'var(--hg-muted)' }}>
              {total === 1 ? 'verdict' : 'verdicts'}
            </span>
          </div>
        </div>

        <ul className="w-full flex-1 space-y-2.5">
          {VERDICT_META.slice(0, 4).map((item) => {
            const val = counts[item.verdict];
            const ratio = pct(val);
            return (
              <li key={item.verdict}>
                <button
                  type="button"
                  onClick={onInspectFailures}
                  className="group block w-full text-left"
                >
                  <div className="flex items-center justify-between gap-2 text-[0.75rem]">
                    <span
                      className="flex items-center gap-2 font-medium"
                      style={{ color: 'var(--hg-text)' }}
                    >
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 rounded-full"
                        style={{ background: item.color }}
                      />
                      <span className="group-hover:underline">{item.label}</span>
                    </span>
                    <span
                      className="font-mono text-[0.6875rem] tabular-nums"
                      style={{ color: 'var(--hg-text-2)' }}
                    >
                      {val} · {ratio}%
                    </span>
                  </div>
                  <div
                    className="mt-1 h-1.5 w-full overflow-hidden rounded-full"
                    style={{ background: 'var(--hg-surface-2)' }}
                  >
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${val > 0 ? Math.max(4, ratio) : 0}%`,
                        background: item.color,
                      }}
                    />
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
