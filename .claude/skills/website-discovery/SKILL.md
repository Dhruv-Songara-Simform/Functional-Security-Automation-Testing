---
name: website-discovery
description: Explore a website in the browser and write its page inventory. Use at the start of a run, or when pages are missing from the inventory.
---

# Website discovery

Find out what the website does and where. Everything later depends on this list, so a page that is missing here will not be tested.

## Steps

Explore the public pages before you sign in. If the site already shows a signed-in user, the browser still has an older session: run `browser stop` and `browser start`, then begin.

1. Open the URL with `browser_navigate` and read it with `browser_snapshot`. Close cookie banners and welcome dialogs, and note them, because the tests have to close them too.
2. Collect addresses: navigation, menus, footer, `/sitemap.xml`, `/robots.txt`, and links inside pages. For single-page apps, also open menus and tabs, because routes such as `#/search` have no link. Read the links of a page with `browser_evaluate` instead of by eye.
3. Visit each kind of page once. Twenty product pages are one kind: record one or two. Stop at about 40 pages and record the rest as a gap.
4. On each page note its functions, forms with their fields and rules, and problems you see. Read `browser_network_requests` for the API calls of the page, and `browser_console_messages` for script errors.
5. If there is a login, note its address. With an approved account, sign in as the browser-session-management skill describes, and repeat steps 2 to 4 for the signed-in area.
6. Record defects you notice in `problems`, so that the functional tests cover them.
7. Name what each function is for in the words of a user: "filter by price", not "select element".

## Output: `discovery/inventory.json`

```json
{
  "purpose": "Online shop for furniture",
  "pages": [
    {
      "name": "Products", "url": "https://example.com/products", "signedIn": false,
      "functions": ["sort by price", "add to cart"],
      "forms": [{ "name": "Filter", "fields": [{ "label": "Max price", "type": "number", "required": false, "rules": "1 to 9999" }], "submits": "changes nothing" }],
      "notes": ["Cookie banner on the first visit"],
      "problems": ["Sorting by price does not change the list"]
    }
  ],
  "apis": [{ "method": "GET", "url": "https://example.com/api/products?page=1", "page": "Products" }],
  "login": { "detected": true, "url": "https://example.com/login", "status": "signed-in", "detail": "" },
  "journeys": ["Find a product, add it to the cart, check out"],
  "gaps": ["Admin area: no account with that role"]
}
```

- `pages`: everything a visitor can open, also downloads and pages that could not be opened. Known pages behind a login get `"signedIn": true` and `"visited": false`.
- `apis`: background requests, redirect addresses and form targets. Set `"observed": false` if you only know them from the HTML.
- `login.status` is `signed-in`, `failed`, `blocked` or `not-needed`. `detail` says why. 
- Addresses with parameters matter: the security checks and ZAP need them. Leave tokens and personal data out.

`gaps`, `detail` and all other texts appear in the report. Write them for a reader who does not know this framework: "No test account was provided", not "useAccount is false".

Then run `npm run qa -- status --run <ref>`. It names mistakes in the inventory.

## Limits

- Do not submit forms that send or change data. Search and filter are fine.
- Do not follow links that log out, delete, buy or pay. Stay on the website's own host.
- Putting an item in a guest basket, in a separate browser context, is allowed; it changes nothing on the server.
- Some sites change data with a GET, such as a password change in the address. Mark such an address `"mutates": true` in `apis`, so that ZAP does not replay it.
- HTTP errors on the start page, or an anti-bot challenge: try once more, then stop and report it.
