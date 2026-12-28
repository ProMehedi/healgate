import { AlertCircle, ChevronDown, ChevronRight, ChevronUp, Loader2, X } from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';
import type { AriaRole, RecordedStep } from '../types';

const ARIA_ROLES: AriaRole[] = [
  'button',
  'link',
  'textbox',
  'checkbox',
  'radio',
  'combobox',
  'heading',
  'tab',
  'menuitem',
  'listitem',
  'option',
  'dialog',
  'alert',
  'status',
  'img',
  'navigation',
  'main',
  'form',
  'searchbox',
  'switch',
];

type StepCategory = 'Navigate' | 'Action' | 'Assert';

const CATEGORY_STYLES: Record<StepCategory, { background: string; color: string }> = {
  Navigate: { background: 'var(--hg-surface-2)', color: 'var(--hg-text-2)' },
  Action: { background: 'var(--hg-accent-soft)', color: 'var(--hg-accent-text)' },
  Assert: { background: 'var(--hg-pass-soft)', color: 'var(--hg-pass)' },
};

function categoryOf(kind: RecordedStep['kind']): StepCategory {
  if (kind === 'goto') return 'Navigate';
  if (kind.startsWith('assert')) return 'Assert';
  return 'Action';
}

export function getStepValidationError(step: RecordedStep): string | null {
  switch (step.kind) {
    case 'goto': {
      const trimmed = step.path.trim();
      if (!trimmed || !/^\/(?!\/)/.test(trimmed)) {
        return 'Path must be a relative route starting with "/" (e.g. /pricing).';
      }
      return null;
    }
    case 'clickRole':
    case 'assertVisibleRole':
      return step.name.trim() ? null : 'Accessible name is required.';
    case 'clickText':
    case 'assertVisibleText':
      return step.text.trim() ? null : 'Visible text is required.';
    case 'fillLabel':
    case 'selectOption':
      return step.label.trim() ? null : 'Field label is required.';
    case 'fillPlaceholder':
      return step.placeholder.trim() ? null : 'Placeholder text is required.';
    case 'pressKey':
      return step.key.trim() ? null : 'Key name is required (e.g. Enter).';
    case 'assertUrlContains':
      return step.substring.trim() ? null : 'URL substring is required.';
  }
}

function TokenChip({ children, mono = false }: { children: string; mono?: boolean }) {
  const empty = children.trim().length === 0;
  return (
    <span
      className={`rounded px-1.5 py-0.5 text-[0.72rem] ${mono ? 'font-mono' : 'font-medium'}`}
      style={{
        background: 'var(--hg-surface-2)',
        color: empty ? 'var(--hg-muted)' : 'var(--hg-text)',
        border: '1px solid var(--hg-border)',
      }}
    >
      {empty ? 'not set' : children}
    </span>
  );
}

function renderStepSummary(step: RecordedStep): ReactNode {
  switch (step.kind) {
    case 'goto':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Open</span>
          <TokenChip mono>{step.path}</TokenChip>
        </span>
      );
    case 'clickRole':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Click {step.role}</span>
          <TokenChip>{step.name}</TokenChip>
        </span>
      );
    case 'clickText':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Click text</span>
          <TokenChip>{step.text}</TokenChip>
        </span>
      );
    case 'fillLabel':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Fill</span>
          <TokenChip>{step.label}</TokenChip>
          <span style={{ color: 'var(--hg-muted)' }}>with</span>
          <TokenChip mono>{step.value || '""'}</TokenChip>
        </span>
      );
    case 'fillPlaceholder':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Fill placeholder</span>
          <TokenChip>{step.placeholder}</TokenChip>
          <span style={{ color: 'var(--hg-muted)' }}>with</span>
          <TokenChip mono>{step.value || '""'}</TokenChip>
        </span>
      );
    case 'selectOption':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Select</span>
          <TokenChip mono>{step.value || '""'}</TokenChip>
          <span style={{ color: 'var(--hg-muted)' }}>in</span>
          <TokenChip>{step.label}</TokenChip>
        </span>
      );
    case 'pressKey':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Press key</span>
          <TokenChip mono>{step.key}</TokenChip>
        </span>
      );
    case 'assertVisibleRole':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Expect {step.role}</span>
          <TokenChip>{step.name}</TokenChip>
          <span style={{ color: 'var(--hg-text-2)' }}>visible</span>
        </span>
      );
    case 'assertVisibleText':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Expect text</span>
          <TokenChip>{step.text}</TokenChip>
          <span style={{ color: 'var(--hg-text-2)' }}>visible</span>
        </span>
      );
    case 'assertUrlContains':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Expect URL contains</span>
          <TokenChip mono>{step.substring}</TokenChip>
        </span>
      );
  }
}

