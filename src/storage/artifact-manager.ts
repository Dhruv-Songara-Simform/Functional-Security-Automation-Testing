import fs from 'node:fs';
import path from 'node:path';
import { redact, redactDeep } from '../utils/secrets-manager';

/** Reads and writes files inside one run directory. All text is redacted on the way out. */
export class ArtifactManager {
  constructor(readonly dir: string) {}

  path(...parts: string[]): string {
    const full = path.resolve(this.dir, ...parts);
    if (full !== this.dir && !full.startsWith(path.resolve(this.dir) + path.sep)) {
      throw new Error(`Refusing to access a path outside the run directory: ${full}`);
    }
    return full;
  }

  exists(rel: string): boolean {
    return fs.existsSync(this.path(rel));
  }

  writeText(rel: string, content: string): string {
    const file = this.path(rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // Write-then-rename so an interrupted run never leaves a half-written file behind.
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, redact(content));
    fs.renameSync(tmp, file);
    return file;
  }

  writeJson(rel: string, value: unknown): string {
    return this.writeText(rel, JSON.stringify(redactDeep(value), null, 2) + '\n');
  }

  readJson<T>(rel: string): T {
    const file = this.path(rel);
    if (!fs.existsSync(file)) throw new Error(`Missing artifact ${rel}. Run the stage that produces it first.`);
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  }

  list(rel = '.'): string[] {
    const start = this.path(rel);
    if (!fs.existsSync(start)) return [];
    return fs
      .readdirSync(start, { recursive: true, withFileTypes: true })
      .filter((d) => d.isFile())
      .map((d) => path.relative(this.dir, path.join(d.parentPath, d.name)).split(path.sep).join('/'))
      .sort();
  }
}
