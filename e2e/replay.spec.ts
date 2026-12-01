import { expect, test, type Page } from '@playwright/test';
import { blocked, serveBuild, serveError, serveOlderSaved, serveProfile, serveSaved, serveShowcase, watchBlocked } from './mockApi';

const scrubber = (page: Page) => page.getByRole('slider', { name: 'Position in the replay' });

test('builds a replay, shows progress, then plays it', async ({ page }) => {
  await serveBuild(page, { slow: true });
  await page.goto('/');
  await page.getByLabel('GitHub link').fill('https://github.com/sveltejs/svelte');
  await page.getByRole('button', { name: 'Replay' }).click();
  await expect(page.getByRole('status')).toContainText(/Reading the history|Looking at the files/);
  await expect(page.getByRole('heading', { name: 'sveltejs/svelte' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect.poll(async () => Number(await scrubber(page).inputValue())).toBeGreaterThan(0);
  await expect(page.getByTestId('caption')).toHaveText('First commit');
  await expect(page.locator('.chart canvas')).toBeVisible();
  await expect(page.getByText('saved, so it opens straight away next time')).toBeVisible();
});

test('pausing stops it and the scrubber jumps to any point', async ({ page }) => {
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await page.getByRole('button', { name: 'Pause' }).click();
  const at = await scrubber(page).inputValue();
  await page.waitForTimeout(600);
  expect(await scrubber(page).inputValue()).toBe(at);

  await scrubber(page).fill('1000');
  await expect(page.getByTestId('count')).toHaveText('212 files');
  await expect(page.getByTestId('when')).toHaveText('in Nov 2026');
  await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible();
  await expect(page.locator('.rows li').first()).toContainText('src/');

  await scrubber(page).fill('0');
  await expect(page.getByTestId('count')).toHaveText('12 files');
  await expect(page.getByTestId('when')).toHaveText('in Nov 2016');
});

test('dragging across the chart moves through time', async ({ page }) => {
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  const chart = page.locator('.chart');
  const box = (await chart.boundingBox())!;
  await chart.dispatchEvent('pointerdown', { clientX: box.x + box.width - 4, clientY: box.y + box.height / 2, pointerId: 1, isPrimary: true });
  await expect(page.getByRole('button', { name: /Play/ })).toBeVisible();
  expect(Number(await scrubber(page).inputValue())).toBeGreaterThan(900);
});

test('people who ask for less motion get the finished chart, not an animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await expect(page.getByTestId('count')).toHaveText('212 files');
  await expect(page.getByRole('button', { name: 'Play again' })).toBeVisible();
});

test('a shared link opens the saved replay straight away', async ({ page }) => {
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await expect(page.getByRole('heading', { name: 'sveltejs/svelte' })).toBeVisible();
  await expect(page).toHaveTitle('sveltejs/svelte · repo-replay');
});

test('the numbers are also there as a table', async ({ page }) => {
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await page.getByText('Show as a table').click();
  const table = page.getByRole('table');
  await expect(table.getByRole('row')).toHaveCount(4);
  await expect(table.getByRole('row', { name: /2026/ })).toContainText('212');
});

test('copy link puts the replay address on the clipboard', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'clipboard permissions are a Chromium feature in Playwright');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByRole('button', { name: 'Link copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/sveltejs\/svelte$/);
});

test('copy puts the README line on the clipboard', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'clipboard permissions are a Chromium feature in Playwright');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain('/api/card/sveltejs/svelte.svg?theme=dark');
  expect(text).toContain('<picture>');
});

test('the README line follows the card style you pick', async ({ page }) => {
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  const line = page.locator('.snippet');
  await expect(line).toContainText('/api/card/sveltejs/svelte.svg?theme=dark');
  // people tap the picture or the name; the radio itself is drawn by the frame around the picture
  await page.getByText('the shape of it').click();
  await expect(page.getByRole('radio', { name: /Graph/ })).toBeChecked();
  await expect(line).toContainText('/api/card/sveltejs/svelte.svg?style=graph&amp;theme=dark');
  await page.getByText('numbers over time').click();
  await expect(line).not.toContainText('style=graph');
});

