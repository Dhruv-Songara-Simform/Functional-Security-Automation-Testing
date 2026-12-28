# Limitations

## Coverage

- Test cases come from rules. Business logic needs supplemental cases.
- Default limits are 40 pages, depth 4 and three pages per URL pattern. The report says when a limit was reached.
- Content that appears only on hover, by drag and drop, in a canvas or in a closed shadow root is not analyzed. Iframes are
  listed, but not explored.
- Single-page apps that answer deep links with HTTP 404 are explored if the page renders its own content. The inventory
  marks these pages, because search engines and link checkers treat them as missing.
- Only Chromium is used.
- Sorting tests check that an option is applied without an error, not that the order is correct.
- Locators depend on visible text when a page has no test ids. Text that changes daily can break them.
- Traces are linked in the reports. The automatic analysis uses the console, network and page data recorded with the
  test, and does not open trace files.

## Authentication

- HTTP basic authentication and client certificates are not supported.
- MFA, CAPTCHA and single sign-on need a person.
- One role is explored per run.

## Security testing

- The checks find indicators. They do not replace a penetration test, and no finding does not mean secure.
- ZAP is not signed in and sees public pages only.
- Injection checks use URL parameters and GET forms. JSON bodies and headers are not tested.
- Stored input is looked for on the page of the form only. The test data has to be removed by hand.
- TLS results describe the connection from this computer. A company proxy can change them.
- Rate limiting, idle timeout and business authorization need manual tests.

## Operation

- Tests run one at a time, because they share one browser session.
- `npm run agent` does not use an AI model. The judgement comes from the Claude Code agents.
