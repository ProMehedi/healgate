export const VERDICTS = ['FLAKE', 'APP_ERROR', 'VALUE_MISMATCH', 'UI_DRIFT', 'UNKNOWN'] as const;

export type Verdict = (typeof VERDICTS)[number];

export {
  type ClassifyFailureTypeOptions,
  classifyFailureType,
  type ExtractedLocator,
  FAILURE_TYPES,
  type FailureType,
  type FailureTypeClassification,
  type LocatorMethod,
} from './failure-type.js';
export {
  checkFlakeStage,
  type FlakeCheckOptions,
  type FlakeCheckResult,
  type FlakeOutcome,
  MAX_REPRO_TIMEOUT_MS,
  type ReproInvocation,
  type ReproRunner,
  type ReproRunResult,
} from './flake.js';
export {
  type ClassifyOriginInput,
  classifyOrigin,
  DEFAULT_THIRD_PARTY_BLOCKLIST,
  getRegistrableDomain,
  isLoopbackHostname,
  type OriginClassification,
  type OriginClassificationKind,
  type OriginConfig,
} from './origins.js';
export {
  classifySignals,
  type ErrorBoundaryAssessment,
  type SignalClassificationResult,
  type SignalFinding,
  type SignalFindingKind,
} from './signals.js';
