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
  let description = `${pair}: two GitHub projects raced from their first commits to today, by commits, files and size.`;
  try {
    const [fa, fb] = await Promise.all([a, b].map(async (r) => {
      const saved = await savedReplay(env, r.owner, r.name);
      return saved ? shareFacts(saved.pieces) : null;
    }));
    if (fa && fb) {
      description = `${la}: ${fmt(fa.repo.commits)} commits and ${fmt(fa.files)} files. ${lb}: ${fmt(fb.repo.commits)} commits and ${fmt(fb.files)} files. Watch them race from the first commit to today.`;
    }
  } catch {
    // the page still works without the numbers
  }
  const meta: ShareMeta = {
    title: `${la} vs ${lb} · repo-replay`,
    ogTitle: `${la} vs ${lb}, raced`,
    description,
    image: `${url.origin}/preview.png`,
    imageAlt: 'repo-replay: see how any GitHub project grew',
  };
  const headers = new Headers(page.headers);
  headers.delete('content-length');
  headers.set('cache-control', 'no-cache');
  return new Response(withMeta(await page.text(), meta), { status: 200, headers });
};
