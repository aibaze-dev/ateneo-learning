import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';

const cwd = mkdtempSync(join(tmpdir(), 'ateneo-deploy-'));
const dev = 'prod:adorable-viper-776';

beforeAll(() => {
  mkdirSync(join(cwd, 'scripts'));
  copyFileSync(new URL('../scripts/deploy.mjs', import.meta.url), join(cwd, 'scripts/deploy.mjs'));
  writeFileSync(join(cwd, 'git'), `#!/bin/sh
    [ "$*" = "branch --show-current" ] || exit 2
    echo "$BRANCH"
  `, { mode: 0o755 });
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ scripts: { 'deploy:convex': 'echo simulated-deploy' } }));
  writeFileSync(join(cwd, '.env'), [
    `CONVEX_DEPLOYMENT=${dev}`,
    `CONVEX_DEPLOY_KEY=${dev}|fake`,
    'VITE_CONVEX_SITE_URL=https://adorable-viper-776.convex.site',
  ].join('\n'));
});

afterAll(() => rmSync(cwd, { recursive: true, force: true }));

function run(env = {}, arg = '--no-commit') {
  return spawnSync(process.execPath, ['scripts/deploy.mjs', arg], {
    cwd, encoding: 'utf8', env: { PATH: `${cwd}:${process.env.PATH}`, BRANCH: 'develop', ...env },
  });
}

it('uses the local dev deployment from .env without writing to Git', () => {
  const result = run();
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('simulated-deploy');
});

it.each([
  { CONVEX_DEPLOYMENT: 'prod:other' },
  { CONVEX_DEPLOY_KEY: 'prod:other|fake' },
  { CONVEX_DEPLOY_KEY: `${dev}|` },
  { VITE_CONVEX_SITE_URL: 'https://other.convex.site' },
  { GITHUB_ACTIONS: 'true' },
  { BRANCH: 'feature' },
])('blocks an unsafe local deployment with %o', env => {
  const result = run(env);
  expect(result.status).toBe(1);
  expect(result.stdout).not.toContain('simulated-deploy');
});

it('keeps the commit and push command restricted to main', () => {
  expect(run({}, 'message').stderr).toContain('desde main');
});

it('allows the production workflow on main without CONVEX_DEPLOYMENT', () => {
  const result = run({
    BRANCH: 'main', GITHUB_ACTIONS: 'true', CONVEX_DEPLOYMENT: '',
    CONVEX_DEPLOY_KEY: 'prod:other|fake', VITE_CONVEX_SITE_URL: 'https://other.convex.site',
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stdout).toContain('simulated-deploy');
});
