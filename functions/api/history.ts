import type { Env } from '../../server/env';
import { fail, json } from '../../server/http';
import { COMMIT_FIELDS, errorResponseFields, gitHub, toRows, type GqlCommit } from '../../server/github';
import { readTarget } from '../../server/params';
import { sign } from '../../server/sign';
import type { CommitsHeader, RawAuthor } from '../../shared/pieces';

const HISTORY = `query History($owner: String!, $name: String!, $oid: GitObjectID!, $after: String) {
  repository(owner: $owner, name: $name) {
    object(oid: $oid) { ... on Commit {
      history(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${COMMIT_FIELDS} } }
    } }
  }
}`;

interface History {
  repository: {
    object: { history?: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: GqlCommit[] } } | null;
  } | null;
}

// Five pages per call keeps a 5,000-commit history to ten calls and well under the 50-subrequest limit.
export const PAGES_PER_CALL = 5;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url);
  const target = readTarget(url);
  const after = url.searchParams.get('after');
  if (!target || (after !== null && !/^[A-Za-z0-9 +/=_:-]{1,200}$/.test(after))) return fail('bad_request');

  try {
    const gh = gitHub(env.GITHUB_TOKEN);
    const ask = (cursor: string | null) => gh.graphql<History>(HISTORY, { owner: target.owner, name: target.name, oid: target.head, after: cursor });
    const read = (await inParallel(target.head, after, ask)) ?? (await oneByOne(after, ask));
    if (!read) return fail('not_found');
    const { nodes, next } = read;
    const authors: RawAuthor[] = [];
    const { shas, rows } = toRows(nodes, authors, new Map());
    const header: CommitsHeader = { kind: 'commits', key: target.key, after, next, shas };
    return json({ piece: await sign(env.GITHUB_TOKEN!, header, { authors, rows }) });
  } catch (err) {
    const fields = errorResponseFields(err);
    return fail(fields.error, fields.retryAt ? { retryAt: fields.retryAt } : {});
  }
};

type Read = { nodes: GqlCommit[]; next: string | null };

/**
 * GitHub's history cursors are "<head> <index of the last commit read>", so the five pages of a call can
 * be asked for at once instead of each waiting for the one before (about 2.5 s each on a busy repo). The
 * cursors GitHub sends back are checked against the ones worked out; null means read them one by one.
 */
async function inParallel(head: string, after: string | null, ask: (cursor: string | null) => Promise<History>): Promise<Read | null> {
  const m = after === null ? null : new RegExp(`^${head} (\\d+)$`).exec(after);
  if (after !== null && !m) return null;
  const start = m ? Number(m[1]) : -1;
  const cursorAt = (page: number) => (start + page * 100 < 0 ? null : `${head} ${start + page * 100}`);
  // pages past the end of the history come back empty, or fail; only the ones needed count
  const results = await Promise.allSettled(Array.from({ length: PAGES_PER_CALL }, (_, page) => ask(cursorAt(page))));
  const nodes: GqlCommit[] = [];
  for (let page = 0; page < PAGES_PER_CALL; page++) {
    const r = results[page];
    // the first page asks with the cursor it was given; a failure after it may be a cursor GitHub won't take
    if (r.status === 'rejected') {
      if (page === 0) throw r.reason;
      return null;
    }
    const history = r.value.repository?.object?.history;
    if (!history) return null;
    nodes.push(...history.nodes);
    if (!history.pageInfo.hasNextPage) return { nodes, next: null };
    if (history.pageInfo.endCursor !== cursorAt(page + 1)) return null;
  }
  return { nodes, next: cursorAt(PAGES_PER_CALL) };
}

async function oneByOne(after: string | null, ask: (cursor: string | null) => Promise<History>): Promise<Read | null> {
  const nodes: GqlCommit[] = [];
  let cursor = after;
  let next: string | null = null;
  for (let page = 0; page < PAGES_PER_CALL; page++) {
    const history = (await ask(cursor)).repository?.object?.history;
    if (!history) return null;
    nodes.push(...history.nodes);
    next = history.pageInfo.hasNextPage ? history.pageInfo.endCursor : null;
    if (!next) break;
    cursor = next;
  }
  return { nodes, next };
}
