import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';
import type { ArtifactManager } from './artifact-manager';

/** Captures screenshots and copies evidence next to the reports so reports stay portable. */
export class EvidenceManager {
  constructor(private readonly artifacts: ArtifactManager) {}

  /** Returns the run-relative path, or undefined if the page could not be captured. */
  async screenshot(page: Page, rel: string): Promise<string | undefined> {
    const file = this.artifacts.path(rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      await page.screenshot({
        path: file,
        timeout: 10_000,
        // Never photograph typed passwords.
        mask: [page.locator('input[type="password"]')],
      });
      return rel;
    } catch {
      return undefined;
    }
  }

  /** Copies a file into the report folder and returns a link relative to index.html. */
  static copyInto(reportDir: string, source: string | undefined, subdir: string, name: string): string | undefined {
    if (!source || !fs.existsSync(source)) return undefined;
    const dir = path.join(reportDir, subdir);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(source, path.join(dir, name));
    return `${subdir}/${name}`;
  }
}
