import type { Env } from '../../../../server/env';
import { savedReplay } from '../../../../server/saved';
import { noteCardShown } from '../../../../server/cards';
import { cardInput } from '../../../../shared/cardInput';
import { cardSvg, chartModelFrom, lookOf, placeholderSvg } from '../../../../shared/chart';
import { readCardOptions } from '../../../../shared/cardOptions';
import { findMomentsFrom } from '../../../../shared/moments';
import { graphCardSvg } from '../../../../shared/graphCard';
import { isOwner, isRepoName } from '../../../../shared/names';

// The README card: /api/card/<owner>/<repo>.svg, ?theme=dark for GitHub's dark mode, ?style=graph for the graph,
// and the rest of shared/cardOptions.ts (speed, parts to hide, no background, a border).
// It draws the newest saved replay. Opening the replay page refreshes it, and so does the nightly job
// (scripts/refresh-cards.ts) for every repo whose card has been shown lately.

function svg(body: string, maxAge: number): Response {
  return new Response(body, {
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': `public, max-age=${maxAge}`,
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
      'x-content-type-options': 'nosniff',
    },
  });
}

export const onRequestGet: PagesFunction<Env> = async ({ params, request, env, waitUntil }) => {
  const owner = String(params.owner);
  const file = String(params.file);
  const name = file.replace(/\.svg$/i, '');
  if (!file.toLowerCase().endsWith('.svg') || !isOwner(owner) || !isRepoName(name)) {
    return new Response('Not found', { status: 404 });
  }
  const url = new URL(request.url);
  const o = readCardOptions(url.searchParams);
  const look = lookOf(o);
  const placeholder = () => svg(placeholderSvg(owner, name, look, url.host), 600);
  try {
    const saved = await savedReplay(env, owner, name);
    const graph = o.style === 'graph';
    const input = saved && cardInput(saved.pieces, { inner: graph });
    if (!input) return placeholder();
    // only repos with a saved replay are noted, so asking for cards of random repos can't fill the list
    waitUntil(noteCardShown(env, input.repo.owner, input.repo.name).catch(() => {}));
    const model = chartModelFrom(input.repo, input.snapshots, findMomentsFrom(input));
    return svg(graph ? graphCardSvg(model, input.snapshots, input.inner, look) : cardSvg(model, look), 3600);
  } catch {
    return placeholder();
  }
};
