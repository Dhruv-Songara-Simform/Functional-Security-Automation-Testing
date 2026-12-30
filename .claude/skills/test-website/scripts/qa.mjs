// The one command of this repository: npm run qa -- <command>
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT, RUNS, account, fail, openRun, readJson, writeJson, zapSettings } from './lib.mjs';

const HELP = `npm run qa -- <command>

  doctor                                   Check this computer
  create --url <url> [--no-account]        Create a run. Prints <site>/<run>
         [--environment development|staging|production] [--allow-form-submission]
         [--export-scripts]                Also remember to copy the POM scripts into scripts/
  import-cases --run <ref> --file <file>   Copy the user's test cases into the run
  browser start [--headed] | stop          Browser shared with Playwright MCP
  login --run <ref> --url <login page>     Sign in with the account in .env
  save-login --run <ref>                   Keep a sign-in that a person completed by hand
  check --run <ref>                        Validate test cases and generated scripts
  test --run <ref> [--grep <text>]         Run the generated Playwright tests
  scope --run <ref> --mode passive|active|none [--authorized-by <text>]
        [--exclude-path admin]... [--allow-host <host>]... [--active-on-production]
  security --run <ref>                     Run the generated security checks
  zap --run <ref>                          Run OWASP ZAP inside the approved scope
  report --run <ref>                       Write report.html (also to test-results/), test-cases.md and .xlsx
  export-scripts --run <ref>               Copy the run's POM scripts into scripts/<site>/<run>
  status --run <ref>                       List what exists`;

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: 'string' }, run: { type: 'string' }, file: { type: 'string' }, grep: { type: 'string' }, mode: { type: 'string' }, environment: { type: 'string' },
    'authorized-by': { type: 'string' }, 'exclude-path': { type: 'string', multiple: true }, 'allow-host': { type: 'string', multiple: true },
    'no-account': { type: 'boolean' }, 'allow-form-submission': { type: 'boolean' }, 'active-on-production': { type: 'boolean' }, 'export-scripts': { type: 'boolean' }, headed: { type: 'boolean' }, help: { type: 'boolean' },
  },
});
const skill = (name, file) => import(`../../${name}/scripts/${file}.mjs`);

function inventoryProblems({ pages, apis, login, gaps }) {
  const out = [];
  if (!Array.isArray(pages) || !pages.length) return ['"pages" is empty'];
  for (const p of pages) if (!p.name || !URL.canParse(p.url ?? '')) out.push(`a page needs a name and a full address: ${JSON.stringify(p).slice(0, 80)}`);
  for (const a of apis ?? []) if (!a.method || !URL.canParse(a.url ?? '')) out.push(`an api needs a method and a full address: ${JSON.stringify(a).slice(0, 80)}`);
  if (typeof login?.detected !== 'boolean' || !['signed-in', 'failed', 'blocked', 'not-needed'].includes(login.status)) out.push('"login" needs detected (true or false) and status (signed-in, failed, blocked or not-needed)');
  if (!Array.isArray(gaps)) out.push('"gaps" must be a list');
  return out;
}

