import type { Env } from './env';

// Repos whose README card has been shown lately, so a nightly job can rebuild them when they have new
// commits: a card on its own only shows the newest saved replay, and opening the repo's page is what
// saves a newer one.

const PREFIX = 'card:v1:';
/** A repo drops off the list a month after its card was last shown. */
const KEEP = 31 * 86400;
/** Noting a repo again only once a week keeps KV writes to a few per repo a month. */
const RENEW = 7 * 86400;

export const cardKey = (owner: string, name: string) => `${PREFIX}${owner.toLowerCase()}/${name.toLowerCase()}`;

export async function noteCardShown(env: Env, owner: string, name: string, now = Date.now() / 1000): Promise<void> {
  if (!env.REPLAYS) return;
  const key = cardKey(owner, name);
  const seen = Number(await env.REPLAYS.get(key));
  if (seen && now - seen < RENEW) return;
  await env.REPLAYS.put(key, String(Math.floor(now)), { expirationTtl: KEEP, metadata: { repo: `${owner}/${name}` } });
}

/** owner/name of every repo whose card was shown in the last month, as they were spelled on GitHub. */
export async function cardsShown(env: Env): Promise<string[]> {
  if (!env.REPLAYS) return [];
  const out: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.REPLAYS.list<{ repo?: string }>({ prefix: PREFIX, cursor });
    for (const k of page.keys) out.push(k.metadata?.repo ?? k.name.slice(PREFIX.length));
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor && out.length < 5000);
  return out;
}
