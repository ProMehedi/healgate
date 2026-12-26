#!/usr/bin/env node
/**
 * Zero-native-deps & tiny-reporter audit script.
 *
 * Verifies every publishable package (packages/* with private !== true):
 *   1. @healgate/reporter lists strictly ["fflate"] in runtime dependencies.
 *   2. No banned native-addon, build-tool, or Phase-2/heavy deps exist anywhere
 *      in reachable runtime dependency trees (dependencies + optionalDependencies).
 *   3. No reachable runtime dependency ships binding.gyp, *.node binaries, or
 *      preinstall/install/postinstall lifecycle scripts.
 *   4. Built @healgate/reporter bundles do not import heavy/banned packages.
 */

import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const rootDir = process.cwd();
const packagesDir = path.join(rootDir, 'packages');

const BANNED_NATIVE_OR_BUILD_DEPS = new Set([
  'better-sqlite3',
  'sqlite3',
  'node-gyp',
  'node-gyp-build',
  'node-addon-api',
  'bindings',
  'prebuild-install',
  'fsevents',
  'sharp',
  '@swc/core',
  'esbuild',
]);

const BANNED_REPORTER_PATTERNS = [/^typescript$/, /^ai$/, /^@ai-sdk\//, /^octokit$/, /^@octokit\//];

const LIFECYCLE_SCRIPTS = ['preinstall', 'install', 'postinstall'];

const errors = [];

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function findNativeArtifacts(dir, maxDepth = 5) {
  const hits = [];
  const walk = (cur, depth) => {
    if (depth > maxDepth) return;
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.name === 'binding.gyp' || entry.name.endsWith('.node')) {
        hits.push(path.relative(rootDir, full));
      }
    }
  };
  walk(dir, 0);
  return hits;
}

function auditRuntimeTree(pkgDir, pkgJson) {
  const visited = new Set();
  const stack = [];
  const req = createRequire(path.join(pkgDir, 'package.json'));

  const enqueueDeps = (manifest, fromReq) => {
    const depNames = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.optionalDependencies ?? {}),
    ];
    for (const dep of depNames) {
      stack.push({ dep, fromReq });
    }
  };

  enqueueDeps(pkgJson, req);

  while (stack.length > 0) {
    const { dep, fromReq } = stack.pop();
    if (BANNED_NATIVE_OR_BUILD_DEPS.has(dep)) {
      errors.push(`[${pkgJson.name}] banned native/build runtime dependency: ${dep}`);
      continue;
    }

    let resolvedPkgJsonPath;
    try {
      resolvedPkgJsonPath = fromReq.resolve(`${dep}/package.json`);
    } catch {
      // Optional dependency not installed on this platform (or missing package.json export)
      const isOptional = Boolean(pkgJson.optionalDependencies?.[dep]);
      if (!isOptional) {
        try {
          const entry = fromReq.resolve(dep);
          let cur = path.dirname(entry);
          while (cur !== path.dirname(cur)) {
            const candidate = path.join(cur, 'package.json');
            if (fs.existsSync(candidate) && readJson(candidate).name === dep) {
              resolvedPkgJsonPath = candidate;
              break;
            }
            cur = path.dirname(cur);
          }
        } catch {
          errors.push(`[${pkgJson.name}] could not resolve runtime dependency: ${dep}`);
          continue;
        }
      }
      if (!resolvedPkgJsonPath) continue;
    }

    const realPkgJsonPath = fs.realpathSync(resolvedPkgJsonPath);
    if (visited.has(realPkgJsonPath)) continue;
    visited.add(realPkgJsonPath);

    const depPkgDir = path.dirname(realPkgJsonPath);
    const depManifest = readJson(realPkgJsonPath);

    if (BANNED_NATIVE_OR_BUILD_DEPS.has(depManifest.name)) {
      errors.push(`[${pkgJson.name}] banned native/build package resolved: ${depManifest.name}`);
    }
    if (depManifest.gypfile === true) {
      errors.push(`[${pkgJson.name}] runtime dependency sets gypfile=true: ${depManifest.name}`);
    }
    for (const hook of LIFECYCLE_SCRIPTS) {
      if (depManifest.scripts?.[hook]) {
        errors.push(
          `[${pkgJson.name}] runtime dependency has ${hook} script: ${depManifest.name} -> ${depManifest.scripts[hook]}`,
        );
      }
    }
    for (const hit of findNativeArtifacts(depPkgDir)) {
      errors.push(`[${pkgJson.name}] native artifact in runtime dependency: ${hit}`);
    }

    enqueueDeps(depManifest, createRequire(realPkgJsonPath));
  }

  return visited.size;
}

if (!fs.existsSync(packagesDir)) {
  errors.push('packages/ directory not found');
} else {
  const pkgEntries = fs
    .readdirSync(packagesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => path.join(packagesDir, d.name))
    .filter((dir) => fs.existsSync(path.join(dir, 'package.json')))
    .sort();

  const published = [];

  for (const pkgDir of pkgEntries) {
    const pkgJson = readJson(path.join(pkgDir, 'package.json'));
    if (pkgJson.private === true) continue;
    published.push(pkgJson.name);

    const deps = Object.keys(pkgJson.dependencies ?? {}).sort();
    const optDeps = Object.keys(pkgJson.optionalDependencies ?? {}).sort();

    if (pkgJson.name === '@healgate/reporter') {
      if (deps.length !== 1 || deps[0] !== 'fflate') {
        errors.push(
          `[@healgate/reporter] dependencies must be strictly ["fflate"], got ${JSON.stringify(deps)}`,
        );
      }
      if (optDeps.length > 0) {
        errors.push(
          `[@healgate/reporter] optionalDependencies must be empty, got ${JSON.stringify(optDeps)}`,
        );
      }
      for (const name of [...deps, ...optDeps]) {
        if (BANNED_REPORTER_PATTERNS.some((re) => re.test(name))) {
          errors.push(`[@healgate/reporter] banned dependency present: ${name}`);
        }
      }
      for (const distFile of ['dist/index.mjs', 'dist/index.cjs']) {
        const full = path.join(pkgDir, distFile);
        if (!fs.existsSync(full)) continue;
        const code = fs.readFileSync(full, 'utf8');
        if (/(?:require\(|from\s+)['"](?:typescript|ai|@ai-sdk\/|octokit|@octokit\/)/.test(code)) {
          errors.push(`[@healgate/reporter] ${distFile} imports a banned heavy package`);
        }
      }
    }

    const scannedCount = auditRuntimeTree(pkgDir, pkgJson);
    console.log(
      `[audit:deps] ${pkgJson.name}: deps=${JSON.stringify(deps)} scannedRuntimePackages=${scannedCount}`,
    );
  }

  if (published.length === 0) {
    errors.push('No publishable packages found under packages/');
  }
}

if (errors.length > 0) {
  console.error('\nDependency audit FAILED:');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log('[audit:deps] PASS — zero native deps, zero install scripts, reporter tiny.');
