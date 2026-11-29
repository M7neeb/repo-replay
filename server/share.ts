import { fmt, monthYear } from '../shared/chart';
import { decodeHeader, type Signed, type TreeHeader } from '../shared/pieces';
import type { RepoInfo } from '../shared/replay';
import type { Profile } from '../shared/profile';
import { recap, recapLines } from '../shared/recap';

// What a chat app or social site shows for a replay link: the page's title, description and picture,
// written into the page's <head> on the server because link previews don't run the page's script.

export interface ShareMeta {
  title: string;
  ogTitle: string;
  description: string;
  image: string;
  imageAlt: string;
}

/** The repo and how many files its newest snapshot holds, from piece headers only. */
export function shareFacts(pieces: Signed[]): { repo: RepoInfo; files: number } | null {
  let repo: RepoInfo | null = null;
  const trees: TreeHeader[] = [];
  for (const p of pieces) {
    const h = decodeHeader(p.body);
    if (h.kind === 'repo') repo = h.repo;
    else if (h.kind === 'tree') trees.push(h);
  }
  if (!repo) return null;
  const head = repo.head;
  const files = trees.filter((t) => t.sha === head).reduce((n, t) => n + t.files, 0);
  return { repo, files };
}

export function replayMeta(facts: { repo: RepoInfo; files: number }, origin: string): ShareMeta {
  const { repo, files } = facts;
  const full = `${repo.owner}/${repo.name}`;
  const commits = `${fmt(repo.commits)} ${repo.commits === 1 ? 'commit' : 'commits'}`;
  return {
    title: `${full} · repo-replay`,
    ogTitle: `How ${full} grew`,
    description: `${fmt(files)} ${files === 1 ? 'file' : 'files'} and ${commits} since ${monthYear(repo.firstAt)}. A short replay of how it grew, with the big moments marked.`,
    image: `${origin}/api/og/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}.png?v=${repo.head.slice(0, 12)}`,
    imageAlt: `Files in ${full} from ${monthYear(repo.firstAt)} to ${monthYear(repo.headAt)}, by top-level folder`,
  };
}

/** For a repo with no saved replay yet: the site's own picture. */
export function unbuiltMeta(owner: string, name: string, origin: string): ShareMeta {
  return {
    title: `${owner}/${name} · repo-replay`,
    ogTitle: `How ${owner}/${name} grew`,
    description: `A short replay of how ${owner}/${name} grew, from the first commit to today, with the big moments marked.`,
    image: `${origin}/preview.png`,
    imageAlt: 'repo-replay: see how any GitHub project grew',
  };
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The page with its title and preview tags set. Tags the page lacks are left alone. */
export function withMeta(html: string, m: ShareMeta): string {
  const set = (key: string, value: string) => (doc: string) =>
    doc.replace(new RegExp(`(<meta (?:name|property)="${key.replace(/[:.]/g, '\\$&')}" content=")[^"]*(")`), (_, a: string, b: string) => `${a}${attr(value)}${b}`);
  const steps = [
    (doc: string) => doc.replace(/<title>[^<]*<\/title>/, `<title>${attr(m.title)}</title>`),
    set('description', m.description),
    set('og:title', m.ogTitle),
    set('og:description', m.description),
    set('og:image', m.image),
    set('og:image:alt', m.imageAlt),
  ];
  return steps.reduce((doc, step) => step(doc), html);
}

/** A person's replay link: their name, what they did and their own picture. One year reads as its recap. */
export function profileMeta(p: Profile, t0: number, origin: string): ShareMeta {
  const who = p.name && p.name !== p.login ? `${p.name} (${p.login})` : p.login;
  const commits = `${fmt(p.totals.commits)} ${p.totals.commits === 1 ? 'commit' : 'commits'}`;
  const repos = `${fmt(p.committed.length)} ${p.committed.length === 1 ? 'repo' : 'repos'}`;
  const v = p.years.at(-1)?.readAt ?? 0;
  const r = recap(p);
  if (r) {
    // the first lines of the recap, as one plain sentence each
    const said = recapLines(r).slice(0, 3).map((l) => l.replace(/\*\*/g, '')).join('. ');
    return {
      title: `${p.login} in ${r.year} · repo-replay`,
      ogTitle: `${who}: ${r.year} on GitHub`,
      description: `${said}.`,
      image: `${origin}/api/og/${encodeURIComponent(p.login)}.png?year=${r.year}&v=${v}`,
      imageAlt: `Commits by ${p.login} in ${r.year}, by repo`,
    };
  }
  return {
    title: `${p.login} · repo-replay`,
    ogTitle: `${who} on GitHub, year by year`,
    description: `${commits} to ${repos} since ${monthYear(t0)}. A short replay of their public work, with the big moments marked.`,
    image: `${origin}/api/og/${encodeURIComponent(p.login)}.png?v=${v}`,
    imageAlt: `Commits by ${p.login} from ${monthYear(t0)} on, by repo`,
  };
}

/** For a person with no saved replay yet: the site's own picture. */
export function unbuiltProfileMeta(login: string, origin: string): ShareMeta {
  return {
    title: `${login} · repo-replay`,
    ogTitle: `${login} on GitHub, year by year`,
    description: `A short replay of everything ${login} did in public on GitHub, from the first commit to today.`,
    image: `${origin}/preview.png`,
    imageAlt: 'repo-replay: see how any GitHub project grew',
  };
}
