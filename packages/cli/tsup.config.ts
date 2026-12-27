import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  clean: true,
  target: 'node20',
  sourcemap: true,
  noExternal: ['@healgate/core', '@healgate/gatekeeper'],
  external: ['fflate', 'typescript'],
  banner: {
    js: '#!/usr/bin/env node',
  },
});
