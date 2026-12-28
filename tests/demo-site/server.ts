import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Small shop used to validate the framework end to end. It contains deliberate defects and
 * vulnerabilities, listed in DEFECTS, so that tests can assert that the agent finds them.
 * It listens on loopback only and must never be deployed.
 */
export const DEMO_USER = { username: 'demo@example.com', password: 'Demo-Passw0rd!' };

export const DEFECTS = {
  functional: ['broken link /missing-page', 'uncaught script error on /about', 'broken image on /about', 'wide layout on /reports'],
  security: ['reflected markup in /search?q', 'database error on quote in /search?q', 'open redirect /go?url', 'missing CSP and framing headers', 'copied session works after logout', 'stored markup in /feedback'],
} as const;

const PRODUCTS = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, name: `${['Desk', 'Lamp', 'Chair', 'Shelf'][i % 4]} model ${'ABCDEFGHIJKL'[i]}`, price: 20 + i * 7 }));
const escape = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface DemoSite {
  url: string;
  /** Requests that would change data, for proving that the crawler never sends them. */
  writes: string[];
  logins: { username: string; ok: boolean }[];
  close(): Promise<void>;
}

export async function startDemoSite(port = 0): Promise<DemoSite> {
  const sessions = new Set<string>();
  const feedback: string[] = [];
  const writes: string[] = [];
  const logins: { username: string; ok: boolean }[] = [];

  const page = (title: string, body: string, signedIn: boolean) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title} - Demo Shop</title>
