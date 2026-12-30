// Runs the generated checks in runs/<site>/<run>/security/checks/*.js.
// They run in a context without fetch, require, import, process or files. What they get is in checks-api.md.
import fs from 'node:fs';
import path from 'node:path';
import tls from 'node:tls';
import vm from 'node:vm';
import { chromium, request } from 'playwright';
import { fail, readJson, redact, writeJson } from '../../test-website/scripts/lib.mjs';
import { ScopedClient, guardPage, openScope } from '../../security-scope-validation/scripts/scope.mjs';

export const SEVERITIES = ['Critical', 'High', 'Medium', 'Low', 'Informational'];
const CHECK_TIMEOUT = 180_000;

function load(run) {
  const dir = path.join(run.dir, 'security', 'checks');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort() : [];
  if (!files.length) fail('There are no generated checks in security/checks/.');
  const checks = [];
  for (const file of files) {
    const check = (definition) => {
      for (const key of ['id', 'title', 'owasp', 'mode', 'expected']) if (typeof definition[key] !== 'string' || !definition[key]) fail(`${file}: a check has no "${key}"`);
      if (!/^SEC-\d{3}$/.test(definition.id)) fail(`${file}: ${definition.id} is not an id such as SEC-001`);
      if (!['passive', 'active'].includes(definition.mode)) fail(`${file}: ${definition.id} has the unknown mode "${definition.mode}"`);
      if (checks.some((c) => c.id === definition.id)) fail(`${file}: ${definition.id} is used twice`);
      if (typeof definition.run !== 'function' && !definition.blocked) fail(`${file}: ${definition.id} needs a run function, or "blocked" with the reason`);
      checks.push({ ...definition, file: `security/checks/${file}` });
    };
    vm.runInNewContext(fs.readFileSync(path.join(dir, file), 'utf8'), { check, URL, URLSearchParams, setTimeout, console }, { filename: file });
  }
  return checks;
}

const certificate = (url) =>
  new Promise((resolve, reject) => {
    const socket = tls.connect({ host: url.hostname, port: Number(url.port) || 443, servername: url.hostname, rejectUnauthorized: false, timeout: 15_000 }, () => {
      const c = socket.getPeerCertificate();
      resolve({ protocol: socket.getProtocol(), cipher: socket.getCipher().name, trusted: socket.authorized, problem: socket.authorizationError ? String(socket.authorizationError) : undefined, validTo: c.valid_to, issuer: c.issuer?.O });
      socket.end();
    });
    socket.on('error', reject);
    socket.on('timeout', () => socket.destroy(new Error('No answer to the TLS connection')));
  });

export async function runChecks(run) {
  const scope = openScope(run);
  const checks = load(run);
  const inventory = readJson(run, 'discovery/inventory.json', { pages: [] });
  const signedIn = fs.existsSync(run.storageState);
  const browser = await chromium.launch();
  const results = [];
  try {
    for (const c of checks) {
      const { run: body, blocked, ...facts } = c;
      const result = { ...facts, status: 'passed', detail: '', evidence: [], findings: [] };
      results.push(result);
      const block = blocked ?? (c.mode === 'active' && scope.record.mode !== 'active' ? 'Active checks were not approved' : c.signedIn && !signedIn ? 'No signed-in session is available' : undefined);
      if (block) {
        Object.assign(result, { status: 'blocked', detail: String(block) });
        console.log(`blocked         ${c.id} ${c.title}: ${block}`);
        continue;
      }
      const state = { storageState: c.signedIn ? run.storageState : undefined };
      const anonymous = await request.newContext();
      const user = c.signedIn ? await request.newContext(state) : undefined;
      const contexts = [];
      const open = async (options) => {
        const context = await browser.newContext(options);
        contexts.push(context);
        const page = await context.newPage();
        const refused = await guardPage(page, scope, c.mode);
        // Only what a check needs. The page's own request API would go around the scope.
        return {
          goto: async (url) => {
            scope.assert(url, c.mode);
            await scope.slot();
            const r = await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
            return { status: r?.status() ?? 0, url: page.url() };
          },
          url: () => page.url(), title: () => page.title(), content: () => page.content(), waitForTimeout: (ms) => page.waitForTimeout(Math.min(ms, 10_000)),
          locator: (s) => page.locator(s), getByRole: (r, x) => page.getByRole(r, x), getByLabel: (t) => page.getByLabel(t), keyboard: page.keyboard,
          onDialog: (f) => page.on('dialog', (d) => (f(d.message()), void d.dismiss())),
          cookies: async () => (await context.cookies()).map(({ value, ...rest }) => ({ ...rest, valueLength: value.length })),
          storageKeys: () => page.evaluate(() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage) })),
          blockedRequests: refused,
        };
      };
      try {
        const api = {
          target: run.info.url, origin: run.info.origin, inventory, client: new ScopedClient(anonymous, scope, c.mode), userClient: user && new ScopedClient(user, scope, c.mode),
          page: () => open({}), userPage: () => (c.signedIn ? open(state) : fail('Set signedIn: true on this check')),
          certificate: () => (run.info.url.startsWith('https:') ? certificate(new URL(run.info.url)) : fail('The website uses http, so it has no certificate. Report that instead')),
          evidence: (text) => void result.evidence.push(String(text).slice(0, 2_000)),
          notApplicable: (why) => Object.assign(result, { status: 'not-applicable', detail: String(why) }),
          finding: (f) => {
            for (const key of ['title', 'severity', 'confidence', 'url', 'evidence', 'impact', 'fix']) if (typeof f[key] !== 'string' || !f[key]) fail(`A finding has no "${key}"`);
            if (!SEVERITIES.includes(f.severity)) fail(`Unknown severity "${f.severity}"`);
            if (!['confirmed', 'suspected'].includes(f.confidence)) fail(`Unknown confidence "${f.confidence}"`);
            result.findings.push({ ...f, evidence: f.evidence.slice(0, 2_000), steps: [...(f.steps ?? [])].map(String) });
          },
        };
        let timer;
        await Promise.race([body(api), new Promise((_, no) => (timer = setTimeout(() => no(new Error('The check took longer than 3 minutes')), CHECK_TIMEOUT)))]).finally(() => clearTimeout(timer));
        if (result.findings.length) result.status = 'failed';
        // A pass has to say what was seen, otherwise nobody can tell it from a check that did nothing.
        else if (result.status === 'passed' && !result.evidence.length) Object.assign(result, { status: 'error', detail: 'The check recorded no evidence, so its pass proves nothing' });
      } catch (e) {
        Object.assign(result, { status: result.findings.length ? 'failed' : 'error', detail: String(e?.message ?? e).split('\n')[0] });
      } finally {
        for (const x of contexts) await x.close().catch(() => undefined);
        await anonymous.dispose();
        await user?.dispose();
      }
      console.log(`${result.status.padEnd(15)} ${c.id} ${c.title}${result.detail ? `: ${redact(result.detail)}` : ''}${result.findings.map((f) => `\n                  ${f.severity} (${f.confidence}): ${redact(f.title)}`).join('')}`);
    }
  } finally {
    await browser.close();
  }
  const zap = readJson(run, 'security/results.json')?.zap;
  writeJson(run, 'security/results.json', { executedAt: new Date().toISOString(), requests: scope.sent, checks: results, zap });
}
