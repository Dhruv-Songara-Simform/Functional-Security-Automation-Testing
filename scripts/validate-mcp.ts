import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { ROOT } from '../config/environment.config';
import { BrowserSessionManager } from '../src/browser/browser-session-manager';
import { errorMessage } from '../src/utils/error-handler';
import { Logger } from '../src/utils/logger';

interface ToolResult {
  content?: { type: string; text?: string }[];
  isError?: boolean;
}

/** Minimal MCP client over stdio (JSON-RPC 2.0, one message per line). */
class StdioClient {
  private id = 0;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private readonly child;

  constructor(command: string, args: string[]) {
    this.child = spawn(command, args, { cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit'] });
    readline.createInterface({ input: this.child.stdout }).on('line', (line) => {
      const m = JSON.parse(line) as { id?: number; result?: unknown; error?: { message: string } };
      const waiting = m.id === undefined ? undefined : this.pending.get(m.id);
      if (!waiting) return;
      this.pending.delete(m.id!);
      if (m.error) waiting.reject(new Error(m.error.message));
      else waiting.resolve(m.result);
    });
  }

  private send(message: object): void {
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  }

  request<T>(method: string, params: object = {}): Promise<T> {
    const id = ++this.id;
    this.send({ id, method, params });
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${method} did not answer in 30 seconds`)), 30_000);
      const settle = <A>(fn: (a: A) => void) => (a: A) => {
        clearTimeout(timer);
        fn(a);
      };
      this.pending.set(id, { resolve: settle(resolve as (v: unknown) => void), reject: settle(reject) });
    });
  }

  notify(method: string): void {
    this.send({ method });
  }

  close(): void {
    this.child.stdin.end();
    this.child.kill();
  }
}

/** Proves that the configured Playwright MCP server starts and acts in the agent's own browser session. */
async function main(): Promise<number> {
  const config = JSON.parse(fs.readFileSync(path.join(ROOT, '.mcp.json'), 'utf8')) as { mcpServers: { playwright: { command: string; args: string[] } } };
  const { command, args } = config.mcpServers.playwright;
  const manager = new BrowserSessionManager(new Logger(true));
  const alreadyOpen = !!(await BrowserSessionManager.findActive());
  await manager.start();
  if (!alreadyOpen) manager.publish();
  let client: StdioClient | undefined;
  const page = await manager.newPage();
  try {
    const marker = `aata-mcp-${process.pid}`;
    await page.goto(`data:text/html,<title>${marker}</title><h1>${marker}</h1>`);

    client = new StdioClient(command, args.map((a) => a.replace('${CLAUDE_PROJECT_DIR:-.}', ROOT)));
    const info = await client.request<{ serverInfo: { name: string; version: string } }>('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'validate-mcp', version: '1.0.0' } });
    client.notify('notifications/initialized');
    const { tools } = await client.request<{ tools: { name: string }[] }>('tools/list');
    const tabs = await client.request<ToolResult>('tools/call', { name: 'browser_tabs', arguments: { action: 'list' } });
    const text = (tabs.content ?? []).map((c) => c.text ?? '').join('\n');
    const shared = !tabs.isError && text.includes(marker);
    console.log(`Server: ${info.serverInfo.name} ${info.serverInfo.version}\nTools (${tools.length}): ${tools.map((t) => t.name).join(', ')}\nSees the page opened by the agent: ${shared ? 'yes' : `NO\n${text}`}`);
    return shared ? 0 : 1;
  } finally {
    client?.close();
    await page.close();
    await manager.close();
    if (!alreadyOpen) await BrowserSessionManager.stopActive();
  }
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(errorMessage(e));
    process.exit(1);
  },
);
