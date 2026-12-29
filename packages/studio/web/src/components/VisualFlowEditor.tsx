import { AlertCircle, ChevronDown, ChevronRight, ChevronUp, Loader2, Plus, X } from 'lucide-react';
import { type ReactNode, useId, useRef, useState } from 'react';
import { cn } from '../lib/utils';
import type { AriaRole, RecordedStep } from '../types';
import { Badge, type BadgeVariant } from './ui/badge';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './ui/dropdown-menu';
import { Input } from './ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';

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

const CATEGORY_BADGE: Record<StepCategory, BadgeVariant> = {
  Navigate: 'muted',
  Action: 'accent',
  Assert: 'success',
} as const;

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
      className={cn(
        'rounded-sm border px-1.5 py-0.5 text-[0.72rem]',
        mono ? 'font-mono' : 'font-medium',
        empty
          ? 'border-border bg-muted text-muted-foreground'
          : 'border-border bg-muted text-foreground',
      )}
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
          {step.nth !== undefined ? <TokenChip mono>{`#${step.nth + 1}`}</TokenChip> : null}
        </span>
      );
    case 'clickText':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Click text</span>
          <TokenChip>{step.text}</TokenChip>
          {step.nth !== undefined ? <TokenChip mono>{`#${step.nth + 1}`}</TokenChip> : null}
        </span>
      );
    case 'fillLabel':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Fill</span>
          <TokenChip>{step.label}</TokenChip>
          <span className="text-muted-foreground">with</span>
          <TokenChip mono>{step.value || '""'}</TokenChip>
        </span>
      );
    case 'fillPlaceholder':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Fill placeholder</span>
          <TokenChip>{step.placeholder}</TokenChip>
          <span className="text-muted-foreground">with</span>
          <TokenChip mono>{step.value || '""'}</TokenChip>
        </span>
      );
    case 'selectOption':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Select</span>
          <TokenChip mono>{step.value || '""'}</TokenChip>
          <span className="text-muted-foreground">in</span>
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
          {step.nth !== undefined ? <TokenChip mono>{`#${step.nth + 1}`}</TokenChip> : null}
          <span className="text-foreground-2">visible</span>
        </span>
      );
    case 'assertVisibleText':
      return (
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
          <span>Expect text</span>
          <TokenChip>{step.text}</TokenChip>
          {step.nth !== undefined ? <TokenChip mono>{`#${step.nth + 1}`}</TokenChip> : null}
          <span className="text-foreground-2">visible</span>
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

const ADD_STEP_GROUP_ORDER: StepCategory[] = ['Assert', 'Action', 'Navigate'];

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
    const inputClass = 'mt-1 h-8 rounded-md px-2.5 text-[0.78rem]';
    const labelClass = 'block text-[0.6875rem] font-medium text-foreground-2';
    const invalidProps = showInvalid
      ? { 'aria-invalid': true as const, 'aria-describedby': errorId(row.id) }
      : { 'aria-invalid': false as const };

    const exactCheckbox =
      step.kind === 'clickRole' ||
      step.kind === 'clickText' ||
      step.kind === 'assertVisibleRole' ||
      step.kind === 'assertVisibleText' ? (
        <label
          htmlFor={fieldId(row.id, 'exact')}
          className="inline-flex cursor-pointer items-center gap-1.5 pt-0.5 text-[0.72rem] font-medium text-foreground-2"
        >
          <Checkbox
            id={fieldId(row.id, 'exact')}
            checked={step.exact ?? false}
            onCheckedChange={(checked) => patchStep(row, { exact: checked === true })}
          />
          Exact match
        </label>
      ) : null;

    const renderPrimaryInputs = () => {
      switch (step.kind) {
        case 'goto':
          return (
            <div>
              <label htmlFor={fieldId(row.id, 'path')} className={labelClass}>
                Route path
              </label>
              <Input
                id={fieldId(row.id, 'path')}
                type="text"
                value={step.path}
                onBlur={() => markTouched(row.id)}
                onChange={(e) => patchStep(row, { path: e.target.value })}
                placeholder="/pricing"
                className={cn(inputClass, 'font-mono')}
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
                  <label htmlFor={fieldId(row.id, 'role')} className={labelClass}>
                    ARIA role
                  </label>
                  <Select
                    value={step.role}
                    onValueChange={(value) => patchStep(row, { role: value as AriaRole })}
                  >
                    <SelectTrigger
                      id={fieldId(row.id, 'role')}
                      size="sm"
                      className="mt-1"
                      aria-label="ARIA role"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {ARIA_ROLES.map((role) => (
                          <SelectItem key={role} value={role} className="text-[0.78rem]">
                            {role}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label htmlFor={fieldId(row.id, 'name')} className={labelClass}>
                    Accessible name
                  </label>
                  <Input
                    id={fieldId(row.id, 'name')}
                    type="text"
                    value={step.name}
                    onBlur={() => markTouched(row.id)}
                    onChange={(e) => patchStep(row, { name: e.target.value })}
                    placeholder="e.g. Sign in"
                    className={inputClass}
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
                <label htmlFor={fieldId(row.id, 'text')} className={labelClass}>
                  Visible text
                </label>
                <Input
                  id={fieldId(row.id, 'text')}
                  type="text"
                  value={step.text}
                  onBlur={() => markTouched(row.id)}
                  onChange={(e) => patchStep(row, { text: e.target.value })}
                  placeholder="e.g. Get Started"
                  className={inputClass}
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
                <label htmlFor={fieldId(row.id, 'label')} className={labelClass}>
                  Field label
                </label>
                <Input
                  id={fieldId(row.id, 'label')}
                  type="text"
                  value={step.label}
                  onBlur={() => markTouched(row.id)}
                  onChange={(e) => patchStep(row, { label: e.target.value })}
                  placeholder="e.g. Email"
                  className={inputClass}
                  {...invalidProps}
                />
              </div>
              <div>
                <label htmlFor={fieldId(row.id, 'value')} className={labelClass}>
                  Value
                </label>
                <Input
                  id={fieldId(row.id, 'value')}
                  type="text"
                  value={step.value}
                  onChange={(e) => patchStep(row, { value: e.target.value })}
                  placeholder="e.g. ada@example.com"
                  className={inputClass}
                />
              </div>
            </div>
          );
        case 'fillPlaceholder':
          return (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label htmlFor={fieldId(row.id, 'placeholder')} className={labelClass}>
                  Placeholder
                </label>
                <Input
                  id={fieldId(row.id, 'placeholder')}
                  type="text"
                  value={step.placeholder}
                  onBlur={() => markTouched(row.id)}
                  onChange={(e) => patchStep(row, { placeholder: e.target.value })}
                  placeholder="e.g. Search docs"
                  className={inputClass}
                  {...invalidProps}
                />
              </div>
              <div>
                <label htmlFor={fieldId(row.id, 'value')} className={labelClass}>
                  Value
                </label>
                <Input
                  id={fieldId(row.id, 'value')}
                  type="text"
                  value={step.value}
                  onChange={(e) => patchStep(row, { value: e.target.value })}
                  placeholder="e.g. async hooks"
                  className={inputClass}
                />
              </div>
            </div>
          );
        case 'pressKey':
          return (
            <div>
              <label htmlFor={fieldId(row.id, 'key')} className={labelClass}>
                Key
              </label>
              <Input
                id={fieldId(row.id, 'key')}
                type="text"
                value={step.key}
                onBlur={() => markTouched(row.id)}
                onChange={(e) => patchStep(row, { key: e.target.value })}
                placeholder="Enter, Tab, Escape..."
                className={cn(inputClass, 'font-mono')}
                {...invalidProps}
              />
            </div>
          );
        case 'assertUrlContains':
          return (
            <div>
              <label htmlFor={fieldId(row.id, 'substring')} className={labelClass}>
                URL substring
              </label>
              <Input
                id={fieldId(row.id, 'substring')}
                type="text"
                value={step.substring}
                onBlur={() => markTouched(row.id)}
                onChange={(e) => patchStep(row, { substring: e.target.value })}
                placeholder="/dashboard"
                className={cn(inputClass, 'font-mono')}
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
            className="flex items-center gap-1.5 text-[0.72rem] text-destructive"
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
        <div className="rounded-xl border border-dashed p-6 text-center text-[0.75rem] text-foreground-2">
          No steps yet. Steps appear here as they are verified on the live app.
        </div>
      ) : (
        <ol className="space-y-0">
          {rows.map((row) => {
            const category = categoryOf(row.step.kind);
            const active = editable && activeId === row.id;
            const showInvalid =
              editable && row.validationError !== null && (attemptedSave || touchedIds.has(row.id));
            const hasConnectorBelow = row.index < rows.length - 1 || Boolean(liveActivity);

            return (
              <li key={row.id} className="flex gap-3">
                <div className="flex flex-col items-center pt-2.5">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-mono text-[0.6875rem] font-semibold',
                      showInvalid
                        ? 'border-destructive bg-destructive-soft text-destructive'
                        : active
                          ? 'border-ring bg-card text-accent-foreground'
                          : 'border-border-strong bg-card text-muted-foreground',
                    )}
                  >
                    {row.index + 1}
                  </span>
                  {hasConnectorBelow ? (
                    <span aria-hidden="true" className="-mb-2.5 w-px flex-1 bg-border-strong" />
                  ) : null}
                </div>

                {/* overflow-hidden keeps the expanded panel inside the rounded card corners */}
                <div
                  className={cn(
                    'mb-2.5 min-w-0 flex-1 overflow-hidden rounded-xl border bg-card transition-colors',
                    showInvalid
                      ? 'border-destructive'
                      : active
                        ? 'border-ring'
                        : editable
                          ? 'border-border hover:border-border-strong'
                          : 'border-border',
                  )}
                >
                  <div className="flex items-center gap-2 px-3 py-2">
                    {editable ? (
                      <button
                        type="button"
                        onClick={() => setActiveId(active ? null : row.id)}
                        aria-expanded={active}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-1 text-left"
                      >
                        <ChevronRight
                          aria-hidden="true"
                          className={cn(
                            'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform',
                            active && 'rotate-90',
                          )}
                        />
                        <Badge
                          variant={CATEGORY_BADGE[category]}
                          className="shrink-0 px-2 py-0.5 text-[0.625rem] tracking-wide"
                        >
                          {category}
                        </Badge>
                        <span className="min-w-0 flex-1 text-[0.78rem] text-foreground">
                          {renderStepSummary(row.step)}
                        </span>
                        {showInvalid && !active ? (
                          <AlertCircle
                            aria-label={row.validationError ?? 'Invalid step'}
                            className="h-3.5 w-3.5 shrink-0 text-destructive"
                          />
                        ) : null}
                      </button>
                    ) : (
                      <div className="flex min-w-0 flex-1 items-center gap-2 py-1">
                        <Badge
                          variant={CATEGORY_BADGE[category]}
                          className="shrink-0 px-2 py-0.5 text-[0.625rem] tracking-wide"
                        >
                          {category}
                        </Badge>
                        <span className="min-w-0 flex-1 text-[0.78rem] text-foreground">
                          {renderStepSummary(row.step)}
                        </span>
                      </div>
                    )}

                    {editable ? (
                      <span className="flex shrink-0 items-center gap-0.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={row.index === 0}
                          onClick={() => moveStep(row.index, -1)}
                          aria-label={`Move step ${row.index + 1} up`}
                        >
                          <ChevronUp aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          disabled={row.index === rows.length - 1}
                          onClick={() => moveStep(row.index, 1)}
                          aria-label={`Move step ${row.index + 1} down`}
                        >
                          <ChevronDown aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="destructiveGhost"
                          size="icon-sm"
                          disabled={!canDelete}
                          title={canDelete ? 'Delete step' : 'Flow must keep at least one step'}
                          onClick={() => removeStep(row)}
                          aria-label={`Delete step ${row.index + 1}`}
                        >
                          <X aria-hidden="true" />
                        </Button>
                      </span>
                    ) : null}
                  </div>

                  {active ? (
                    <div className="border-t border-border bg-secondary px-3.5 py-3">
                      {renderStepFields(row, showInvalid)}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}

          {liveActivity ? (
            <li className="flex gap-3">
              <div className="flex flex-col items-center pt-2.5">
                <span
                  aria-hidden="true"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-ring bg-accent text-accent-foreground"
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                </span>
              </div>
              <div className="flex min-w-0 flex-1 items-center rounded-xl border border-dashed border-ring bg-card px-3.5 py-2.5 text-[0.78rem] text-foreground-2">
                {liveActivity}
              </div>
            </li>
          ) : null}
        </ol>
      )}

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive-soft px-3.5 py-2.5 text-xs text-destructive"
        >
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="break-words">{error}</span>
        </div>
      ) : null}

      {editable ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label="Add step"
                className="text-foreground-2"
              >
                <Plus aria-hidden="true" />
                Add step
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-52">
              {ADD_STEP_GROUP_ORDER.map((group, groupIdx) => (
                <DropdownMenuGroup key={group}>
                  {groupIdx > 0 ? <DropdownMenuSeparator /> : null}
                  <DropdownMenuLabel>
                    {group === 'Assert'
                      ? 'Assertions'
                      : group === 'Action'
                        ? 'Actions'
                        : 'Navigation'}
                  </DropdownMenuLabel>
                  {ADD_STEP_OPTIONS.filter((o) => o.group === group).map((option) => (
                    <DropdownMenuItem key={option.kind} onSelect={() => addStep(option.kind)}>
                      {option.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          {dirty ? (
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={saving}
                onClick={handleResetClick}
              >
                Discard
              </Button>
              <Button type="button" size="sm" disabled={saving} onClick={handleSaveClick}>
                {saving ? 'Saving...' : 'Save ($0)'}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
