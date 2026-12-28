import { spawnSync } from 'node:child_process';
import path from 'node:path';

/**
 * Downloads the Chromium build that matches the installed Playwright version.
 * NODE_USE_SYSTEM_CA lets Node trust the certificates that the operating system trusts, which
 * company networks with HTTPS inspection need. Certificate checking stays on.
 */
const cli = path.join(__dirname, '..', 'node_modules', 'playwright', 'cli.js');
const result = spawnSync(process.execPath, [cli, 'install', 'chromium'], { stdio: 'inherit', env: { ...process.env, NODE_USE_SYSTEM_CA: '1' } });
process.exitCode = result.status ?? 1;
