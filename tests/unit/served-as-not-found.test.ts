import { describe, expect, it } from 'vitest';
import { buildSiteModel } from '../../src/generation/page-model';
import { pageObjectSource } from '../../src/generation/page-object-generator';
import { inventory, page } from './sample-inventory';

describe('pages rendered with HTTP 404 (single-page apps on static hosting)', () => {
  const source = (status: number) => pageObjectSource(buildSiteModel(inventory([page({ status })])).pages[0]!, false);
  it('marks only those page objects, so other pages still fail on a 404', () => {
    expect(source(404)).toContain('servedAsNotFound = true');
    expect(source(200)).not.toContain('servedAsNotFound');
  });
});
