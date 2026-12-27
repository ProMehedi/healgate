import { defineConfig } from 'tsup';

export default defineConfig({
  entry: { index: 'src/main.ts' },
  format: ['cjs'],
  clean: true,
  target: 'node20',
  platform: 'node',
  minify: true,
  sourcemap: false,
  noExternal: [/.*/],
});
