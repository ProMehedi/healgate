export const SCHEMA_VERSION = 1 as const;
export const SUPPORTED_PLAYWRIGHT_FLOOR = '1.57.0' as const;
export const SUPPORTED_TRACE_VERSIONS = [8, 9, 10] as const;

export type SupportedTraceVersion = (typeof SUPPORTED_TRACE_VERSIONS)[number];
