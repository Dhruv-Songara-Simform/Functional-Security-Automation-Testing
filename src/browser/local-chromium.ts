import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

/** A running browser that any number of Playwright connections can join. */
export interface ManagedSession {
  /** CDP endpoint on the loopback interface. */
  connectUrl: string;
  profileDir: string;
}

async function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}

async function freePort(preferred: number): Promise<number> {
  if (await portIsFree(preferred)) return preferred;
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

/**
 * Starts Chromium as an independent process that exposes CDP on loopback only, with a fresh
 * temporary profile. The agent, Playwright Test and Playwright MCP all attach to it.
 */
export async function launchLocalChromium(opts: { headed: boolean; port: number }): Promise<ManagedSession> {
  const executable = chromium.executablePath();
  if (!fs.existsSync(executable)) throw new Error('Chromium for Playwright is not installed. Run: npm run setup');
  const port = await freePort(opts.port);
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aata-profile-'));
  const child: ChildProcess = spawn(
    executable,
    [
      `--remote-debugging-port=${port}`,
      '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-sync',
      // Same switches Playwright uses when it launches a browser itself. Without the first one,
      // page.goBack() never sees a load event for a page restored from the back/forward cache.
      '--disable-back-forward-cache',
      '--disable-backgrounding-occluded-windows',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-popup-blocking',
      '--password-store=basic',
      '--window-size=1280,900',
      ...(opts.headed ? [] : ['--headless=new']),
      'about:blank',
    ],
    { detached: true, stdio: 'ignore' },
  );
  child.unref();
  let exited = false;
  child.once('exit', () => (exited = true));
  child.once('error', () => (exited = true));

  const connectUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && !exited) {
    if (await isLocalEndpointAlive(connectUrl)) return { connectUrl, profileDir };
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  removeProfile(profileDir);
  throw new Error('Local Chromium did not start.');
}

export async function isLocalEndpointAlive(connectUrl: string): Promise<boolean> {
  try {
    return (await fetch(`${connectUrl}/json/version`, { signal: AbortSignal.timeout(2_000) })).ok;
  } catch {
    return false;
  }
}

/** Only ever deletes profile folders this module created. */
export function removeProfile(dir: string): void {
  if (path.dirname(dir) !== path.resolve(os.tmpdir()) || !path.basename(dir).startsWith('aata-profile-')) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  } catch {
    // Windows may hold a lock briefly after exit; the OS temp cleanup removes the rest.
  }
}
