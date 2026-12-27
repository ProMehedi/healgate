export {
  clusterVerdicts,
  confirmTargetInDom,
  type DecisionStep,
  type DomConfirmationResult,
  type EvidenceDetail,
  type FailureCluster,
  type TriageOptions,
  type TriageReport,
  triageBundle,
  triageRun,
  VERDICTS,
  type Verdict,
  type VerdictReport,
} from './classifier.js';
export {
  ConfigError,
  type GatekeeperConfig,
  type LoadedConfigResult,
  loadGatekeeperConfig,
} from './config.js';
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
  type CorrelateGitDiffOptions,
  correlateGitDiff,
  DIFF_CORRELATION_OUTCOMES,
  type DiffCandidate,
  type DiffCorrelationOutcome,
  type DiffCorrelationResult,
  type DiffHunk,
  type DiffHunkLine,
  type DiffSourceKind,
  type GitRunner,
  type GitRunResult,
  type ParsedDiffFile,
  parseUnifiedDiff,
} from './git-diff.js';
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
