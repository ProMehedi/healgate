import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: {
    resolve: ['@healgate/core'],
  },
  clean: true,
  target: 'node20',
  sourcemap: true,
  noExternal: ['@healgate/core'],
  external: ['fflate', '@playwright/test'],
  outExtension({ format }) {
    return { js: format === 'cjs' ? '.cjs' : '.mjs' };
  },
});
