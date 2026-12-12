import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('..', import.meta.url));
// pnpm reenvía el separador `--` como argumento.
const args = process.argv.slice(2).filter(arg => arg !== '--');
const noCommit = args.includes('--no-commit');
const message = args.join(' ').trim();

if (!noCommit && !message) {
  console.error('Uso: pnpm run deploy -- "mensaje del commit" o pnpm run deploy-no-commit');
  process.exit(1);
}

const branch = spawnSync('git', ['branch', '--show-current'], { cwd, encoding: 'utf8' });
const branchName = branch.stdout?.trim();
const localDev = branchName === 'develop' && noCommit && process.env.GITHUB_ACTIONS !== 'true';
if (branch.status !== 0 || (branchName !== 'main' && !localDev)) {
  console.error('Ejecutá el deploy desde main. En develop solo se admite pnpm run deploy-no-commit en local.');
  process.exit(1);
}

const envFile = join(cwd, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const { CONVEX_DEPLOY_KEY: deployKey, VITE_CONVEX_SITE_URL: siteUrl } = process.env;
if (!deployKey) {
  console.error('Falta CONVEX_DEPLOY_KEY en el entorno o en .env.');
  process.exit(1);
}
const deployment = /^prod:([^|:]+)\|.+$/.exec(deployKey)?.[1];
if (localDev) {
  const dev = 'adorable-viper-776';
  if (process.env.CONVEX_DEPLOYMENT !== `prod:${dev}` || deployment !== dev) {
    console.error(`Desde develop, CONVEX_DEPLOYMENT y CONVEX_DEPLOY_KEY deben apuntar a prod:${dev}.`);
    process.exit(1);
  }
  if (siteUrl?.replace(/\/$/, '') !== `https://${dev}.convex.site`) {
    console.error(`Desde develop, configurá VITE_CONVEX_SITE_URL=https://${dev}.convex.site.`);
    process.exit(1);
  }
}
if (deployment && siteUrl && !URL.parse(siteUrl)?.hostname.startsWith(`${deployment}.`)) {
  console.error('VITE_CONVEX_SITE_URL no corresponde al deployment de CONVEX_DEPLOY_KEY.');
  process.exit(1);
}

function run(command, args) {
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

if (!noCommit) {
  run('git', ['add', '.']);
  const changes = spawnSync('git', ['diff', '--cached', '--quiet'], { cwd });
  if (changes.status === 0) {
    console.log('Sin cambios nuevos: se vuelve a desplegar el commit actual.');
  } else if (changes.status === 1) {
    run('git', ['commit', '-am', message]);
  } else {
    process.exit(changes.status ?? 1);
  }
  run('git', ['push', 'origin', 'main']);
}

run(process.execPath, ['--run=deploy:convex']);
