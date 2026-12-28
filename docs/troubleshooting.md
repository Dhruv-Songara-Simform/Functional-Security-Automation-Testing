# Troubleshooting

Start with `npm run doctor` and `artifacts/<site>/<run>/logs/agent.log`.

| Message or symptom | What to do |
|---|---|
| `Chromium for Playwright is not installed` | `npm run setup`, also after every Playwright update |
| `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` | See "Company networks" in the installation guide |
| `anti-bot challenge` | The site blocks automated browsers. Ask its owner to allow yours, or use a test system |
| `redirects to ..., which is a different site` | Start again with the address of the application |
| `HTTP 401` or `403` at the start | The site needs network access or basic authentication, which is not supported |
| `Login did not succeed` | Test the account by hand. Check whether it is locked |
| Few pages found | Look at "Links deliberately not followed" in the inventory. Raise the limits, or check whether a login is needed |
| Many `authentication-failure` results | The site ends sessions early or allows one session per account |
| `Generated TypeScript does not compile` | Defect in the generator. Keep the run folder and add a unit test |
| MCP tools report a connection error | `npm run session -- start`, then reconnect `playwright` in `/mcp` |
| ZAP cases show `error` | Check that ZAP runs, and that the address and key in `.env` match |
| Run was interrupted | `npm run agent -- --resume <site>/<run>` |
