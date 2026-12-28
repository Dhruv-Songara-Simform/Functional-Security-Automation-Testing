# Reports

Both reports are single HTML files that work offline. They support light and dark mode and can be filtered by status.

## Functional report

`reports/functional/<site>/<run>/index.html`

Contains the totals, results by module, failure groups and every test case with steps, expected and actual result,
script, classification, screenshot and trace. The pass rate counts executed tests only. Blocked and skipped tests are
shown separately.

Open a trace with `npx playwright show-trace <file>`.

## Security report

`results/security/<site>/<run>/index.html`

Contains the approved scope, findings by severity with evidence, reproduction and remediation, and all checks including
those that were blocked or not applicable.

## Sharing

Copy the whole folder, because evidence lies next to `index.html`. Text is redacted, but screenshots and traces show what
the website showed. Look at them first.
