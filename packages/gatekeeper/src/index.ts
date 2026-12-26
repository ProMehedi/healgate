export const VERDICTS = ['FLAKE', 'APP_ERROR', 'VALUE_MISMATCH', 'UI_DRIFT', 'UNKNOWN'] as const;

export type Verdict = (typeof VERDICTS)[number];
