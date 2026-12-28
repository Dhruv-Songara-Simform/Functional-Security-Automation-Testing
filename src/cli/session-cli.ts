import { BrowserSessionManager } from '../browser/browser-session-manager';
import { verifySharedSession } from '../browser/session-validator';
import { errorMessage } from '../utils/error-handler';
import { Logger } from '../utils/logger';

/** Opens, checks and closes one browser session that several commands and MCP servers can share. */
async function main(): Promise<number> {
  const command = process.argv[2];
  const manager = new BrowserSessionManager(new Logger(), process.argv.includes('--headed'));
  switch (command) {
    case 'start':
    case 'verify': {
      const active = await BrowserSessionManager.findActive();
      if (command === 'verify' && !active) throw new Error('No shared session is open. Run: npm run session -- start');
      await manager.start();
      try {
        const check = await verifySharedSession(manager.context, manager.connectUrl);
        if (!active) manager.publish();
        console.log(`Shared session is ${active ? 'open' : 'started'}. Consistency check: ${JSON.stringify(check)}`);
        return check.consistent ? 0 : 1;
      } finally {
        await manager.close();
      }
    }
    case 'status': {
      const active = await BrowserSessionManager.findActive();
      console.log(active ? `Open at ${active.connectUrl}` : 'No shared session is open.');
      return 0;
    }
    case 'stop':
      console.log((await BrowserSessionManager.stopActive()) ? 'Shared session closed.' : 'No shared session was open.');
      return 0;
    default:
      console.log('Usage: npm run session -- start [--headed] | verify | status | stop');
      return 1;
  }
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(errorMessage(e));
    process.exit(1);
  },
);
