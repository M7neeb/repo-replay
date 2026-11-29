import { isOwner, isRepoName } from '../../shared/names';

export interface RepoRef {
  owner: string;
  name: string;
}

// Accepts what people actually paste: full URLs, URLs without https, "owner/repo",
// links to a branch, file or issue, and clone URLs ending in .git.
export function parseRepoUrl(input: string): RepoRef | null {
  let text = input.trim();
  if (!text) return null;

  text = text.replace(/^git@github\.com:/i, 'github.com/');
  text = text.replace(/^(https?:\/\/)?(www\.)?/i, '');

  let path: string;
  if (/^github\.com\//i.test(text)) {
    path = text.slice('github.com/'.length);
  } else if (/^[^/\s]+\/[^/\s]+\/?$/.test(text) && !text.includes('.com')) {
    path = text;
  } else {
    return null;
  }

  path = path.split(/[?#]/)[0];
  const [owner, rawName] = path.split('/');
  if (!owner || !rawName) return null;

  const name = rawName.replace(/\.git$/i, '');
  if (!isOwner(owner) || !isRepoName(name)) return null;

  return { owner, name };
}

// GitHub's own pages that look like a person's address but aren't one
const NOT_PEOPLE = new Set(['about', 'apps', 'blog', 'collections', 'contact', 'customer-stories', 'enterprise', 'explore', 'features', 'issues', 'login', 'marketplace', 'new', 'notifications', 'orgs', 'pricing', 'pulls', 'search', 'security', 'settings', 'signup', 'site', 'sponsors', 'team', 'topics', 'trending']);

/** A person's profile: github.com/name, with or without https, or just @name. */
export function parseProfileUrl(input: string): string | null {
  let text = input.trim().replace(/^(https?:\/\/)?(www\.)?/i, '');
  if (/^@/.test(text)) text = text.slice(1);
  else if (/^github\.com\//i.test(text)) text = text.slice('github.com/'.length);
  else return null;
  const login = text.split(/[?#]/)[0].replace(/\/$/, '');
  if (!isOwner(login) || NOT_PEOPLE.has(login.toLowerCase())) return null;
  return login;
}

/** The site's own top-level paths, which can't be people. */
export const SITE_PATHS = new Set(['api', 'assets']);
