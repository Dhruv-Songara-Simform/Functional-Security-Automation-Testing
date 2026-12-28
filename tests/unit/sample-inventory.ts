import type { FieldInfo, FormInfo, Inventory, PageInfo } from '../../src/types';

export const field = (o: Partial<FieldInfo> & { name: string }): FieldInfo => ({ tag: 'input', type: 'text', required: false, visible: true, locator: { strategy: 'name', value: o.name }, ...o });
export const form = (o: Partial<FormInfo>): FormInfo => ({ kind: 'generic', name: 'contact', method: 'post', action: 'https://shop.test/contact', noValidate: false, hasCsrfField: false, fields: [], hiddenFieldNames: [], submit: { strategy: 'role', key: 'button', value: 'Send' }, submitName: 'Send', ...o });
export const page = (o: Partial<PageInfo>): PageInfo => ({
  id: 'home', name: 'Home', url: 'https://shop.test/', template: '/', depth: 0, access: 'public', status: 200, title: 'Shop', loadMs: 1, links: [], externalLinks: [], forms: [], buttons: [], navLinks: [], selects: [],
  modalTriggers: [], tables: [], downloads: [], iframes: [], imageCount: 0, words: [], consoleErrors: [], pageErrors: [], failedRequests: [], insecureResources: [], apiCalls: [], ...o,
});
export const inventory = (pages: PageInfo[], o: Partial<Inventory> = {}): Inventory => ({
  targetUrl: 'https://shop.test/', baseUrl: 'https://shop.test/', origin: 'https://shop.test', generatedAt: '', pages, inaccessible: [], skipped: [], auth: { detected: false, loginWall: false, status: 'not-required' },
  coverage: { visited: pages.length, queuedNotVisited: 0, limitReached: false, maxPages: 40, maxDepth: 4 }, ...o,
});
