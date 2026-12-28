import readline from 'node:readline';
import { Writable } from 'node:stream';

/** Terminal questions. Works with a keyboard and with piped input; end of input answers "" (and so "no"). */
export class Prompter {
  readonly interactive: boolean;
  private rl?: readline.Interface;
  private muted = false;
  private readonly lines: string[] = [];
  private waiting?: (line: string) => void;
  private closed = false;

  constructor(nonInteractive = false) {
    this.interactive = !nonInteractive;
  }

  private open(): void {
    if (this.rl) return;
    const output = new Writable({
      write: (chunk: Buffer, _enc, done) => {
        if (!this.muted) process.stdout.write(chunk);
        done();
      },
    });
    this.rl = readline.createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY === true });
    this.rl.on('line', (line) => {
      const resolve = this.waiting;
      this.waiting = undefined;
      if (resolve) resolve(line);
      else this.lines.push(line);
    });
    this.rl.on('close', () => {
      this.closed = true;
      this.waiting?.('');
    });
    this.rl.on('SIGINT', () => process.emit('SIGINT'));
  }

  async ask(question: string, hidden = false): Promise<string> {
    if (!this.interactive) return '';
    this.open();
    process.stdout.write(question);
    this.muted = hidden;
    const line = this.lines.length ? this.lines.shift()! : this.closed ? '' : await new Promise<string>((r) => (this.waiting = r));
    this.muted = false;
    if (hidden || !process.stdin.isTTY) process.stdout.write('\n');
    return hidden ? line : line.trim();
  }

  async confirm(question: string): Promise<boolean> {
    return /^y(es)?$/i.test(await this.ask(`${question} [y/N] `));
  }

  close(): void {
    this.rl?.close();
  }
}