interface StepOption {
  kind: RecordedStep['kind'];
  group: StepCategory;
  label: string;
  make: () => RecordedStep;
}

const ADD_STEP_OPTIONS: StepOption[] = [
  {
    kind: 'assertVisibleRole',
    group: 'Assert',
    label: 'Expect role visible',
    make: () => ({ kind: 'assertVisibleRole', role: 'heading', name: '' }),
  },
  {
    kind: 'assertVisibleText',
    group: 'Assert',
    label: 'Expect text visible',
    make: () => ({ kind: 'assertVisibleText', text: '' }),
  },
  {
    kind: 'assertUrlContains',
    group: 'Assert',
    label: 'Expect URL contains',
    make: () => ({ kind: 'assertUrlContains', substring: '/' }),
  },
  {
    kind: 'clickRole',
    group: 'Action',
    label: 'Click role',
    make: () => ({ kind: 'clickRole', role: 'button', name: '' }),
  },
  {
    kind: 'clickText',
    group: 'Action',
    label: 'Click text',
    make: () => ({ kind: 'clickText', text: '' }),
  },
  {
    kind: 'fillLabel',
    group: 'Action',
    label: 'Fill field (label)',
    make: () => ({ kind: 'fillLabel', label: '', value: '' }),
  },
  {
    kind: 'fillPlaceholder',
    group: 'Action',
    label: 'Fill field (placeholder)',
    make: () => ({ kind: 'fillPlaceholder', placeholder: '', value: '' }),
  },
  {
    kind: 'selectOption',
    group: 'Action',
    label: 'Select option',
    make: () => ({ kind: 'selectOption', label: '', value: '' }),
  },
  {
    kind: 'pressKey',
    group: 'Action',
    label: 'Press key',
    make: () => ({ kind: 'pressKey', key: 'Enter' }),
  },
  {
    kind: 'goto',
    group: 'Navigate',
    label: 'Open route path',
    make: () => ({ kind: 'goto', path: '/' }),
  },
];

export interface VisualFlowEditorProps {
  steps: RecordedStep[];
  readOnly?: boolean;
  saving?: boolean;
  dirty?: boolean;
  liveActivity?: string | null;
  error?: string | null;
  onChange?: (nextSteps: RecordedStep[]) => void;
  onSave?: () => void;
  onReset?: () => void;
}

interface StepRow {
  step: RecordedStep;
  id: string;
  index: number;
  validationError: string | null;
}

