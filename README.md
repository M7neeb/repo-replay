# repo-replay

Paste a GitHub link and watch how the project grew, from the first commit to today. Paste a profile
link instead and watch what that person built, year by year.

<a href="https://repo-replay.pages.dev/M7neeb/repo-replay"><picture><source media="(prefers-color-scheme: dark)" srcset="https://repo-replay.pages.dev/api/card/M7neeb/repo-replay.svg?theme=dark"><img alt="How M7neeb/repo-replay grew" src="https://repo-replay.pages.dev/api/card/M7neeb/repo-replay.svg"></picture></a>

**[repo-replay.pages.dev](https://repo-replay.pages.dev)**

A replay plays the project's history in 10 to 40 seconds, longer for longer histories, in two views
you can switch between:

- **Live ticker**: the files, stacked by top-level folder, with the camera following the newest
  commit and the scale growing with the project. At the end it pulls back to show everything.
  Switch it to **Size** to stack the bytes the files hold instead, and point at it to read every
  folder's count on any date.
- **Graph**: every folder is a dot joined to the folder it sits in. Folders appear, grow and fade
  away as the project changes. Point at a dot (or tap it) to see its path and size, with the folders
  it's joined to lit up.

It plays at half, normal or double speed, the milestones can be turned off, and space and the arrow
keys play, pause and step.

Captions mark the moments you can check on GitHub: the first commit, the first release, a folder
arriving or taking over, the busiest stretch, a big cleanup.

- **Share it.** Every replay has its own link (`/owner/repo`), and the link shows the project's
  chart when you paste it into a chat.
- **Save it as a video.** An MP4 made in your browser, square for Photos, WhatsApp or X, or tall for
  Reels, TikTok and Shorts. Or a GIF: the replay squeezed into a 16-second loop, for places that show
  a picture but won't play a video.
- **Put it in your README.** The card above is one line of HTML, in GitHub's light and dark
  themes, as a live ticker or as a graph (`?style=graph`). It shows the newest saved replay, which is
  updated whenever someone opens the page, and each night for every repo whose card was shown in the
  last month. Under "Change how it looks" you can set the speed,
  hide parts of it, drop the background, add a border and pick a width; the line you copy keeps it.

**Races.** `/compare?a=owner/repo&b=owner/repo` puts two projects on one chart, in commits, files
or size, lined up by date or from each one's first commit, and says when the lead changed hands. The
race starts where real work starts: a gap of years in the commits before even a hundredth of them
means the commits before it are strays (Go's history opens with jokes dated 1972 and 1988), so they
don't stretch it by decades. Every repo page links to it.

**Famous projects.** `/explore` has two dozen well-known projects (React, Linux, Rust, PyTorch and
more) as cards you can browse, filter and open.

**Profiles.** `/:name` (the same address as on GitHub) replays a person's public work: their commits
stacked by repo in the live ticker, and in the graph the person in the middle with their repos and
organisations around them. The numbers are GitHub's own, the ones behind the green squares, so private
work only shows as a count when the person has chosen to share it. Their busiest repos open into
their top folders in the graph, and their languages are shown, weighted by where their commits went. A profile link shows the person's
own chart when shared, and it can be saved as a video and put on their profile like a repo's.

**A year in review.** `/:name?year=2026` plays one year of a person's work and sums it up in a few
plain lines: commits and repos, the change from the year before, the top repo, new repos, the busiest
month, the longest run of weeks with commits. The link shows that recap when shared, the README card
takes `?year=2026` too, and the video can be tall (9:16, for Reels, TikTok and Shorts) and ends on the
recap.

It works with public repos only. There's no sign-in, no cookies and no tracking. The only thing
kept is the public repo data a replay is drawn from.

## How it reads a repo

The site runs on Cloudflare Pages. The functions in `functions/` talk to GitHub with one read-only
token. A function on the free plan gets 10 ms of CPU and 50 requests to other servers per call,
so the page builds a replay in small steps:

- `GET /api/replay/:owner/:name` returns the saved replay, or what's needed to build one. It also
  notes the repo's stars, forks, watchers and open issues, and its weekly npm downloads when the
  repo's own `package.json` names a public package that points back at it.
- `GET /api/history` reads 500 commits per call, as five pages of 100 asked for at once. GitHub's
  page cursors are the head commit and a count, so the page asks for every call at once too, and
  checks they join up. Histories over 5,000 commits are sampled instead (`GET /api/buckets`): 60
  slices of time, each with its commit count and a sample.
- `GET /api/trees` lists the files at up to 60 points in time. Big file lists are read in parts.
- `POST /api/replay` saves the finished replay to KV.

The server signs every step's answer and checks the signatures before saving, so a saved replay
can only contain data that came from GitHub.

Profiles are read the same way, one year per call:

- `GET /api/profile/:name` returns the saved profile when it's less than six hours old, or the person and
  the years to read.
- `GET /api/profile/:name/:year` reads one year: commits per repo per week, plus that year's pull
  requests, issues and reviews. Finished years can't change, so they're cached for a month.
- `GET /api/profile/:name/repos?list=…` reads what up to 12 of their busiest repos are made of (top
  folders, languages by size) in one query.
- `POST /api/profile` saves the signed pieces to KV.

Everything else reads saved replays and never calls GitHub:

- `GET /api/card/:owner/:name.svg` (`?theme=dark`, `?style=graph`): the animated README card. It
  reads only the small signed summaries (and, for the graph, the newest file list when it's small),
  so it stays inside the CPU limit for big projects. The graph is laid out by folder size rather
  than simulated, which keeps it to a few milliseconds. Options, in any mix:

  | Option | Values |
  | --- | --- |
  | `style` | `graph` (the ticker is the default) |
  | `theme` | `dark` |
  | `speed` | `slow` (18 s loop), `fast` (8 s), `still` (the finished card, no animation) |
  | `hide` | any of `title`, `count`, `milestones`, `labels`, `legend`, comma separated |
  | `bg` | `none`, to show the page's own colour |
  | `border` | `1` |
  | `year` | a year, on a person's card: that year only |

  Hiding the title and count together, the milestones or the key makes the card shorter rather than
  leaving a gap.
- `GET /api/og/:owner/:name.png`: the picture for link previews. Drawing an SVG with a full
  renderer took about 50 ms of CPU, so `server/raster.ts` draws the chart's shapes directly, sets
  text from pre-rendered Noto Sans glyphs (`server/glyphs.ts`, made by `scripts/glyphs.mjs`) and
  writes the PNG with a run-length encoder. Each picture is drawn once and then cached.
- `GET /api/card/:name.svg` (the same options): a person's card for their profile README,
  from their saved profile. When that copy is more than about a day old, the card reads the person
  again in the background (finished years come from the cache), so a profile card keeps up on its own.
- `GET /api/og/:name.png`: a person's picture for link previews, drawn like a repo's.
- `GET /api/og-race?a=owner/repo&b=owner/repo`: a race's picture for link previews, both projects'
  files on one chart.
- `/:name`: the app's page with that person's title and preview picture filled in.
- `GET /api/saved/:owner/:name`: the newest saved replay, which opens at once while the page checks
  GitHub for newer commits.
- `GET /api/cards`: the repos whose card was shown in the last month. Each night
  `.github/workflows/refresh-cards.yml` runs `scripts/refresh-cards.ts`, which opens each of them the
  way the page does, so the ones with new commits are rebuilt and saved.
- `/:owner/:name`: the app's page with that repo's title and preview picture filled in.

The page draws both views on a canvas (`src/lib/stage.ts`). Videos are made in the browser with
the same drawing: `src/lib/video.ts` draws each frame and
[Mediabunny](https://mediabunny.dev) encodes them as H.264 in an MP4 with WebCodecs.

## Limits

- Histories over 5,000 commits are sampled, so their per-period numbers are estimates. File counts
  always come from real snapshots.
- When GitHub lists only part of a huge file tree, the counts say so and are lower than the real ones.
- The first replay of a very big project (torvalds/linux) takes up to two minutes. After that it
  opens straight away.
- All visitors share one GitHub allowance. When it runs out, saved replays still open and new ones
  say when to try again.

## Running it locally

```
npm ci
npm run dev
```

Checks: `npm run check`, `npm test`, `npm run e2e`.

To try the API locally, put `GITHUB_TOKEN=...` (a fine-grained token with read access to public
repos) in `.dev.vars`, then run `npm run build` and `npx wrangler pages dev dist`.

## Deploying your own

Set `GITHUB_TOKEN` as a secret on the Pages project and bind a KV namespace as `REPLAYS`.
Without KV everything still works; replays just aren't saved.

## Licence

[MIT](LICENSE)
