// Starts the official Playwright MCP server attached to the agent's own browser session.
// It only ever attaches: if no session is open, its tools report a connection error instead of
// silently opening an unrelated browser. No API key is involved.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pointer = path.join(root, '.session', 'active.json');
const defaultEndpoint = `http://127.0.0.1:${process.env.AGENT_BROWSER_PORT || 9333}`;
let endpoint = defaultEndpoint;
try {
  endpoint = JSON.parse(fs.readFileSync(pointer, 'utf8')).connectUrl ?? defaultEndpoint;
} catch {
  // No session yet. The connection is made on the first tool call, so one can still be opened.
}

const child = spawn(
  process.execPath,
  [path.join(root, 'node_modules', '@playwright', 'mcp', 'cli.js'), '--cdp-endpoint', endpoint, '--output-dir', path.join(root, '.session', 'mcp-output'), ...process.argv.slice(2)],
  { stdio: 'inherit', cwd: root },
);
child.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill());
