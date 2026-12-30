import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, fail, readJson, writeJson } from '../../test-website/scripts/lib.mjs';

const ID = /^(TC-\d{3})\b/;
const TYPES = ['functional', 'negative', 'boundary', 'e2e', 'navigation', 'ui', 'accessibility', 'responsive', 'access-control'];
const NEEDED = ['id', 'title', 'feature', 'page', 'expected'];

/** Problems in test-cases.json. Shared with the report, which refuses to count broken data. */
export function caseProblems(run) {
  const cases = readJson(run, 'test-cases/test-cases.json');
  if (!Array.isArray(cases) || !cases.length) return ['test-cases/test-cases.json is missing or empty'];
  const out = [];
  const seen = new Set();
  for (const c of cases) {
    const name = c.id ?? c.title ?? 'a case without id';
    for (const k of NEEDED) if (typeof c[k] !== 'string' || !c[k].trim()) out.push(`${name}: "${k}" is missing`);
    if (!/^TC-\d{3}$/.test(c.id ?? '')) out.push(`${name}: the id must look like TC-001`);
    if (seen.has(c.id)) out.push(`${name}: the id is used twice`);
    seen.add(c.id);
    if (!TYPES.includes(c.type)) out.push(`${name}: type must be one of ${TYPES.join(', ')}`);
    if (!['P1', 'P2', 'P3'].includes(c.priority)) out.push(`${name}: priority must be P1, P2 or P3`);
    if (!['generated', 'user', 'exploratory'].includes(c.source)) out.push(`${name}: source must be generated, user or exploratory`);
    if (!Array.isArray(c.suites) || c.suites.some((s) => !['smoke', 'regression'].includes(s))) out.push(`${name}: suites is a list of smoke and regression`);
    if (!Array.isArray(c.steps) || !c.steps.length) out.push(`${name}: steps are missing`);
    if (!['automated', 'blocked', 'manual'].includes(c.automation)) out.push(`${name}: automation must be automated, blocked or manual`);
    if (c.automation !== 'automated' && !c.reason) out.push(`${name}: "reason" must say why it is ${c.automation}`);
    if (c.source === 'user' && !c.sourceRefs?.length) out.push(`${name}: sourceRefs must name the rows or headings of the user's file`);
  }
  const used = new Set(cases.flatMap((c) => c.sourceRefs ?? []));
  const lost = readJson(run, 'input/user-test-cases.json', []).filter((r) => !used.has(r.ref));
  if (lost.length) out.push(`Rows of the user's file that no case uses: ${lost.map((r) => r.ref).join(', ')}`);
  return out;
}

function settings(run, out) {
  return { ...process.env, QA_DIR: run.dir, QA_URL: run.info.url, QA_STATE: run.storageState, QA_OUT: out, AGENT_TEST_USERNAME: '', AGENT_TEST_PASSWORD: '', ZAP_API_KEY: '' };
}
const playwright = (run, out, args, stdio) => spawnSync(process.execPath, [path.join(ROOT, 'node_modules', '@playwright', 'test', 'cli.js'), 'test', '--config', path.join(import.meta.dirname, 'playwright.config.mjs'), ...args], { cwd: ROOT, env: settings(run, out), encoding: 'utf8', maxBuffer: 1e9, stdio });

const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, f)).filter((f) => f.endsWith('.ts')) : []);

function allSpecs(suites = []) {
  return suites.flatMap((s) => [...(s.specs ?? []), ...allSpecs(s.suites)]);
}