<style>body{font:16px sans-serif;margin:16px;color:#111;background:#fff}nav a{margin-right:12px;color:#0645ad}table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px}</style></head><body>
<nav aria-label="Main"><a href="/">Home</a><a href="/products">Products</a><a href="/about">About</a><a href="/contact">Contact</a>${signedIn ? '<a href="/account">Account</a><a href="/logout">Log out</a>' : '<a href="/login">Log in</a>'}</nav>
<main><h1>${title}</h1>${body}</main></body></html>`;

  const server = http.createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end('error');
    });
  });

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://demo');
    const cookie = /(?:^|;\s*)demo_session=([a-f0-9]+)/.exec(req.headers.cookie ?? '')?.[1];
    const signedIn = !!cookie && sessions.has(cookie);
    const send = (status: number, title: string, body: string) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff' });
      res.end(page(title, body, signedIn));
    };
    const redirect = (to: string, headers: http.OutgoingHttpHeaders = {}) => {
      res.writeHead(302, { location: to, ...headers });
      res.end();
    };
    let form = new URLSearchParams();
    if (req.method === 'POST') {
      let raw = '';
      for await (const chunk of req) raw += String(chunk);
      form = new URLSearchParams(raw);
      if (url.pathname !== '/login') writes.push(`${url.pathname}?${raw}`);
    }

    switch (url.pathname) {
      case '/':
        return send(200, 'Welcome', `<p>Furniture for testing.</p><form role="search" action="/search"><label>Search products <input type="search" name="q"></label><button>Search</button></form>
          <p><a href="/missing-page">Spring catalogue</a> <a href="/go?url=/products">Shop now</a> <a href="/files/prices.txt" download>Price list</a> <a href="/reports">Reports</a> <a href="/app/help">Help</a></p>
          <button type="button" aria-haspopup="dialog" onclick="document.getElementById('d').showModal()">Show opening hours</button><dialog id="d"><h2>Opening hours</h2><p>9 to 5</p><form method="dialog"><button>Close</button></form></dialog>`);
      case '/products': {
        const n = Number(url.searchParams.get('page') ?? 1) || 1;
        const items = PRODUCTS.slice((n - 1) * 4, n * 4);
        return send(200, 'Products', `<label>Sort by <select id="sort" onchange="document.getElementById('order').textContent=this.value"><option value="name">Name (A to Z)</option><option value="price">Price (low to high)</option></select></label><p>Order: <span id="order">name</span></p>
          <ul>${items.map((p) => `<li><a href="/products/${p.id}">${p.name}</a> ${p.price} EUR</li>`).join('')}</ul>${n < 3 ? `<a rel="next" href="/products?page=${n + 1}">Next</a>` : ''}<p id="stock"></p>
          <script>fetch('/api/stock').then(r=>r.json()).then(s=>{document.getElementById('stock').textContent=s.total+' in stock'})</script>`);
      }
      case '/api/stock':
        res.writeHead(200, { 'content-type': 'application/json' });
        return void res.end('{"total":42}');
      case '/api/orders':
        res.writeHead(signedIn ? 200 : 401, { 'content-type': 'application/json' });
        return void res.end(signedIn ? '{"orders":[1001]}' : '{"error":"login"}');
      case '/search': {
        const q = url.searchParams.get('q') ?? '';
        if ((q.match(/'/g) ?? []).length % 2) return send(500, 'Error', '<p>SQLITE_ERROR: unrecognized token</p>'); // deliberate
        const hits = PRODUCTS.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()));
        return send(200, 'Search', `<p>Results for ${q}</p><ul>${hits.map((p) => `<li>${p.name}</li>`).join('')}</ul>`); // deliberate: q is not encoded
      }
      case '/about':
        return send(200, 'About', '<img src="/img/team.png" alt="Our team"><script>undefinedFunction()</script>'); // deliberate
      case '/reports':
        return send(200, 'Reports', '<div style="width:900px">Wide chart</div><table><thead><tr><th>Month</th><th>Sales</th></tr></thead><tbody><tr><td>May</td><td>10</td></tr></tbody></table>'); // deliberate
      case '/contact':
        return send(200, 'Contact', `<form method="post" action="/contact" aria-label="Contact"><p><label>Full name <input name="name" required maxlength="20"></label></p><p><label>Email address <input type="email" name="email" required></label></p>
          <p><label>Quantity <input type="number" name="qty" min="1" max="10"></label></p><p><label>Attachment <input type="file" name="file" accept=".txt"></label></p><p><label>Message <textarea name="message"></textarea></label></p><button>Send message</button></form>`);
      case '/login': {
        if (req.method === 'POST') {
          const username = form.get('username') ?? '';
          const ok = username === DEMO_USER.username && form.get('password') === DEMO_USER.password;
          logins.push({ username, ok });
          if (ok) {
            const id = randomBytes(12).toString('hex');
            sessions.add(id);
            return redirect('/account', { 'set-cookie': `demo_session=${id}; Path=/; HttpOnly; SameSite=Lax` });
          }
          if (username) return send(200, 'Log in', `<p role="alert">Invalid user name or password</p>${LOGIN_FORM}`);
        }
        return send(200, 'Log in', LOGIN_FORM);
      }
      case '/logout':
        return redirect('/', { 'set-cookie': 'demo_session=; Path=/; Max-Age=0' }); // deliberate: the server keeps the session
      case '/account':
        if (!signedIn) return redirect('/login');
        return send(200, 'My account', `<p>Hello</p><a href="/orders">My orders</a> <a href="/feedback">Give feedback</a><p id="o"></p><script>fetch('/api/orders').then(r=>r.json()).then(o=>{document.getElementById('o').textContent=o.orders.length+' order'})</script>`);
      case '/orders':
        if (!signedIn) return redirect('/login');
        return send(200, 'My orders', '<table><thead><tr><th>Order</th><th>Total</th></tr></thead><tbody><tr><td>1001</td><td>42 EUR</td></tr></tbody></table>');
      case '/feedback':
        if (!signedIn) return redirect('/login');
        if (req.method === 'POST') feedback.push(form.get('comment') ?? '');
        return send(200, 'Feedback', `<form method="post" action="/feedback" aria-label="Feedback"><label>Comment <input name="comment" required></label><button>Publish</button></form><ul>${feedback.map((f) => `<li>${f}</li>`).join('')}</ul>`); // deliberate: not encoded
      case '/app/help':
        return send(404, 'Help centre', '<p>How can we help?</p>'); // like a single-page app on static hosting
      case '/go':
        return redirect(url.searchParams.get('url') ?? '/'); // deliberate
      case '/files/prices.txt':
        res.writeHead(200, { 'content-type': 'text/plain' });
        return void res.end('Desk 20\n');
    }
    const product = PRODUCTS.find((p) => url.pathname === `/products/${p.id}`);
    if (product) return send(200, product.name, `<p>${product.price} EUR</p>`);
    return send(404, 'Page not found', `<p>${escape(url.pathname)} does not exist.</p>`);
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    writes,
    logins,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

const LOGIN_FORM = '<form method="post" action="/login"><p><label>User name <input name="username"></label></p><p><label>Password <input type="password" name="password"></label></p><button>Log in</button></form>';

if (require.main === module) {
  startDemoSite(Number(process.argv[2] ?? 4173)).then(
    (site) => console.log(`Demo shop: ${site.url}\nTest account: ${DEMO_USER.username} / ${DEMO_USER.password}\nPress Ctrl+C to stop.`),
    (e: unknown) => {
      console.error(e);
      process.exitCode = 1;
    },
  );
}