test('switching to the graph keeps playing from the same point', async ({ page }) => {
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await page.getByRole('button', { name: 'Pause' }).click();
  const scrub = page.getByRole('slider', { name: 'Position in the replay' });
  await scrub.fill('500');
  await page.getByRole('button', { name: 'Graph', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Graph', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await scrub.inputValue()).toBe('500');
  await expect(page.locator('.chart canvas')).toBeVisible();
});

test('back goes home and forward opens the replay again', async ({ page }) => {
  await serveSaved(page);
  await page.goto('/');
  await page.getByLabel('GitHub link').fill('sveltejs/svelte');
  await page.getByRole('button', { name: 'Replay' }).click();
  await expect(page.getByRole('heading', { name: 'sveltejs/svelte' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'See how any GitHub project grew.' })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('heading', { name: 'sveltejs/svelte' })).toBeVisible();
});

test('another repo goes back to the paste box', async ({ page }) => {
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await page.getByRole('link', { name: 'Another repo', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel('GitHub link')).toBeVisible();
});

for (const [name, status, body, text] of [
  ['a private or missing repo says so', 404, { error: 'not_found' }, 'This repo is private or doesn’t exist. repo-replay only works with public repos.'],
  ['an empty repo says there is nothing to replay yet', 422, { error: 'empty' }, 'nothing to replay yet'],
] as const) {
  test(name, async ({ page }) => {
    await serveError(page, status, body);
    await page.goto('/someone/thing');
    await expect(page.getByRole('alert')).toContainText(text);
    await expect(page.getByLabel('GitHub link')).toHaveValue('github.com/someone/thing');
  });
}

test('when GitHub is busy it says when to try again', async ({ page }) => {
  await serveError(page, 503, { error: 'busy', retryAt: Math.floor(Date.now() / 1000) + 1800 });
  await page.goto('/someone/busy');
  await expect(page.getByRole('alert')).toContainText(/Try this one again after \d{1,2}:\d{2}/);
  await expect(page.getByRole('alert')).toContainText('Replays already saved still open');
});

test('a lost connection says so', async ({ page }) => {
  await page.route('**/api/replay/*/*', (route) => route.abort('internetdisconnected'));
  await page.goto('/someone/offline');
  await expect(page.getByRole('alert')).toContainText('Couldn’t connect');
});

test('the replay fits the screen with no sideways scrolling', async ({ page }) => {
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await expect(page.locator('.chart canvas')).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('save video makes an MP4 of the replay', async ({ page }) => {
  test.setTimeout(180_000);
  await watchBlocked(page);
  await serveSaved(page);
  const res = await page.goto('/sveltejs/svelte');
  // the live site's security rules are on here too, so anything they would block shows up
  expect(res?.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  await page.getByRole('button', { name: 'Save video' }).click();
  await expect(page.getByText(/Making the video… \d+%/)).toBeVisible();
  const download = page.getByRole('link', { name: 'Download the video' });
  const share = page.getByRole('button', { name: 'Save or share the video' });
  await expect(download.or(share)).toBeVisible({ timeout: 170_000 });
  // ten years of history plays for 27 s, plus a second at the start and three at the end
  await expect(page.getByText(/MP4, [\d.]+ MB, 0:31 long/)).toBeVisible();
  const head = await page.evaluate(async () => {
    const a = document.querySelector<HTMLAnchorElement>('.video a[download]');
    if (!a) return null;
    const bytes = new Uint8Array(await (await fetch(a.href)).arrayBuffer());
    return { size: bytes.length, box: String.fromCharCode(...bytes.subarray(4, 8)), name: a.download };
  });
  expect(await blocked(page)).toEqual([]);
  if (head) {
    expect(head.box).toBe('ftyp');
    expect(head.size).toBeGreaterThan(20_000);
    expect(head.name).toBe('sveltejs-svelte-replay.mp4');
  }
});

test('making a video can be cancelled', async ({ page }) => {
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await page.getByRole('button', { name: 'Save video' }).click();
  await expect(page.getByText(/Making the video… [1-9]\d*%/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Save video' })).toBeVisible();
  // a cancelled video never turns up later
  await page.waitForTimeout(3000);
  await expect(page.getByText(/Making the video|Download the video|Save or share/)).toHaveCount(0);
});

test('a browser that can’t make videos says which can', async ({ page }) => {
  await page.addInitScript(() => {
    // @ts-expect-error pretend this browser has no video encoder
    delete window.VideoEncoder;
  });
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await page.getByRole('button', { name: 'Save video' }).click();
  await expect(page.getByText('This browser can’t make videos. Safari on an iPhone, or Chrome or Edge on a computer, can.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('a profile link replays what the person did, year by year', async ({ page }) => {
  const weeks = (n: number, every: number) => Array.from({ length: 52 }, (_, i) => (i % every === 0 ? n : 0));
  await serveProfile(page, 'ana', [
    { year: 2024, repos: [['ana/notes', weeks(3, 2)]] },
    { year: 2025, repos: [['ana/notes', weeks(1, 4)], ['acme/widget', weeks(5, 3)]], pullRequests: 6 },
    // the replay was read on 20 November 2026, so this year has 40 weeks of work so far
    { year: 2026, repos: [['acme/widget', weeks(2, 1).slice(0, 40)]] },
  ]);
  await page.goto('/');
  await page.getByLabel('GitHub link').fill('https://github.com/ana');
  await page.getByRole('button', { name: 'Replay' }).click();
  await expect(page).toHaveURL(/\/ana$/);
  await expect(page.getByRole('heading', { name: 'ana' })).toBeVisible();
  await expect(page.locator('.chart canvas')).toBeVisible();
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('slider', { name: 'Position in the replay' }).fill('1000');
  // 26 x 3 + 13 x 1 + 18 x 5 + 40 x 2
  await expect(page.getByTestId('count')).toHaveText('261 commits');
  await expect(page.locator('.rows li').first()).toContainText('widget');
  await expect(page.locator('.totals')).toContainText('6');
  // the list beside it adds up to the count at every point, not only at the end
  for (let i = 1; i <= 40; i++) {
    const at = String(Math.min(1000, i * 26 - 7));
    await page.getByRole('slider', { name: 'Position in the replay' }).fill(at);
    const count = Number(await page.getByTestId('count').getAttribute('data-value'));
    const listed = (await page.locator('.rows li .n').allInnerTexts()).reduce((s, n) => s + Number(n.replace(/\D/g, '')), 0);
    expect(listed, `at ${at}`).toBe(count);
  }
  await page.getByRole('button', { name: 'Graph', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Graph', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // and a line for their profile README, in the style they pick
  const line = page.locator('.snippet');
  await expect(line).toContainText('/api/card/ana.svg?theme=dark');
  await page.getByText('your repos').click();
  await expect(line).toContainText('/api/card/ana.svg?style=graph&amp;theme=dark');
});

test('a person’s year in review: pick a year, get its replay and recap, and a link that opens it', async ({ page }) => {
  const weeks = (n: number, every: number) => Array.from({ length: 52 }, (_, i) => (i % every === 0 ? n : 0));
  await serveProfile(page, 'ana', [
    { year: 2025, repos: [['ana/notes', weeks(1, 4)], ['acme/widget', weeks(5, 3)]] },
    { year: 2026, repos: [['acme/widget', weeks(2, 1).slice(0, 40)]] },
  ]);
  await watchBlocked(page);
  await page.goto('/ana');
  await expect(page.getByTestId('recap')).toHaveCount(0);
  // what the repos are written in, from the details of the busiest ones
  await expect(page.locator('.langs')).toContainText('TypeScript90%');
  await expect(page.locator('.langs')).toContainText('CSS10%');
  await page.getByRole('button', { name: '2025', exact: true }).click();
  await expect(page).toHaveURL(/\/ana\?year=2025$/);
  await expect(page.getByRole('button', { name: '2025', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const recap = page.getByTestId('recap');
  // 13 weeks of 1 to notes, 18 of 5 to widget
  await expect(recap).toContainText('In 2025: 103 commits to 2 repos');
  await expect(recap).toContainText('Top repo: widget, 90 commits');
  await page.getByRole('button', { name: 'Pause' }).click().catch(() => {});
  await page.getByRole('slider', { name: 'Position in the replay' }).fill('1000');
  await expect(page.getByTestId('count')).toHaveAttribute('data-value', '103');
  // the README line and the video are for that year too
  await expect(page.locator('.snippet')).toContainText('/api/card/ana.svg?theme=dark&amp;year=2025');
  // the link opens straight on the year
  await page.reload();
  await expect(page.getByTestId('recap')).toContainText('In 2025');
  await page.getByRole('button', { name: 'All years' }).click();
  await expect(page).toHaveURL(/\/ana$/);
  await expect(page.getByTestId('recap')).toHaveCount(0);
  expect(await blocked(page)).toEqual([]);
});

test('the home page takes a name straight to that person’s year', async ({ page }) => {
  const weeks = (n: number, every: number) => Array.from({ length: 52 }, (_, i) => (i % every === 0 ? n : 0));
  const year = new Date().getUTCMonth() === 0 ? new Date().getUTCFullYear() - 1 : new Date().getUTCFullYear();
  await serveProfile(page, 'ana', [
    { year: year - 1, repos: [['ana/notes', weeks(1, 4)]] },
    { year, repos: [['acme/widget', weeks(2, 1).slice(0, 40)]] },
  ]);
  await page.goto('/');
  const box = page.getByLabel(`Your ${year} on GitHub`);
  await box.fill('not a name!');
  await page.getByRole('button', { name: `See my ${year}` }).click();
  await expect(page.getByRole('alert')).toContainText('isn’t a GitHub name');
  await box.fill('@ana');
  await page.getByRole('button', { name: `See my ${year}` }).click();
  await expect(page).toHaveURL(new RegExp(`/ana\\?year=${year}$`));
  await expect(page.getByTestId('recap')).toContainText(String(year));
});

test('save video makes an MP4 of a person’s replay too', async ({ page }) => {
  test.setTimeout(180_000);
  const weeks = (n: number, every: number) => Array.from({ length: 52 }, (_, i) => (i % every === 0 ? n : 0));
  await watchBlocked(page);
  await serveProfile(page, 'ana', [
    { year: 2025, repos: [['ana/notes', weeks(1, 4)], ['acme/widget', weeks(5, 3)]] },
    { year: 2026, repos: [['acme/widget', weeks(2, 1).slice(0, 40)]] },
  ]);
  await page.goto('/ana?year=2026');
  // a tall one, for Reels and TikTok, ending on the year's recap
  await page.getByRole('radio', { name: 'Tall', exact: true }).check();
  await page.getByRole('button', { name: 'Save video' }).click();
  await expect(page.getByText(/Making the video… \d+%/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download the video' }).or(page.getByRole('button', { name: 'Save or share the video' }))).toBeVisible({ timeout: 170_000 });
  const head = await page.evaluate(async () => {
    const a = document.querySelector<HTMLAnchorElement>('.video a[download]');
    if (!a) return null;
    const bytes = new Uint8Array(await (await fetch(a.href)).arrayBuffer());
    return { size: bytes.length, box: String.fromCharCode(...bytes.subarray(4, 8)), name: a.download };
  });
  expect(await blocked(page)).toEqual([]);
  if (head) {
    expect(head.box).toBe('ftyp');
    expect(head.name).toBe('ana-2026-tall.mp4');
  }
  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByRole('button', { name: 'Save video' })).toBeVisible();
});

test('the replay can show sizes, play faster and be worked from the keyboard', async ({ page }) => {
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('slider', { name: 'Position in the replay' }).fill('1000');
  const count = page.getByTestId('count');
  await expect(count).toContainText('files');
  await page.getByRole('button', { name: 'Size', exact: true }).click();
  await expect(count).toContainText(/\d+(\.\d)? (KB|MB|GB) of files/);
  await expect(page.locator('.rows .n').first()).toContainText(/(KB|MB|B)$/);
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  await expect(count).toContainText('files');
  // twice as fast: two seconds of playing cover what four would
  await page.getByRole('button', { name: '2× speed' }).click();
  await page.getByRole('slider', { name: 'Position in the replay' }).fill('0');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.waitForTimeout(2000);
  await page.keyboard.press('Space');
  const at = Number(await page.getByRole('slider', { name: 'Position in the replay' }).inputValue());
  // 31 s long: 2 s at 2× is about 4/31 of the way, well past what 1× would reach
  expect(at).toBeGreaterThan(90);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('slider', { name: 'Position in the replay' })).toHaveValue(String(Math.min(1000, at + 50)));
  await page.getByRole('button', { name: 'Milestones' }).click();
  await expect(page.getByRole('button', { name: 'Milestones' })).toHaveAttribute('aria-pressed', 'false');
});

test('famous projects can be browsed, filtered and opened', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'browse famous projects' }).click();
  await expect(page).toHaveURL(/\/explore$/);
  await expect(page.getByRole('heading', { name: 'Famous projects, replayed' })).toBeVisible();
  const tiles = page.locator('.grid li');
  const all = await tiles.count();
  expect(all).toBeGreaterThan(20);
  await page.getByRole('button', { name: 'AI', exact: true }).click();
  await expect(tiles).toHaveCount(4);
  // the cards wait as still pictures; the graph style swaps every one of them
  await expect(tiles.first().locator('img')).toHaveAttribute('src', /speed=still/);
  await page.getByRole('button', { name: 'Graph', exact: true }).click();
  await expect(tiles.first().locator('img')).toHaveAttribute('src', /style=graph/);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(tiles).toHaveCount(all);
  await page.getByRole('link', { name: /react\/react/ }).click();
  await expect(page).toHaveURL(/\/react\/react$/);
  // back returns to the list
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Famous projects, replayed' })).toBeVisible();
});

test('pointing at the graph picks a dot, and the graph doesn’t move the playhead', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop-chromium', 'pointing needs a mouse');
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('slider', { name: 'Position in the replay' }).fill('1000');
  await page.getByRole('button', { name: 'Graph', exact: true }).click();
  const canvas = page.locator('.chart canvas');
  await canvas.scrollIntoViewIfNeeded();
  await page.waitForTimeout(2500);
  const b = (await canvas.boundingBox())!;
  let picked = '';
  for (let fy = 0.05; fy < 0.8 && !picked; fy += 0.03) {
    for (let fx = 0.2; fx < 0.8 && !picked; fx += 0.03) {
      await page.mouse.move(b.x + b.width * fx, b.y + b.height * fy);
      await page.waitForTimeout(40);
      picked = (await canvas.getAttribute('data-picked')) ?? '';
    }
  }
  expect(picked).not.toBe('');
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.getByRole('slider', { name: 'Position in the replay' })).toHaveValue('1000');
  await page.mouse.move(b.x + b.width / 2, b.y + b.height + 200);
  await expect(canvas).toHaveAttribute('data-picked', '');
});

test('two repos can be raced, by date or from their first commits, and the link keeps the pair', async ({ page }) => {
  await serveSaved(page);
  await serveSaved(page, 'acme', 'widget', { sampled: true });
  await page.goto('/');
  await page.getByRole('link', { name: 'race two repos' }).click();
  await expect(page).toHaveURL(/\/compare$/);
  await page.getByLabel('First repo').fill('sveltejs/svelte');
  await page.getByLabel('Second repo').fill('not a repo');
  await page.getByRole('button', { name: 'Race', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Give two GitHub repos');
  await page.getByLabel('Second repo').fill('https://github.com/acme/widget');
  await page.getByRole('button', { name: 'Race', exact: true }).click();
  await expect(page).toHaveURL(/\/compare\?a=sveltejs\/svelte&b=acme\/widget$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('svelte vs widget');
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('slider', { name: 'Position in the race' }).fill('1000');
  await expect(page.getByTestId('count-a')).toContainText('files');
  await page.getByRole('button', { name: 'Commits', exact: true }).click();
  await expect(page.getByTestId('count-a')).toContainText('commits');
  // switching what is measured keeps the place in the race
  await expect(page.getByRole('slider', { name: 'Position in the race' })).toHaveValue('1000');
  await page.getByRole('button', { name: 'Same start' }).click();
  await expect(page.getByRole('slider', { name: 'Position in the race' })).toHaveValue('1000');
  await expect(page.locator('.facts')).toContainText('First commit');
  // the link opens the same race
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('svelte vs widget');
});

test('a race can be saved as a video', async ({ page }) => {
  test.setTimeout(180_000);
  await watchBlocked(page);
  await serveSaved(page);
  await serveSaved(page, 'acme', 'widget', { sampled: true });
  await page.goto('/compare?a=sveltejs/svelte&b=acme/widget');
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('radio', { name: 'Tall', exact: true }).check();
  await page.getByRole('button', { name: 'Save video' }).click();
  await expect(page.getByRole('link', { name: 'Download the video' }).or(page.getByRole('button', { name: 'Save or share the video' }))).toBeVisible({ timeout: 170_000 });
  const head = await page.evaluate(async () => {
    const a = document.querySelector<HTMLAnchorElement>('.video a[download]');
    if (!a) return null;
    const bytes = new Uint8Array(await (await fetch(a.href)).arrayBuffer());
    return { box: String.fromCharCode(...bytes.subarray(4, 8)), name: a.download };
  });
  expect(await blocked(page)).toEqual([]);
  if (head) expect(head).toEqual({ box: 'ftyp', name: 'svelte-vs-widget-tall.mp4' });
});

test('a replay and a race can be saved as a GIF that loops', async ({ page }) => {
  test.setTimeout(180_000);
  await watchBlocked(page);
  await serveSaved(page);
  await serveSaved(page, 'acme', 'widget', { sampled: true });
  const gifHead = () => page.evaluate(async () => {
    const a = document.querySelector<HTMLAnchorElement>('.video a[download]');
    if (!a) return null;
    const bytes = new Uint8Array(await (await fetch(a.href)).arrayBuffer());
    // a GIF that loops carries the NETSCAPE2.0 block
    return { magic: String.fromCharCode(...bytes.subarray(0, 6)), loops: new TextDecoder().decode(bytes.subarray(0, 2000)).includes('NETSCAPE2.0'), name: a.download };
  });
  for (const [path, name] of [['/sveltejs/svelte', 'sveltejs-svelte-replay.gif'], ['/compare?a=sveltejs/svelte&b=acme/widget', 'svelte-vs-widget.gif']]) {
    await page.goto(path);
    await page.getByRole('radio', { name: 'GIF', exact: true }).check();
    await expect(page.getByText('A short loop that plays anywhere a picture does')).toBeVisible();
    await page.getByRole('button', { name: 'Save GIF' }).click();
    await expect(page.getByText(/Making the GIF… \d+%/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download the GIF' }).or(page.getByRole('button', { name: 'Save or share the GIF' }))).toBeVisible({ timeout: 170_000 });
    // squeezed into 12 s, plus a second at the start and three at the end
    await expect(page.getByText(/GIF, [\d.]+ MB, 0:16 long/)).toBeVisible();
    const head = await gifHead();
    if (head) expect(head).toEqual({ magic: 'GIF89a', loops: true, name });
  }
  expect(await blocked(page)).toEqual([]);
});

test('a saved replay opens at once while the newest commits are read, then waits for a tap', async ({ page }) => {
  await serveOlderSaved(page);
  await serveBuild(page, { slow: true });
  await page.goto('/sveltejs/svelte');
  // the older copy is up before the build is done
  await expect(page.locator('.meta')).toContainText('to Oct 2025');
  await expect(page.getByRole('status').filter({ hasText: /Checking GitHub|Catching up/ })).toBeVisible();
  await expect(page.getByText('Newer commits are in, up to Nov 2026.')).toBeVisible({ timeout: 15_000 });
  // still showing the one being watched until asked
  await expect(page.locator('.meta')).toContainText('to Oct 2025');
  await page.getByRole('button', { name: 'Show them' }).click();
  await expect(page.locator('.meta')).toContainText('to Nov 2026');
  await expect(page.getByText('Newer commits are in')).toHaveCount(0);
});

test('a saved replay that is already up to date just plays', async ({ page }) => {
  await serveSaved(page);
  // the same copy from both: nothing newer to catch up with
  await serveShowcase(page);
  await page.goto('/sveltejs/svelte');
  await expect(page.locator('.meta')).toContainText('to Nov 2026');
  await page.waitForTimeout(1200);
  await expect(page.locator('.update')).toHaveCount(0);
});

test('the card maker changes the card and the README line together', async ({ page }) => {
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  const line = page.locator('.snippet');
  const preview = page.locator('.style img').first();
  await page.getByText('Change how it looks').click();
  await page.getByRole('radio', { name: 'Still' }).check({ force: true });
  await page.getByRole('checkbox', { name: 'Key' }).uncheck({ force: true });
  await page.getByRole('checkbox', { name: 'Border' }).check({ force: true });
  await page.getByRole('radio', { name: '600 px' }).check({ force: true });
  await expect(line).toContainText('/api/card/sveltejs/svelte.svg?theme=dark&amp;speed=still&amp;hide=legend&amp;border=1');
  await expect(line).toContainText('width="600"');
  // the picture above shows what the line will show
  await expect(preview).toHaveAttribute('src', /speed=still&hide=legend&border=1$/);
  // milestones only exist on the ticker, so the graph doesn't offer to hide them
  await expect(page.getByRole('checkbox', { name: 'Milestones' })).toBeVisible();
  await page.getByText('the shape of it').click();
  await expect(page.getByRole('checkbox', { name: 'Milestones' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to the usual look' }).click();
  await expect(line).toContainText('/api/card/sveltejs/svelte.svg?style=graph&amp;theme=dark"');
  await expect(line).not.toContainText('width=');
});

test('the ending sums up the project, and leaves out people when the history was only sampled', async ({ page }) => {
  await serveSaved(page);
  await page.goto('/sveltejs/svelte');
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('slider', { name: 'Position in the replay' }).fill('1000');
  const ending = page.locator('.ending');
  await expect(ending).toContainText('svelte in 10 years');
  await expect(ending.locator('dt')).toHaveText(['commits', 'people', 'files', 'stars']);
  await expect(ending.locator('dd').first()).toHaveText('4');

  await page.unrouteAll();
  await serveSaved(page, 'big', 'kernel', { sampled: true });
  await page.goto('/big/kernel');
  await page.getByRole('button', { name: 'Pause' }).click();
  await page.getByRole('slider', { name: 'Position in the replay' }).fill('1000');
  await expect(page.locator('.ending dt')).toHaveText(['commits', 'files', 'stars']);
});

test('the table leaves out new people when the history was only sampled', async ({ page }) => {
  await serveSaved(page, 'big', 'kernel', { sampled: true });
  await page.goto('/big/kernel');
  await page.getByText('Show as a table').click();
  await expect(page.getByRole('columnheader')).toHaveText(['Year', 'Commits', 'Files']);
});
