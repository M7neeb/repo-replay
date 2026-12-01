// Run each night by .github/workflows/refresh-cards.yml, after being bundled with Vite.
import { refreshCards } from '../src/lib/refresh';

const site = process.env.SITE ?? 'https://repo-replay.pages.dev';
const report = await refreshCards((path, init) => fetch(site + path, init), {
  deadline: Date.now() + 40 * 60 * 1000,
  log: (line) => console.log(line),
});
console.log(`${report.rebuilt.length} rebuilt, ${report.current.length} up to date, ${report.failed.length} failed${report.stopped ? `; stopped: ${report.stopped}` : ''}`);
// a few repos failing is normal (deleted, made private); all of them failing is not
if (report.failed.length && !report.rebuilt.length && !report.current.length) process.exit(1);
