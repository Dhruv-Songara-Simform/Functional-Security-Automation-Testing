import fs from 'node:fs';
import path from 'node:path';
import { redact } from './secrets-manager';

/** Console progress output plus a redacted per-run log file. */
export class Logger {
  private file?: string;

  constructor(private readonly quiet = false) {}

  attachFile(file: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.file = file;
  }

  private write(level: string, message: string, show: boolean): void {
    const safe = redact(message);
    if (this.file) fs.appendFileSync(this.file, `${new Date().toISOString()} ${level.padEnd(5)} ${safe}\n`);
    if (show && !this.quiet) console.log(safe);
  }

  info(message: string): void {
    this.write('INFO', message, true);
  }
  detail(message: string): void {
    this.write('INFO', `      ${message}`, true);
  }
  warn(message: string): void {
    this.write('WARN', `  !   ${message}`, true);
  }
  debug(message: string): void {
    this.write('DEBUG', message, false);
  }
}
