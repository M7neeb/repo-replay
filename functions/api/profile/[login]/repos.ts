import type { Env } from '../../../../server/env';
import { fail, json } from '../../../../server/http';
import { errorResponseFields, gitHub } from '../../../../server/github';
import { readRepos } from '../../../../server/profile';
import { sign } from '../../../../server/sign';
import { isOwner, isRepoName } from '../../../../shared/names';
import { DETAIL_REPOS, type ReposHeader } from '../../../../shared/profile';

// /api/profile/<login>/repos?list=owner/name,owner/name: what a person's busiest repos are made of (top
// folders, languages), signed so it can be saved with their profile. One GitHub query for all of them.
export const onRequestGet: PagesFunction<Env> = async ({ params, env, request }) => {
  const login = String(params.login);
  const list = (new URL(request.url).searchParams.get('list') ?? '').split(',').filter(Boolean);
  const valid = (r: string) => {
    const [owner, name, more] = r.split('/');
    return more === undefined && isOwner(owner ?? '') && isRepoName(name ?? '');
  };
  if (!isOwner(login) || !list.length || list.length > DETAIL_REPOS || !list.every(valid)) return fail('bad_request');
  try {
    const repos = await readRepos(gitHub(env.GITHUB_TOKEN), [...new Set(list)]);
    const header: ReposHeader = { kind: 'repos', login, readAt: Math.floor(Date.now() / 1000) };
    return json({ piece: await sign(env.GITHUB_TOKEN!, header, { repos }) });
  } catch (err) {
    const f = errorResponseFields(err);
    return fail(f.error, f.retryAt ? { retryAt: f.retryAt } : {});
  }
};
