import { describe, expect, it } from 'vitest';
import { CrawlQueue } from '../../src/discovery/link-discovery';
import { isUnsafeLink, normalizeUrl, sameSite, siteId, urlTemplate, validateTargetUrl } from '../../src/utils/url-validator';

describe('URL handling', () => {
  it('accepts normal input and refuses unusable input', () => {
    expect(validateTargetUrl('example.com').toString()).toBe('https://example.com/');
    expect(validateTargetUrl('http://localhost:3000/x').port).toBe('3000');
    for (const bad of ['', 'ftp://example.com', 'https://user:pw@example.com', 'javascript:alert(1)', 'nohost']) expect(() => validateTargetUrl(bad)).toThrow();
  });
  it('normalizes duplicates but keeps hash routes', () => {
    expect(normalizeUrl('https://a.com/x/?b=2&utm_source=z&a=1#top')).toBe('https://a.com/x?a=1&b=2');
    expect(normalizeUrl('https://a.com/#/users')).toBe('https://a.com/#/users');
    expect(normalizeUrl('mailto:a@b.c')).toBeUndefined();
  });
  it('collapses ids into templates', () => {
    expect(urlTemplate('https://a.com/item/12')).toBe(urlTemplate('https://a.com/item/99'));
    expect(urlTemplate('https://a.com/p?page=2')).toBe('/p?page');
  });
  it('recognises links that change state', () => {
    expect(isUnsafeLink('https://a.com/logout')).toBe(true);
    expect(isUnsafeLink('https://a.com/cart?action=delete')).toBe(true);
    expect(isUnsafeLink('https://a.com/products')).toBe(false);
  });
  it('separates sites', () => {
    expect(siteId('https://www.Example.com:8080/a')).toBe('www-example-com-8080');
    expect(sameSite('https://example.com', 'https://www.example.com')).toBe(true);
    expect(sameSite('https://example.com', 'https://evil-example.com')).toBe(false);
    expect(sameSite('https://example.com', 'https://app.example.com')).toBe(false);
  });
});

describe('crawl queue', () => {
  it('stays on the origin, removes duplicates and limits templates and depth', () => {
    const q = new CrawlQueue('https://a.com', { maxDepth: 2, maxPagesPerTemplate: 2 });
    expect(q.add('https://a.com/', 0)).toBe(true);
    expect(q.add('https://a.com/#top', 0)).toBe(false);
    expect(q.add('https://b.com/', 0)).toBe(false);
    expect([1, 2, 3].map((n) => q.add(`https://a.com/item/${n}`, 1))).toEqual([true, true, false]);
    expect(q.add('https://a.com/deep', 3)).toBe(false);
    expect(q.add('https://a.com/file.pdf', 1)).toBe(false);
    expect(q.pending).toBe(3);
  });
});
