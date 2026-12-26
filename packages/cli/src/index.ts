import { SCHEMA_VERSION } from '@healgate/core';
import { VERDICTS } from '@healgate/gatekeeper';

export function getVersionLine(): string {
  return `healgate 0.0.0 (schema v${SCHEMA_VERSION}, verdicts: ${VERDICTS.join('|')})`;
}

const isMain = process.argv[1]?.endsWith('dist/index.js') || process.argv[1]?.endsWith('healgate');
if (isMain) {
  console.log(getVersionLine());
}
