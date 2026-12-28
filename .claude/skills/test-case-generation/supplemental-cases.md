# Supplemental test cases

File: `artifacts/<site>/<run>/test-cases/supplemental-test-cases.json`. It contains an array.

```json
[
  {
    "page": "Products",
    "feature": "Sorting",
    "scenario": "Sorting survives a reload",
    "type": "functional",
    "priority": "P2",
    "steps": ["Open Products", "Sort by price", "Reload"],
    "expectedResult": "The page still loads without script errors",
    "actions": [
      { "op": "open" },
      { "op": "select", "element": "sortBySelect", "value": "price" },
      { "op": "reload" },
      { "op": "expectNoPageErrors" }
    ]
  }
]
```

`page`, `element` and `form` must exist in `test-cases/page-elements.json`. Shared navigation links are
written `nav.<name>`. `preconditions` and `testData` are optional.

| op | fields | meaning |
|---|---|---|
| `open` | | Open the page and require a success status |
| `reload`, `goBack` | | Browser navigation |
| `click` | `element` | Click |
| `fill`, `type` | `element`, `value` | Set a value, or type it key by key |
| `fillForm` | `form`, `data` | Fill several fields. Keys are listed under `fields` |
| `select` | `element`, `value` | Choose an option by value |
| `search` | `element`, `value` | Fill and press Enter |
| `upload` | `element`, `fileName` | Choose a small generated file |
| `setViewport` | `width`, `height` | Resize |
| `login` | `as`, `expect` | `test-account`, `unknown-user` or `empty`; `success` or `rejected` |
| `expectTitle` | `title` | Exact title |
| `expectVisible`, `expectValue` | `element` (, `value`) | Element state |
| `expectUrl` | `url` | Current address |
| `expectValidity` | `element`, `state` | `valid`, `valueMissing`, `typeMismatch`, `rangeUnderflow`, `rangeOverflow` |
| `expectMaxLength` | `element`, `max` | Characters kept |
| `expectSearchHandled` | `term` | No error, and the term is reflected |
| `expectSubmitAccepted` | `element` | Click submit and require no error response. Needs approval |
| `expectDialog`, `expectTable` | (`headers`) | Component is shown |
| `clickAndExpectNewContent` | `element` | Content changes |
| `expectNoPageErrors`, `expectNoBrokenImages`, `expectNoHorizontalOverflow`, `expectAccessible` | | Page quality |
| `expectLinksHealthy` | `urls` | No broken links |
| `openAndExpectApi` | `path` | The page's own request returns JSON |
| `expectDownload`, `expectNotFound`, `expectLoginRequired`, `logoutAndExpectLoginRequired` | `url` | Response checks |
| `expectStillSignedIn` | | No login form |

Every case needs at least one `expect...` action. An action list without an assertion proves nothing.
