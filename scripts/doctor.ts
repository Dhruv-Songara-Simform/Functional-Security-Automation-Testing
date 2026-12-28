import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { loadEnvironment, ROOT } from '../config/environment.config';
import { ZapAdapter } from '../src/security/zap-adapter';
import { errorMessage } from '../src/utils/error-handler';

/** Checks what this computer needs to run the agent. Prints states only, never values of secrets. */
async function main(): Promise<void> {
  let ok = true;
  const line = (state: 'ok' | 'missing' | 'optional', name: string, detail: string) => {
    if (state === 'missing') ok = false;
    console.log(`${state.padEnd(9)} ${name.padEnd(18)} ${detail}`);
  };
  const major = Number(process.versions.node.split('.')[0]);
  line(major >= 24 ? 'ok' : 'missing', 'Node.js', `${process.version} (24 or later is required)`);
  const installed = fs.existsSync(chromium.executablePath());
  line(installed ? 'ok' : 'missing', 'Chromium', installed ? 'installed' : 'run: npm run setup');
  const mcp = fs.existsSync(path.join(ROOT, 'node_modules', '@playwright', 'mcp', 'cli.js'));
  line(mcp ? 'ok' : 'missing', 'Playwright MCP', mcp ? 'installed, no API key needed' : 'run: npm install');
  const env = loadEnvironment();
  line(env.AGENT_TEST_USERNAME && env.AGENT_TEST_PASSWORD ? 'ok' : 'optional', 'Test account', env.AGENT_TEST_USERNAME ? 'configured' : 'not configured; the agent asks when a login is found');
  if (!env.ZAP_API_URL) line('optional', 'OWASP ZAP', 'not configured; only the built-in security checks run');
  else {
    try {
      line('ok', 'OWASP ZAP', `version ${await new ZapAdapter(env.ZAP_API_URL, env.ZAP_API_KEY).version()}`);
    } catch (e) {
      line('missing', 'OWASP ZAP', `not usable at ${env.ZAP_API_URL}: ${errorMessage(e)}. Check that ZAP is running and that ZAP_API_KEY matches`);
    }
  }
  process.exitCode = ok ? 0 : 1;
}

main().catch((e: unknown) => {
  console.error(errorMessage(e));
  process.exitCode = 1;
});
