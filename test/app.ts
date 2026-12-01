// Routes the page's API calls straight into the Pages Functions, the way Cloudflare would.
import { onRequestGet as start } from '../functions/api/replay/[owner]/[name]';
import { onRequestPost as store } from '../functions/api/replay/index';
import { onRequestGet as history } from '../functions/api/history';
import { onRequestGet as buckets } from '../functions/api/buckets';
import { onRequestGet as trees } from '../functions/api/trees';
import { onRequestGet as card } from '../functions/api/card/[owner]/[file]';
import { onRequestGet as personCard } from '../functions/api/card/[file]';
import { onRequestGet as og } from '../functions/api/og/[owner]/[file]';
import { onRequestGet as saved } from '../functions/api/saved/[owner]/[name]';
import { onRequestGet as page } from '../functions/[owner]/[name]';
import { onRequestGet as personPage } from '../functions/[login]';
import { onRequestGet as comparePage } from '../functions/compare';
import { onRequestGet as raceOg } from '../functions/api/og-race';
import { onRequestGet as cards } from '../functions/api/cards';
import { onRequestGet as personOg } from '../functions/api/og/[file]';
import { onRequestGet as profileStart } from '../functions/api/profile/[login]';
import { onRequestGet as profileYear } from '../functions/api/profile/[login]/[year]';
import { onRequestGet as profileRepos } from '../functions/api/profile/[login]/repos';
import { onRequestPost as profileStore } from '../functions/api/profile/index';
import type { Env } from '../server/env';
import type { Api } from '../src/lib/build';

type Handler = (ctx: never) => Response | Promise<Response>;

export function apiFor(env: Env, log: string[] = []): Api {
  return async (path, init) => {
    const request = new Request(`https://repo-replay.test${path}`, init);
    const url = new URL(request.url);
    log.push(url.pathname);
    let handler: Handler | undefined;
    let params: Record<string, string> = {};
    const m = /^\/api\/replay\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    const c = /^\/api\/(card|og)\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    const s = /^\/api\/saved\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    const p = /^\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    const py = /^\/api\/profile\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    const ps = /^\/api\/profile\/([^/]+)$/.exec(url.pathname);
    const pc = /^\/api\/card\/([^/]+)$/.exec(url.pathname);
    const po = /^\/api\/og\/([^/]+)$/.exec(url.pathname);
    const pp = /^\/([^/]+)$/.exec(url.pathname);
    if (po) {
      handler = personOg as Handler;
      params = { file: decodeURIComponent(po[1]) };
    } else if (pc) {
      handler = personCard as Handler;
      params = { file: decodeURIComponent(pc[1]) };
    } else if (py && py[2] === 'repos') {
      handler = profileRepos as Handler;
      params = { login: decodeURIComponent(py[1]) };
    } else if (py) {
      handler = profileYear as Handler;
      params = { login: decodeURIComponent(py[1]), year: py[2] };
    } else if (url.pathname === '/api/profile' && request.method === 'POST') handler = profileStore as Handler;
    else if (ps) {
      handler = profileStart as Handler;
      params = { login: decodeURIComponent(ps[1]) };
    } else if (c) {
      handler = (c[1] === 'card' ? card : og) as Handler;
      params = { owner: decodeURIComponent(c[2]), file: decodeURIComponent(c[3]) };
    } else if (s) {
      handler = saved as Handler;
      params = { owner: decodeURIComponent(s[1]), name: decodeURIComponent(s[2]) };
    } else if (m && request.method === 'GET') {
      handler = start as Handler;
      params = { owner: decodeURIComponent(m[1]), name: decodeURIComponent(m[2]) };
    } else if (url.pathname === '/api/replay' && request.method === 'POST') handler = store as Handler;
    else if (url.pathname === '/api/history') handler = history as Handler;
    else if (url.pathname === '/api/buckets') handler = buckets as Handler;
    else if (url.pathname === '/api/trees') handler = trees as Handler;
    else if (url.pathname === '/compare') handler = comparePage as Handler;
    else if (url.pathname === '/api/og-race') handler = raceOg as Handler;
    else if (url.pathname === '/api/cards') handler = cards as Handler;
    else if (pp && request.method === 'GET') {
      handler = personPage as Handler;
      params = { login: decodeURIComponent(pp[1]) };
    } else if (p) {
      handler = page as Handler;
      params = { owner: decodeURIComponent(p[1]), name: decodeURIComponent(p[2]) };
    }
    if (!handler) return new Response('{}', { status: 404 });
    const waits: Promise<unknown>[] = [];
    const res = await handler({ request, env, params, waitUntil: (w: Promise<unknown>) => waits.push(w), next: async () => new Response('static', { status: 200 }) } as never);
    await Promise.all(waits);
    return res;
  };
}
