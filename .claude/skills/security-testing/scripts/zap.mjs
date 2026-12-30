// OWASP ZAP through its official API. ZAP has to be running already.
import { fail, readJson, writeJson, zapSettings } from '../../test-website/scripts/lib.mjs';
import { openScope } from '../../security-scope-validation/scripts/scope.mjs';

const RULES = [40012, 40018, 20019]; // reflected XSS, SQL injection, external redirect. Nothing time-based or destructive.
const MAX_TARGETS = 10;
const MAX_MINUTES = 5;
/** Path and parameter names: the same address with other values counts once. */
const shape = (u) => `${new URL(u).pathname}?${[...new URL(u).searchParams.keys()].sort()}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, params = {}) {
  const { url: base, key } = zapSettings() ?? fail('ZAP_API_URL is not set in .env.');
  const url = new URL(`/JSON/${path}/`, base);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const r = await fetch(url, { headers: key ? { 'X-ZAP-API-Key': key } : {}, signal: AbortSignal.timeout(60_000) }).catch(() => fail(`ZAP does not answer at ${url.origin}`));
  const text = await r.text();
  if (!r.ok) fail(`ZAP ${path}: HTTP ${r.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

export const version = async () => (await call('core/view/version')).version;

export async function runZap(run) {
  const scope = openScope(run);
  const active = scope.record.mode === 'active';
  const inventory = readJson(run, 'discovery/inventory.json') ?? fail('There is no inventory.');
  const allowed = (u) => !scope.problem(u, undefined);
  // Redirect addresses and background requests have parameters too. Addresses that end a session or delete are left out.
  const mutating = /log-?out|sign-?out|delete|remove|unsubscribe|erase|reset|change|cancel|password|token|secret|wallet|deluxe|2fa|otp|order|checkout|pay/i;
  const requests = (inventory.apis ?? []).filter((a) => a.method === 'GET' && !mutating.test(a.url));
  const urls = [...new Set([run.info.url, ...[...inventory.pages, ...requests].map((p) => p.url)].map((u) => new URL(u, run.info.url).href.split('#')[0]))].filter(allowed);
  const name = `qa-${run.ref.replace('/', '-')}-${Date.now()}`;
  const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const zap = { status: 'completed', version: await version(), active, targets: 0, detail: '', alerts: [] };
  // ZAP keeps the alerts of earlier runs and does not raise them again. They are kept if they fit an address of
  // this run, and marked, because the weakness may be fixed by now. Deleting them would change the user's ZAP session.
  const readAlerts = async () => (await call('alert/view/alerts', { baseurl: run.info.origin, start: 0, count: 100_000 })).alerts;
  const before = new Set((await readAlerts()).map((a) => a.id));
  const { contextId } = await call('context/action/newContext', { contextName: name });
  try {
    for (const host of scope.record.hosts) {
      await call('context/action/includeInContext', { contextName: name, regex: `https?://${quote(host)}(?:[/?#].*)?` });
      for (const p of scope.record.excludedPaths) await call('context/action/excludeFromContext', { contextName: name, regex: `(?i)https?://${quote(host)}${quote(p.replace(/\/$/, ''))}(?:[/?#].*)?` });
    }
    for (const url of urls) {
      await scope.slot();
      await call('core/action/accessUrl', { url, followRedirects: 'false' });
    }
    for (let i = 0; Number((await call('pscan/view/recordsToScan')).recordsToScan) > 0; i++) {
      if (i > 240) fail('The passive analysis did not finish in 2 minutes.');
      await wait(500);
    }
    if (active) {
      await call('ascan/action/addScanPolicy', { scanPolicyName: name, attackStrength: 'LOW' });
      try {
        await call('ascan/action/disableAllScanners', { scanPolicyName: name });
        await call('ascan/action/enableScanners', { ids: RULES.join(','), scanPolicyName: name });
        await call('ascan/action/setOptionThreadPerHost', { Integer: 1 });
        await call('ascan/action/setOptionDelayInMs', { Integer: 200 });
        const deadline = Date.now() + MAX_MINUTES * 60_000;
        // Only addresses with parameters have something to inject into.
        const all = [...new Map(urls.filter((u) => new URL(u).search).map((u) => [shape(u), u])).values()];
        const targets = all.slice(0, MAX_TARGETS);
        if (all.length > MAX_TARGETS) zap.detail = `Only ${MAX_TARGETS} of ${all.length} addresses with parameters were scanned actively`;
        if (!targets.length) zap.detail = 'No address with parameters was found, so ZAP ran its passive rules only';
        for (const url of targets) {
          const { scan } = await call('ascan/action/scan', { url, recurse: 'false', contextId, scanPolicyName: name });
          while (Number((await call('ascan/view/status', { scanId: scan })).status) < 100) {
            if (Date.now() > deadline) {
              await call('ascan/action/stop', { scanId: scan });
              fail(`The active scan was stopped after ${MAX_MINUTES} minutes.`);
            }
            await wait(1_000);
          }
          zap.targets++;
        }
      } finally {
        await call('ascan/action/removeScanPolicy', { scanPolicyName: name }).catch(() => undefined);
      }
    }
  } catch (e) {
    Object.assign(zap, { status: 'error', detail: e.message });
  } finally {
    await call('context/action/removeContext', { contextName: name }).catch(() => undefined);
  }
  const scanned = new Set(urls.map(shape));
  const alerts = (await readAlerts()).filter((a) => URL.canParse(a.url) && (!before.has(a.id) || scanned.has(shape(a.url))));
  const grouped = new Map();
  for (const a of alerts) {
    if (!allowed(a.url) || a.confidence === 'False Positive') continue;
    const key = `${a.pluginId}|${a.alert}|${a.risk}`;
    const g = grouped.get(key) ?? { rule: `ZAP-${a.pluginId}`, title: a.alert, severity: a.risk, zapConfidence: a.confidence, cwe: a.cweid, description: a.description, fix: a.solution, evidence: a.evidence?.slice(0, 300), parameter: a.param, earlier: true, urls: [] };
    if (!before.has(a.id)) g.earlier = false;
    if (!g.urls.includes(a.url)) g.urls.push(a.url);
    grouped.set(key, g);
  }
  zap.alerts = [...grouped.values()];
  writeJson(run, 'security/results.json', { ...readJson(run, 'security/results.json', { checks: [] }), zap });
  console.log(`ZAP ${zap.status}${zap.detail ? ` (${zap.detail})` : ''}: ${urls.length} addresses, ${zap.targets} active targets, ${zap.alerts.length} kinds of alerts`);
  for (const a of zap.alerts) console.log(`  ${a.severity}: ${a.title} (${a.urls.length})${a.earlier ? ' - raised in an earlier run, check it again' : ''}`);
  if (zap.status === 'error') process.exitCode = 1;
}
