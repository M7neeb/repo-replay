import type { Env } from '../server/env';
import { savedReplay } from '../server/saved';
import { shareFacts, withMeta, type ShareMeta } from '../server/share';
import { fmt } from '../shared/chart';
import { isOwner, isRepoName } from '../shared/names';
import { raceLabel } from '../shared/race';

// A race link (/compare?a=owner/name&b=owner/name) is the app's page with the pair named in its title and
// preview text, and the two repos' numbers when both have been replayed.

const side = (v: string | null) => {
  const [owner, name, more] = (v ?? '').split('/');
  return more === undefined && owner && name && isOwner(owner) && isRepoName(name) ? { owner, name } : null;
};

export const onRequestGet: PagesFunction<Env> = async ({ request, env, next }) => {
  if (!env.ASSETS) return next();
  const url = new URL(request.url);
  const a = side(url.searchParams.get('a')), b = side(url.searchParams.get('b'));
  const page = await env.ASSETS.fetch(new URL('/', request.url));
  if (!page.ok || !a || !b) return page.ok ? new Response(page.body, page) : page;
  const pair = `${a.owner}/${a.name} vs ${b.owner}/${b.name}`;
  // two repos of the same name are told apart by owner, as the race does
  const same = a.name.toLowerCase() === b.name.toLowerCase();
  const la = same ? `${a.owner}/${a.name}` : raceLabel(a.owner, a.name), lb = same ? `${b.owner}/${b.name}` : raceLabel(b.owner, b.name);
  let image = `${url.origin}/preview.png`;
  let description = `${pair}: two GitHub projects raced from their first commits to today, by commits, files and size.`;
  try {
    const saved = await Promise.all([a, b].map((r) => savedReplay(env, r.owner, r.name)));
    const [fa, fb] = saved.map((x) => (x ? shareFacts(x.pieces) : null));
    if (fa && fb && saved[0] && saved[1]) {
      image = `${url.origin}/api/og-race?a=${a.owner}/${a.name}&b=${b.owner}/${b.name}&v=${saved[0].head.slice(0, 8)}${saved[1].head.slice(0, 8)}`;
      description = `${la}: ${fmt(fa.repo.commits)} commits and ${fmt(fa.files)} files. ${lb}: ${fmt(fb.repo.commits)} commits and ${fmt(fb.files)} files. Watch them race from the first commit to today.`;
    }
  } catch {
    // the page still works without the numbers
  }
  const meta: ShareMeta = {
    title: `${la} vs ${lb} · repo-replay`,
    ogTitle: `${la} vs ${lb}, raced`,
    description,
    image,
    imageAlt: `Files in ${la} and ${lb} over the years, on one chart`,
  };
  const headers = new Headers(page.headers);
  headers.delete('content-length');
  headers.set('cache-control', 'no-cache');
  return new Response(withMeta(await page.text(), meta), { status: 200, headers });
};
