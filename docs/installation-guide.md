# Installation

## Requirements

- Node.js 24 or later
- Windows, macOS or Linux with a local Chromium (installed below)
- Optional: Claude Code, for the agents
- Optional: OWASP ZAP with Java 17 or later

## Steps

```bash
npm install
npm run setup
npm run doctor
```

Create `.env` only if you need it: copy `.env.example` and fill in the values.

## Company networks

Some networks inspect HTTPS traffic with their own certificate. The commands therefore trust the certificates that your
operating system trusts. Certificate checks stay on. If `npm install` itself fails with a certificate error, set the
environment variable `NODE_USE_SYSTEM_CA=1` and try again.

## Check the installation

```bash
npm run mcp:validate   # Playwright MCP in the shared browser
npm run check          # all tests of the framework, about four minutes
```

To try the agent without touching a real website, start `npm run demo:site` and test `http://127.0.0.1:4173` from a
second terminal. The test account is printed at the start.
