import { formatAnnotation, runAction } from './index.js';

runAction().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  process.stdout.write(formatAnnotation('error', `healgate action failed: ${msg}`));
  process.exitCode = 1;
});