export function VisualFlowEditor({
  steps,
  readOnly = false,
  saving = false,
  dirty = false,
  liveActivity = null,
  error = null,
  onChange,
  onSave,
  onReset,
}: VisualFlowEditorProps) {
  const instanceId = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [touchedIds, setTouchedIds] = useState<Set<string>>(() => new Set());
  const [attemptedSave, setAttemptedSave] = useState(false);

  const keyCounterRef = useRef(0);
  const keyMapRef = useRef<WeakMap<RecordedStep, string>>(new WeakMap());

  const getStepId = (step: RecordedStep): string => {
    const existing = keyMapRef.current.get(step);
    if (existing) return existing;
    keyCounterRef.current += 1;
    const created = `${instanceId}-s${keyCounterRef.current}`;
    keyMapRef.current.set(step, created);
    return created;
  };

  const rows: StepRow[] = steps.map((step, index) => ({
    step,
    id: getStepId(step),
    index,
    validationError: getStepValidationError(step),
  }));

  const firstInvalidRow = rows.find((r) => r.validationError !== null) ?? null;

  const markTouched = (rowId: string) => {
    setTouchedIds((prev) => {
      if (prev.has(rowId)) return prev;
      const next = new Set(prev);
      next.add(rowId);
      return next;
    });
  };

  const patchStep = (row: StepRow, patch: Record<string, unknown>) => {
    if (!onChange) return;
    const updated = { ...row.step, ...patch } as RecordedStep;
    // Preserve stable React key across inline edits so inputs never lose focus.
    keyMapRef.current.set(updated, row.id);
    onChange(steps.map((s, i) => (i === row.index ? updated : s)));
  };

  const moveStep = (index: number, dir: -1 | 1) => {
    if (!onChange) return;
    const target = index + dir;
    if (target < 0 || target >= steps.length) return;
    const next = [...steps];
    const a = next[index];
    const b = next[target];
    if (!a || !b) return;
    next[index] = b;
    next[target] = a;
    onChange(next);
  };

  const removeStep = (row: StepRow) => {
    if (!onChange || steps.length <= 1) return;
    onChange(steps.filter((_, i) => i !== row.index));
    if (activeId === row.id) setActiveId(null);
  };

  const addStep = (kind: RecordedStep['kind']) => {
    if (!onChange) return;
    const option = ADD_STEP_OPTIONS.find((o) => o.kind === kind);
    if (!option) return;
    const created = option.make();
    const id = getStepId(created);
    onChange([...steps, created]);
    setActiveId(id);
  };

  const handleSaveClick = () => {
    if (!onSave) return;
    if (firstInvalidRow) {
      setAttemptedSave(true);
      setActiveId(firstInvalidRow.id);
      return;
    }
    setAttemptedSave(false);
    onSave();
  };

  const handleResetClick = () => {
    setAttemptedSave(false);
    setTouchedIds(new Set());
    setActiveId(null);
    onReset?.();
  };

  const fieldId = (rowId: string, field: string) => `${rowId}-${field}`;
  const errorId = (rowId: string) => `${rowId}-err`;

  const renderStepFields = (row: StepRow, showInvalid: boolean) => {
    const { step } = row;
    const inputClass = 'hg-input !py-1.5 !text-[0.78rem]';
    const labelClass = 'block text-[0.6875rem] font-medium';
    const labelStyle = { color: 'var(--hg-text-2)' };
    const invalidProps = showInvalid
      ? {
          'aria-invalid': true as const,
          'aria-describedby': errorId(row.id),
          style: { borderColor: 'var(--hg-fail)' },
        }
      : { 'aria-invalid': false as const };

    const exactCheckbox =
      step.kind === 'clickRole' ||
      step.kind === 'clickText' ||
      step.kind === 'assertVisibleRole' ||
      step.kind === 'assertVisibleText' ? (
        <label
          className="inline-flex cursor-pointer items-center gap-1.5 pt-0.5 text-[0.72rem] font-medium"
          style={labelStyle}
        >
          <input
            type="checkbox"
            checked={step.exact ?? false}
            onChange={(e) => patchStep(row, { exact: e.target.checked })}
            className="h-3.5 w-3.5 rounded"
          />
          Exact match
        </label>
      ) : null;

    const renderPrimaryInputs = () => {
      switch (step.kind) {
        case 'goto':
          return (
            <div>
              <label htmlFor={fieldId(row.id, 'path')} className={labelClass} style={labelStyle}>
                Route path
              </label>
              <input
                id={fieldId(row.id, 'path')}
                type="text"
                value={step.path}
                onBlur={() => markTouched(row.id)}
                onChange={(e) => patchStep(row, { path: e.target.value })}
                placeholder="/pricing"
                className={`${inputClass} mt-1 font-mono`}
                {...invalidProps}
              />
            </div>
          );
        case 'clickRole':
        case 'assertVisibleRole':
          return (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor={fieldId(row.id, 'role')}
                    className={labelClass}
                    style={labelStyle}
                  >
                    ARIA role
                  </label>
                  <select
                    id={fieldId(row.id, 'role')}
                    value={step.role}
                    onChange={(e) => patchStep(row, { role: e.target.value as AriaRole })}
                    className={`${inputClass} mt-1`}
                  >
                    {ARIA_ROLES.map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor={fieldId(row.id, 'name')}
                    className={labelClass}
                    style={labelStyle}
                  >
                    Accessible name
                  </label>
                  <input
                    id={fieldId(row.id, 'name')}
                    type="text"
                    value={step.name}
                    onBlur={() => markTouched(row.id)}
                    onChange={(e) => patchStep(row, { name: e.target.value })}
                    placeholder="e.g. Sign in"
                    className={`${inputClass} mt-1`}
                    {...invalidProps}
                  />
                </div>
              </div>
              {exactCheckbox}
            </div>
          );
        case 'clickText':
        case 'assertVisibleText':
          return (
            <div className="space-y-2.5">
              <div>
                <label htmlFor={fieldId(row.id, 'text')} className={labelClass} style={labelStyle}>
                  Visible text
                </label>
                <input
                  id={fieldId(row.id, 'text')}
                  type="text"
                  value={step.text}
                  onBlur={() => markTouched(row.id)}
                  onChange={(e) => patchStep(row, { text: e.target.value })}
                  placeholder="e.g. Get Started"
                  className={`${inputClass} mt-1`}
                  {...invalidProps}
                />
              </div>
              {exactCheckbox}
            </div>
          );
        case 'fillLabel':
        case 'selectOption':
          return (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label htmlFor={fieldId(row.id, 'label')} className={labelClass} style={labelStyle}>
                  Field label
                </label>
                <input
                  id={fieldId(row.id, 'label')}
                  type="text"
                  value={step.label}
                  onBlur={() => markTouched(row.id)}
                  onChange={(e) => patchStep(row, { label: e.target.value })}
                  placeholder="e.g. Email"
                  className={`${inputClass} mt-1`}
                  {...invalidProps}
                />
              </div>
              <div>
                <label htmlFor={fieldId(row.id, 'value')} className={labelClass} style={labelStyle}>
                  Value
                </label>
                <input
                  id={fieldId(row.id, 'value')}
                  type="text"
                  value={step.value}
                  onChange={(e) => patchStep(row, { value: e.target.value })}
                  placeholder="e.g. ada@example.com"
                  className={`${inputClass} mt-1`}
                />
              </div>
            </div>
          );
        case 'fillPlaceholder':
          return (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor={fieldId(row.id, 'placeholder')}
                  className={labelClass}
                  style={labelStyle}
                >
                  Placeholder
                </label>
                <input
                  id={fieldId(row.id, 'placeholder')}
                  type="text"
                  value={step.placeholder}
                  onBlur={() => markTouched(row.id)}
                  onChange={(e) => patchStep(row, { placeholder: e.target.value })}
                  placeholder="e.g. Search docs"
                  className={`${inputClass} mt-1`}
                  {...invalidProps}
                />
              </div>
              <div>
                <label htmlFor={fieldId(row.id, 'value')} className={labelClass} style={labelStyle}>
                  Value
                </label>
                <input
                  id={fieldId(row.id, 'value')}
                  type="text"
                  value={step.value}
                  onChange={(e) => patchStep(row, { value: e.target.value })}
                  placeholder="e.g. async hooks"
                  className={`${inputClass} mt-1`}
                />
              </div>
            </div>
          );
        case 'pressKey':
          return (
            <div>
              <label htmlFor={fieldId(row.id, 'key')} className={labelClass} style={labelStyle}>
                Key
              </label>
              <input
                id={fieldId(row.id, 'key')}
                type="text"
                value={step.key}
                onBlur={() => markTouched(row.id)}
                onChange={(e) => patchStep(row, { key: e.target.value })}
                placeholder="Enter, Tab, Escape..."
                className={`${inputClass} mt-1 font-mono`}
                {...invalidProps}
              />
            </div>
          );
        case 'assertUrlContains':
          return (
            <div>
              <label
                htmlFor={fieldId(row.id, 'substring')}
                className={labelClass}
                style={labelStyle}
              >
                URL substring
              </label>
              <input
                id={fieldId(row.id, 'substring')}
                type="text"
                value={step.substring}
                onBlur={() => markTouched(row.id)}
                onChange={(e) => patchStep(row, { substring: e.target.value })}
                placeholder="/dashboard"
                className={`${inputClass} mt-1 font-mono`}
                {...invalidProps}
              />
            </div>
          );
      }
    };

    return (
      <div className="space-y-2">
        {renderPrimaryInputs()}
        {showInvalid && row.validationError ? (
          <p
            id={errorId(row.id)}
            className="flex items-center gap-1.5 text-[0.72rem]"
            style={{ color: 'var(--hg-fail)' }}
          >
            <AlertCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            <span>{row.validationError}</span>
          </p>
        ) : null}
      </div>
    );
  };

  const editable = !readOnly && (onChange !== undefined || onSave !== undefined);
  const canDelete = steps.length > 1;

  return (
    <div className="space-y-3">
      {rows.length === 0 && !liveActivity ? (
        <div
          className="rounded-xl border border-dashed p-6 text-center text-[0.75rem]"
          style={{ borderColor: 'var(--hg-border-strong)', color: 'var(--hg-text-2)' }}
        >
          No steps yet. Steps appear here as they are verified on the live app.
        </div>
      ) : (
        <ol className="space-y-0">
          {rows.map((row) => {
            const category = categoryOf(row.step.kind);
            const pill = CATEGORY_STYLES[category];
            const active = editable && activeId === row.id;
            const showInvalid =
              editable && row.validationError !== null && (attemptedSave || touchedIds.has(row.id));
            const hasConnectorBelow = row.index < rows.length - 1 || Boolean(liveActivity);

            return (
              <li key={row.id} className="flex gap-3">
                <div className="flex flex-col items-center pt-3">
                  <span
                    aria-hidden="true"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-mono text-[0.6875rem] font-semibold"
                    style={{
                      borderColor: showInvalid
                        ? 'var(--hg-fail)'
                        : active
                          ? 'var(--hg-accent)'
                          : 'var(--hg-border-strong)',
                      background: showInvalid ? 'var(--hg-fail-soft)' : 'var(--hg-surface)',
                      color: showInvalid
                        ? 'var(--hg-fail)'
                        : active
                          ? 'var(--hg-accent-text)'
                          : 'var(--hg-text-2)',
                    }}
                  >
                    {row.index + 1}
                  </span>
                  {hasConnectorBelow ? (
                    <span
                      aria-hidden="true"
                      className="mt-1 w-px flex-1"
                      style={{ background: 'var(--hg-border-strong)', minHeight: '1.1rem' }}
                    />
                  ) : null}
                </div>

                <div
                  className="mb-2.5 min-w-0 flex-1 rounded-xl border transition"
                  style={{
                    background: 'var(--hg-surface)',
                    borderColor: showInvalid
                      ? 'var(--hg-fail-border)'
                      : active
                        ? 'var(--hg-accent)'
                        : 'var(--hg-border)',
                  }}
                >
                  <div className="flex items-center gap-2 px-3 py-2.5">
                    {editable ? (
                      <button
                        type="button"
                        onClick={() => setActiveId(active ? null : row.id)}
                        aria-expanded={active}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <ChevronRight
                          aria-hidden="true"
                          className={`h-3.5 w-3.5 shrink-0 transition-transform ${active ? 'rotate-90' : ''}`}
                          style={{ color: 'var(--hg-muted)' }}
                        />
                        <span
                          className="shrink-0 rounded-full px-2 py-0.5 text-[0.625rem] font-semibold tracking-wide"
                          style={{ background: pill.background, color: pill.color }}
                        >
                          {category}
                        </span>
                        <span
                          className="min-w-0 flex-1 text-[0.78rem]"
                          style={{ color: 'var(--hg-text)' }}
                        >
                          {renderStepSummary(row.step)}
                        </span>
                        {showInvalid && !active ? (
                          <AlertCircle
                            aria-label={row.validationError ?? 'Invalid step'}
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: 'var(--hg-fail)' }}
                          />
                        ) : null}
                      </button>
                    ) : (
                      <div className="flex min-w-0 flex-1 items-center gap-2">
                        <span
                          className="shrink-0 rounded-full px-2 py-0.5 text-[0.625rem] font-semibold tracking-wide"
                          style={{ background: pill.background, color: pill.color }}
                        >
                          {category}
                        </span>
                        <span
                          className="min-w-0 flex-1 text-[0.78rem]"
                          style={{ color: 'var(--hg-text)' }}
                        >
                          {renderStepSummary(row.step)}
                        </span>
                      </div>
                    )}

                    {editable ? (
                      <span className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={row.index === 0}
                          onClick={() => moveStep(row.index, -1)}
                          aria-label={`Move step ${row.index + 1} up`}
                          className="rounded-md border p-1 transition hover:opacity-85 disabled:opacity-30"
                          style={{
                            background: 'var(--hg-surface)',
                            borderColor: 'var(--hg-border-strong)',
                            color: 'var(--hg-text-2)',
                          }}
                        >
                          <ChevronUp aria-hidden="true" className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={row.index === rows.length - 1}
                          onClick={() => moveStep(row.index, 1)}
                          aria-label={`Move step ${row.index + 1} down`}
                          className="rounded-md border p-1 transition hover:opacity-85 disabled:opacity-30"
                          style={{
                            background: 'var(--hg-surface)',
                            borderColor: 'var(--hg-border-strong)',
                            color: 'var(--hg-text-2)',
                          }}
                        >
                          <ChevronDown aria-hidden="true" className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          disabled={!canDelete}
                          title={canDelete ? 'Delete step' : 'Flow must keep at least one step'}
                          onClick={() => removeStep(row)}
                          aria-label={`Delete step ${row.index + 1}`}
                          className="rounded-md border p-1 transition hover:opacity-85 disabled:opacity-30"
                          style={{
                            background: 'var(--hg-surface)',
                            borderColor: 'var(--hg-border-strong)',
                            color: 'var(--hg-fail)',
                          }}
                        >
                          <X aria-hidden="true" className="h-3 w-3" />
                        </button>
                      </span>
                    ) : null}
                  </div>

                  {active ? (
                    <div
                      className="border-t px-3.5 py-3"
                      style={{
                        borderColor: 'var(--hg-border)',
                        background: 'var(--hg-surface-2)',
                      }}
                    >
                      {renderStepFields(row, showInvalid)}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}

          {liveActivity ? (
            <li className="flex gap-3">
              <div className="flex flex-col items-center pt-3">
                <span
                  aria-hidden="true"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border"
                  style={{
                    borderColor: 'var(--hg-accent)',
                    background: 'var(--hg-accent-soft)',
                    color: 'var(--hg-accent-text)',
                  }}
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                </span>
              </div>
              <div
                className="flex min-w-0 flex-1 items-center rounded-xl border border-dashed px-3.5 py-2.5 text-[0.78rem]"
                style={{
                  borderColor: 'var(--hg-accent)',
                  background: 'var(--hg-surface)',
                  color: 'var(--hg-text-2)',
                }}
              >
                {liveActivity}
              </div>
            </li>
          ) : null}
        </ol>
      )}

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs"
          style={{
            background: 'var(--hg-fail-soft)',
            borderColor: 'var(--hg-fail-border)',
            color: 'var(--hg-fail)',
          }}
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="break-words">{error}</span>
        </div>
      ) : null}

      {editable ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-t pt-3"
          style={{ borderColor: 'var(--hg-border)' }}
        >
          <select
            value=""
            onChange={(e) => {
              if (e.target.value) addStep(e.target.value as RecordedStep['kind']);
            }}
            aria-label="Add step"
            className="hg-input !w-auto !py-1.5 !text-[0.75rem]"
            style={{ color: 'var(--hg-text-2)' }}
          >
            <option value="" disabled>
              + Add step
            </option>
            <optgroup label="Assertions">
              {ADD_STEP_OPTIONS.filter((o) => o.group === 'Assert').map((option) => (
                <option key={option.kind} value={option.kind}>
                  {option.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Actions">
              {ADD_STEP_OPTIONS.filter((o) => o.group === 'Action').map((option) => (
                <option key={option.kind} value={option.kind}>
                  {option.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Navigation">
              {ADD_STEP_OPTIONS.filter((o) => o.group === 'Navigate').map((option) => (
                <option key={option.kind} value={option.kind}>
                  {option.label}
                </option>
              ))}
            </optgroup>
          </select>

          {dirty ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={handleResetClick}
                className="hg-btn-secondary"
              >
                Discard
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveClick}
                className="hg-btn-primary"
              >
                {saving ? 'Saving...' : 'Save ($0)'}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
