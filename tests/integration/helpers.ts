import { spawn } from 'node:child_process';
import path from 'node:path';

export const ROOT = path.resolve(__dirname, '..', '..');

/** Runs a framework command like a user would, in its own output folder and on its own browser port. */
export function run(script: string, args: string[], env: Record<string, string>, input = ''): Promise<{ code: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--use-system-ca', '--import', 'tsx', path.join(ROOT, script), ...args], {
      cwd: ROOT,
      env: { ...process.env, AGENT_TEST_USERNAME: '', AGENT_TEST_PASSWORD: '', ZAP_API_URL: '', AGENT_HEADED: 'false', ...env },
    });
    let output = '';
    child.stdout.on('data', (d) => (output += String(d)));
    child.stderr.on('data', (d) => (output += String(d)));
    child.once('error', reject);
    child.once('close', (code) => resolve({ code: code ?? 1, output }));
    child.stdin.end(input);
  });
}