export async function check(run) {
  const problems = caseProblems(run);
  const sources = files(path.join(run.dir, 'tests'));
  if (!sources.length) problems.push('There are no scripts in tests/');
  else {
    for (const f of sources) {
      const text = fs.readFileSync(f, 'utf8');
      const rule = (re, why) => re.test(text) && problems.push(`${path.relative(run.dir, f)}: ${why}`);
      rule(/waitForTimeout\(/, 'waits for a fixed time. Wait for a state instead');
      rule(/AGENT_TEST_|process\.env/, 'reads settings. Signed-in specs are named *.auth.spec.ts and need no password');
      rule(/toBeTruthy\(\)|expect\(true\)/, 'has an assertion that proves little. Compare with the expected value');
      rule(/from ['"](node:|fs|child_process|https?['"])/, 'uses Node.js modules. A spec needs only @playwright/test, @axe-core/playwright and its page objects');
    }
    const tsc = spawnSync(process.execPath, [path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '--strict', '--skipLibCheck', '--ignoreConfig', '--target', 'es2023', '--lib', 'es2023,dom,dom.iterable', '--module', 'esnext', '--moduleResolution', 'bundler', '--types', 'node', ...sources], { cwd: ROOT, encoding: 'utf8' });
    if (tsc.status !== 0) problems.push(...tsc.stdout.trim().split('\n').slice(0, 30));
    const listed = playwright(run, path.join(run.dir, 'results', '.check'), ['--list', '--reporter=json']);
    let json;
    try {
      json = JSON.parse(listed.stdout);
    } catch {
      problems.push(`Playwright cannot load the scripts: ${(listed.stderr || listed.stdout).slice(0, 1_000)}`);
    }
    if (json) {
      problems.push(...(json.errors ?? []).map((e) => e.message.split('\n')[0]));
      const cases = readJson(run, 'test-cases/test-cases.json', []);
      const ids = new Set();
      for (const s of allSpecs(json.suites)) {
        const id = ID.exec(s.title)?.[1];
        if (!id) problems.push(`The test "${s.title}" must start with its case id, for example "TC-001 ..."`);
        else if (!cases.some((c) => c.id === id)) problems.push(`The test ${id} has no case in test-cases.json`);
        ids.add(id);
      }
      const signedIn = fs.existsSync(run.storageState);
      for (const c of cases) if (c.automation === 'automated' && !ids.has(c.id)) problems.push(`${c.id} is automated, but has no ${signedIn ? 'test' : 'test that can run. Specs named *.auth.spec.ts need a sign-in'}`);
    }
  }
  if (problems.length) {
    console.error(problems.map((p) => `- ${p}`).join('\n'));
    fail(`${problems.length} problems. Correct them before the tests run.`);
  }
  console.log(`${readJson(run, 'test-cases/test-cases.json').length} test cases and ${sources.length} script files are valid.`);
}

const RANK = ['passed', 'flaky', 'skipped', 'failed'];

export async function runTests(run, grep) {
  await check(run);
  const n = 1 + Math.max(0, ...(fs.existsSync(path.join(run.dir, 'results')) ? fs.readdirSync(path.join(run.dir, 'results')) : []).map((d) => Number(/^attempt-(\d+)$/.exec(d)?.[1] ?? 0)));
  const out = path.join(run.dir, 'results', `attempt-${n}`);
  playwright(run, out, grep ? ['--grep', grep] : [], 'inherit');
  const raw = path.join(out, 'playwright.json');
  if (!fs.existsSync(raw)) fail('Playwright wrote no results. Read its output above.');
  const json = JSON.parse(fs.readFileSync(raw, 'utf8'));
  const fresh = {};
  for (const s of allSpecs(json.suites)) {
    const id = ID.exec(s.title)[1];
    for (const t of s.tests) {
      const last = t.results.at(-1);
      if (!last) continue;
      const failed = t.results.findLast((r) => r.error) ?? last;
      const status = { expected: 'passed', unexpected: 'failed', flaky: 'flaky', skipped: 'skipped' }[t.status];
      const entry = {
        id, status, script: `tests/specs/${s.file}`, durationMs: t.results.reduce((a, r) => a + r.duration, 0), attempts: t.results.length, attempt: n, executedAt: last.startTime,
        error: status === 'passed' ? undefined : (failed.error?.message ?? t.annotations.find((a) => a.type === 'skip')?.description ?? '').replace(/\u001b\[[0-9;]*m/g, '').slice(0, 3_000),
        evidence: failed.attachments.filter((a) => a.path && fs.existsSync(a.path)).map((a) => path.relative(run.dir, a.path).replaceAll('\\', '/')),
      };
      if (!fresh[id] || RANK.indexOf(status) > RANK.indexOf(fresh[id].status)) fresh[id] = entry;
    }
  }
  if (!Object.keys(fresh).length) fail('No test was executed.');
  // A partial repeat replaces only the cases that it ran.
  const before = grep ? readJson(run, 'results/functional.json', { results: {} }).results : {};
  const results = { ...before, ...fresh };
  writeJson(run, 'results/functional.json', { browser: 'Chromium (desktop)', lastAttempt: n, results });
  const count = (s) => Object.values(results).filter((r) => r.status === s).length;
  console.log(`\nAll cases so far: ${RANK.map((s) => `${count(s)} ${s}`).join(', ')}`);
  for (const r of Object.values(results).filter((x) => x.status === 'failed')) console.log(`  ${r.id}: ${r.error.split('\n')[0]}`);
}
