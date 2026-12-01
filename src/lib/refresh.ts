import { loadReplay, LoadError, type Api } from './build';

// The nightly refresh of README cards: every repo whose card was shown lately is opened the way the page
// opens it, which rebuilds and saves it when GitHub has newer commits and costs two GitHub calls when not.

export interface RefreshReport {
  current: string[];
  rebuilt: string[];
  failed: string[];
  /** why it stopped before the end of the list, if it did */
  stopped?: string;
}

export async function refreshCards(api: Api, opts: { deadline?: number; log?: (line: string) => void } = {}): Promise<RefreshReport> {
  const log = opts.log ?? (() => {});
  const report: RefreshReport = { current: [], rebuilt: [], failed: [] };
  const res = await api('/api/cards');
  if (!res.ok) throw new Error(`the list of cards answered ${res.status}`);
  const { repos } = (await res.json()) as { repos: string[] };
  for (const full of repos) {
    if (opts.deadline && Date.now() > opts.deadline) {
      report.stopped = 'out of time';
      break;
    }
    const [owner, name] = full.split('/');
    try {
      const out = await loadReplay({ owner, name }, { api });
      // an older copy handed back means GitHub's hourly allowance is low: leave it for the next night
      if (out.stale) {
        report.stopped = 'GitHub is busy';
        break;
      }
      (out.cached ? report.current : report.rebuilt).push(full);
      log(`${full}: ${out.cached ? 'up to date' : 'rebuilt'}`);
    } catch (err) {
      if (err instanceof LoadError && err.kind === 'busy') {
        report.stopped = 'GitHub is busy';
        break;
      }
      report.failed.push(full);
      log(`${full}: failed (${err instanceof LoadError ? err.kind : (err as Error).message})`);
    }
  }
  return report;
}
