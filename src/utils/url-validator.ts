const TRACKING = /^(utm_.+|gclid|fbclid|msclkid|mc_cid|mc_eid|_ga|ref_src)$/i;
const FILE_EXT =
  /\.(pdf|zip|gz|tar|rar|7z|exe|dmg|msi|apk|docx?|xlsx?|pptx?|csv|png|jpe?g|gif|svg|webp|avif|ico|mp[34]|webm|mov|avi|woff2?|ttf|css|js|mjs|json|xml|rss|txt|map)$/i;
/** Links that may change state or end the session. They are never followed automatically. */
const UNSAFE_LINK =
  /(log[-_]?out|sign[-_]?out|log[-_]?off|delete|remove|destroy|unsubscribe|deactivate|cancel|revoke|purge|empty[-_]?cart|add[-_]?to[-_]?cart|place[-_]?order|checkout\/(confirm|complete)|\/pay(ment)?\/(confirm|submit))/i;

export function validateTargetUrl(input: string): URL {
  const raw = input.trim();
  if (!raw) throw new Error('No URL was entered.');
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  let url: URL;
  try {
    url = new URL(hasScheme ? raw : `https://${raw}`);
  } catch {
    throw new Error(`"${raw}" is not a valid URL.`);
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error('Only http and https URLs are supported.');
  if (url.username || url.password) throw new Error('Do not put credentials in the URL. The agent asks for them separately.');
  if (!url.hostname.includes('.') && !isLoopback(url.hostname)) throw new Error(`"${url.hostname}" is not a valid host name.`);
  return url;
}

export function isLoopback(host: string): boolean {
  return host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) || host === '[::1]';
}

/** Canonical form used to detect duplicates. Hash routes (#/x, #!/x) are kept because they are real pages. */
export function normalizeUrl(input: string, base?: string): string | undefined {
  let u: URL;
  try {
    u = new URL(input, base);
  } catch {
    return undefined;
  }
  if (!/^https?:$/.test(u.protocol)) return undefined;
  if (!/^#!?\//.test(u.hash)) u.hash = '';
  for (const key of [...u.searchParams.keys()]) if (TRACKING.test(key)) u.searchParams.delete(key);
  u.searchParams.sort();
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '') || '/';
  return u.toString();
}

export function isFileUrl(url: string): boolean {
  return FILE_EXT.test(new URL(url).pathname);
}

export function isUnsafeLink(url: string): boolean {
  const u = new URL(url);
  return UNSAFE_LINK.test(u.pathname + u.search + u.hash);
}

export function isUnsafeLabel(label: string): boolean {
  return /\b(log ?out|sign ?out|log ?off|delete|remove|destroy|pay|purchase|buy|order|checkout|confirm|submit|send|unsubscribe|deactivate|cancel|save|add|reset|publish|approve|accept|subscribe|book|donate|transfer|finish|post)\b/i.test(
    label,
  );
}

function isIdSegment(s: string): boolean {
  return (
    /^\d+$/.test(s) ||
    /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(s) ||
    /^[0-9a-f]{16,}$/i.test(s) ||
    /^(?=.*\d)[\w.-]*\d[\w.-]*$/.test(s)
  );
}

/** Collapses ids so that /item/1 and /item/2 count as one kind of page: "/item/:id?id". */
export function urlTemplate(url: string): string {
  const u = new URL(url);
  const collapse = (p: string) =>
    p
      .split('/')
      .map((s) => (s && isIdSegment(decodeURIComponentSafe(s)) ? ':id' : s))
      .join('/');
  const params = [...new Set(u.searchParams.keys())].sort();
  return collapse(u.pathname) + (params.length ? `?${params.join('&')}` : '') + collapse(u.hash);
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Folder-safe identifier: https://www.example.com:8080 -> www-example-com-8080 */
export function siteId(url: string): string {
  const u = new URL(url);
  return (u.hostname + (u.port ? `-${u.port}` : ''))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** True when b is a or its "www." twin, which is the only automatic scope extension the crawler makes. */
export function sameSite(a: string, b: string): boolean {
  const strip = (h: string) => h.replace(/^www\./, '');
  const x = new URL(a);
  const y = new URL(b);
  return strip(x.hostname) === strip(y.hostname) && (x.port === y.port || x.protocol !== y.protocol);
}