const commands = {
  async setup() {
    const cli = path.join(ROOT, 'node_modules', 'playwright', 'cli.js');
    // Company networks with HTTPS inspection need the certificates that the system trusts.
    const r = spawnSync(process.execPath, [cli, 'install', 'chromium'], { stdio: 'inherit', env: { ...process.env, NODE_USE_SYSTEM_CA: '1' } });
    if (r.status !== 0) console.error('Chromium could not be downloaded. Check the internet connection, then run: npm run qa -- setup');
  },
  async doctor() {
    let ok = true;
    const line = (state, name, detail) => {
      if (state === 'missing') ok = false;
      console.log(`${state.padEnd(9)} ${name.padEnd(16)} ${detail}`);
    };
    line(Number(process.versions.node.split('.')[0]) >= 24 ? 'ok' : 'missing', 'Node.js', `${process.version} (24 or later is required)`);
    const { chromium } = await import('playwright').catch(() => ({}));
    if (!chromium) line('missing', 'Packages', 'run: npm install');
    else line(fs.existsSync(chromium.executablePath()) ? 'ok' : 'missing', 'Chromium', fs.existsSync(chromium.executablePath()) ? 'installed' : 'run: npm run qa -- setup');
    const mcp = fs.existsSync(path.join(ROOT, 'node_modules', '@playwright', 'mcp', 'cli.js'));
    line(mcp ? 'ok' : 'missing', 'Playwright MCP', mcp ? 'installed, no API key needed' : 'run: npm install');
    line(account() ? 'ok' : 'optional', 'Test account', account() ? 'configured' : 'not configured');
    if (!zapSettings()) line('optional', 'OWASP ZAP', 'not configured');
    else {
      const { version } = await skill('security-testing', 'zap');
      await version().then((v) => line('ok', 'OWASP ZAP', `version ${v}`), (e) => line('optional', 'OWASP ZAP', `configured but not usable: ${e.message}`));
    }
    process.exitCode = ok ? 0 : 1;
  },
  async create() {
    const url = URL.canParse(o.url ?? '') ? new URL(o.url) : fail('Give the address with --url https://...');
    if (!/^https?:$/.test(url.protocol)) fail('Only http and https addresses can be tested.');
    if (url.username || url.password) fail('Remove the user name and password from the address.');
    const environment = o.environment ?? 'production';
    if (!['development', 'staging', 'production'].includes(environment)) fail('--environment is development, staging or production');
    if (o['allow-form-submission'] && environment === 'production') fail('Test data is never submitted on production.');
    const site = url.host.toLowerCase().replace(/^www\./, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    fs.mkdirSync(path.join(RUNS, site), { recursive: true });
    const last = Math.max(0, ...fs.readdirSync(path.join(RUNS, site)).map((d) => Number(/^run-(\d+)$/.exec(d)?.[1] ?? 0)));
    const ref = `${site}/run-${String(last + 1).padStart(3, '0')}`;
    fs.mkdirSync(path.join(RUNS, ref));
    writeJson({ dir: path.join(RUNS, ref) }, 'run.json', { url: url.href, origin: url.origin, environment, useAccount: !o['no-account'] && !!account(), allowFormSubmission: !!o['allow-form-submission'], exportScripts: !!o['export-scripts'], createdAt: new Date().toISOString() });
    console.log(ref);
  },
  async 'import-cases'() {
    const run = openRun(o.run);
    const { importCases } = await import('./import-cases.mjs');
    console.log(await importCases(run, path.resolve(o.file ?? fail('Give the file with --file'))));
  },
  async browser() {
    const { start, stop } = await skill('browser-session-management', 'session');
    await ({ start: () => start(!!o.headed), stop }[positionals[1]] ?? (() => fail('Use: browser start | stop')))();
  },
  async login() {
    await (await skill('browser-session-management', 'session')).login(openRun(o.run), o.url ?? fail('Give the login page with --url'));
  },
  async 'save-login'() {
    await (await skill('browser-session-management', 'session')).saveLogin(openRun(o.run));
  },
  async check() {
    await (await skill('playwright-script-generation', 'tests')).check(openRun(o.run));
  },
  async test() {
    await (await skill('playwright-script-generation', 'tests')).runTests(openRun(o.run), o.grep);
  },
  async scope() {
    const { recordScope } = await skill('security-scope-validation', 'scope');
    recordScope(openRun(o.run), { mode: o.mode, authorizedBy: o['authorized-by'], excludedPaths: o['exclude-path'], extraHosts: o['allow-host'], activeOnProduction: !!o['active-on-production'] });
  },
  async security() {
    await (await skill('security-testing', 'run-checks')).runChecks(openRun(o.run));
  },
  async zap() {
    await (await skill('security-testing', 'zap')).runZap(openRun(o.run));
  },
  async report() {
    await (await skill('report-generation', 'report')).writeReport(openRun(o.run));
  },
  async 'export-scripts'() {
    const run = openRun(o.run);
    const tests = path.join(run.dir, 'tests');
    if (!fs.existsSync(tests)) fail('There are no scripts to export yet. Run the functional tests first.');
    const dest = path.join(ROOT, 'scripts', ...run.ref.split('/'));
    fs.rmSync(dest, { recursive: true, force: true });
    fs.mkdirSync(dest, { recursive: true });
    fs.cpSync(tests, path.join(dest, 'tests'), { recursive: true });
    const config = path.join(ROOT, '.claude', 'skills', 'playwright-script-generation', 'scripts', 'playwright.config.mjs');
    if (fs.existsSync(config)) fs.cpSync(config, path.join(dest, 'playwright.config.mjs'));
    fs.writeFileSync(path.join(dest, 'README.md'), `# Playwright scripts — ${run.ref}\n\nPage objects and specs generated for ${run.info.url} (${run.info.environment}).\nPage Object Model structure: tests/pages hold the page objects, tests/specs hold the tests. A \`.auth.spec.ts\` runs signed in.\nThis is a copy of runs/${run.ref}/tests. The framework runs the tests from the run, with its shared browser and sign-in, via: npm run qa -- test --run ${run.ref}\nplaywright.config.mjs is the shared config (it reads the QA_* environment variables the framework sets) and is included for reference.\n`);
    console.log(`Scripts exported to scripts/${run.ref}`);
  },
  async status() {
    const run = openRun(o.run);
    console.log(JSON.stringify(run.info, null, 2));
    for (const f of ['input/user-test-cases.json', 'discovery/inventory.json', 'test-cases/test-cases.json', 'test-cases/test-cases.md', 'results/functional.json', 'analysis/failures.json', 'analysis/exploratory.json', 'security/scope.json', 'security/results.json', 'report.html', 'test-cases.xlsx'])
      console.log(`${fs.existsSync(path.join(run.dir, f)) ? 'yes' : 'no '}  ${f}`);
    if (run.info.exportScripts) console.log(`${fs.existsSync(path.join(ROOT, 'scripts', ...run.ref.split('/'))) ? 'yes' : 'no '}  scripts/${run.ref}`);
    const inventory = readJson(run, 'discovery/inventory.json');
    if (inventory) for (const p of inventoryProblems(inventory)) console.log(`Inventory: ${p}`);
    const scope = readJson(run, 'security/scope.json');
    if (scope) console.log(`Security scope: ${scope.mode}`);
  },
};

const command = commands[positionals[0]];
if (o.help || !command) {
  console.log(HELP);
  process.exitCode = o.help || !positionals.length || positionals[0] === 'help' ? 0 : 2;
} else {
  await command().catch((e) => {
    console.error(`${positionals[0]}: ${e.message}`);
    process.exitCode = 1;
  });
}
