import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// .env.example is the one list of the variables the project reads. A variable the code reads and
// that file does not name would be configured by nobody.
const root = new URL('..', import.meta.url).pathname;
const files = dir => readdirSync(join(root, dir)).flatMap(name => {
  const path = join(dir, name);
  if (name === '_generated' || name === 'node_modules') return [];
  return statSync(join(root, path)).isDirectory() ? files(path) : /\.(jsx?|ts|mjs)$/.test(name) ? [path] : [];
});
const read = (dirs, pattern) => new Set(dirs.flatMap(files).flatMap(path => [...readFileSync(join(root, path), 'utf8').matchAll(pattern)].map(match => match[1])));
// Set by the platform, not by whoever configures the project.
const PLATFORM = ['CONVEX_SITE_URL', 'GITHUB_ACTIONS', 'PROD', 'DEV', 'MODE'];

it('names every variable the backend, the scripts and the site read', () => {
  const example = readFileSync(join(root, '.env.example'), 'utf8');
  const named = new Set(example.match(/\b[A-Z][A-Z0-9_]{3,}\b/g));
  const used = [...read(['convex', 'scripts'], /process\.env\.([A-Z][A-Z0-9_]+)/g), ...read(['src'], /import\.meta\.env\.([A-Z][A-Z0-9_]+)/g)]
    .filter(name => !PLATFORM.includes(name));
  expect(used.filter(name => !named.has(name))).toEqual([]);
});
