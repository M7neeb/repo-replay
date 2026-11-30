import type { LoadError, Progress } from './build';
import type { RepoRef } from './repoUrl';
import { formatCount, plural } from './summary';

// What the page says while a replay is being read, and when it can't be. The repo page and the race share it.

export function progressText(p: Progress, ref: RepoRef): string {
  switch (p.stage) {
    case 'start':
      return `Looking up ${ref.owner}/${ref.name}`;
    case 'history':
      return p.unit === 'parts'
        ? `Reading the history: ${p.done} of ${p.total} slices`
        : `Reading the history: ${formatCount(p.done)} of ${plural(p.total, 'commit', 'commits')}`;
    case 'files':
      return `Looking at the files: ${p.done} of ${p.total} points in time`;
    case 'save':
      return 'Saving the replay';
  }
}

export function progressShare(p: Progress): number {
  switch (p.stage) {
    case 'start': return 0.03;
    case 'history': return 0.05 + 0.55 * (p.total ? p.done / p.total : 0);
    case 'files': return 0.6 + 0.35 * (p.total ? p.done / p.total : 0);
    case 'save': return 0.97;
  }
}

export function errorText(e: LoadError, person = false): string {
  switch (e.kind) {
    case 'not_found':
      return person ? 'There’s no GitHub account with that name.' : 'This repo is private or doesn’t exist. repo-replay only works with public repos.';
    case 'empty':
      return person ? 'There’s nothing public to replay yet: no public contributions on GitHub.' : 'There’s nothing to replay yet. The project needs at least two commits.';
    case 'busy': {
      const at = e.retryAt ? new Date(e.retryAt * 1000) : null;
      const time = at?.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      return `repo-replay has used up its GitHub allowance for now. Replays already saved still open. Try this one again${time ? ` after ${time}` : ' in an hour'}.`;
    }
    case 'offline':
      return 'Couldn’t connect. Check your internet and try again.';
    case 'not_configured':
      return 'repo-replay isn’t set up on this server yet.';
    case 'upstream':
      return 'GitHub didn’t answer properly. Try again in a minute.';
    default:
      return 'Something went wrong while building this replay. Try again.';
  }
}
