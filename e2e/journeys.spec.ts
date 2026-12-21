import { expect, test, type Page } from '@playwright/test';
import { t, type MessageKey } from '../src/i18n';

// Relies only on the Ludilist games loaded by `pnpm db:seed`, as on CI, and on the invented ones of `linked-games.ts`.

test.describe('home page', () => {
  test('leads to the list of games', async ({ page }) => {
    await page.goto('/fr');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('fr', 'site.tagline'));
    await page.getByRole('link', { name: t('fr', 'home.allGames') }).click();
    await expect(page).toHaveURL('/fr/jeux');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('fr', 'games.title'));
  });

  test('should say when the data was last updated and where to report a mistake, in every language', async ({ page }) => {
    for (const locale of ['fr', 'en'] as const) {
      await page.goto(`/${locale}`);
      const footer = page.getByRole('contentinfo');
      // The seed has just been loaded, so the date is today's; only the words around it are checked.
      const [beforeDate] = t(locale, 'footer.updated').split('{date}');
      await expect(footer).toContainText(beforeDate!);
      await expect(footer.getByRole('link', { name: 'contact@ludilist.com' })).toHaveAttribute('href', 'mailto:contact@ludilist.com');
    }
  });
});

test.describe('list of games', () => {
  test('opens the game page of an entry', async ({ page }) => {
    await page.goto('/fr/jeux');
    const entry = page.getByRole('main').getByRole('listitem').getByRole('heading', { level: 3 }).first();
    // The heading also holds the year: the title is its first text node.
    const title = (await entry.evaluate((h) => h.firstChild?.textContent ?? '')).trim();
    await entry.click();
    await expect(page).toHaveURL(/\/fr\/jeux\/[^/]+$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  });
});

test.describe('search and criteria', () => {
  // On phones the criteria are folded under a toggle; wide screens show them open.
  const openCriteria = async (page: Page) => {
    const toggle = page.locator('summary', { hasText: t('fr', 'filters.criteria') });
    if (await toggle.isVisible()) await toggle.click();
  };

  test('finds a game by name from the home page, whatever the accents', async ({ page }) => {
    await page.goto('/fr');
    await page.getByRole('searchbox', { name: t('fr', 'search.title') }).fill('aventuriers');
    await page.getByRole('button', { name: t('fr', 'search.submit') }).click();
    await expect(page).toHaveURL('/fr/jeux?q=aventuriers');
    await expect(page.getByRole('main').getByRole('heading', { level: 3 }).first()).toContainText('Les Aventuriers du Rail');
  });

  test('keeps only the games playable at the chosen player count, on a page left out of search engines', async ({ page }) => {
    await page.goto('/fr/jeux');
    await openCriteria(page);
    await page
      .getByRole('group', { name: new RegExp(t('fr', 'game.players')) })
      .getByRole('radio', { name: '2', exact: true })
      .check();
    await page.getByRole('button', { name: t('fr', 'filters.apply') }).click();
    await expect(page).toHaveURL('/fr/jeux?players=2');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.getByRole('link', { name: t('fr', 'filters.remove', { label: t('fr', 'filters.chip.players', { n: 2 }) }) })).toBeVisible();
  });

  test('removes one criterion from its label above the results', async ({ page }) => {
    await page.goto('/fr/jeux?players=2&time=60');
    await page.getByRole('link', { name: t('fr', 'filters.remove', { label: t('fr', 'filters.chip.time', { n: 60 }) }) }).click();
    await expect(page).toHaveURL('/fr/jeux?players=2');
  });

  test('says when nothing matches, and clears the criteria', async ({ page }) => {
    await page.goto('/fr/jeux?q=zzzz');
    await expect(page.getByText(t('fr', 'filters.none'))).toBeVisible();
    await page
      .getByRole('main')
      .getByRole('link', { name: t('fr', 'filters.clear') })
      .last()
      .click();
    await expect(page).toHaveURL('/fr/jeux');
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  });

  test('reaches the open criteria with the keyboard on wide screens', async ({ page, isMobile }) => {
    test.skip(isMobile, 'phones fold the criteria behind their toggle');
    await page.goto('/fr/jeux');
    await page.getByRole('button', { name: t('fr', 'search.submit') }).focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('group', { name: new RegExp(t('fr', 'game.players')) }).getByRole('radio', { name: t('fr', 'filters.any') })).toBeFocused();
  });
});

test.describe('game page', () => {
  test('credits BoardGameGeek with its logo in the footer, and shows no BGG rating for a game BGG has not rated', async ({ page }) => {
    await page.goto('/fr/jeux/azul');
    const footer = page.getByRole('contentinfo');
    await expect(footer.getByRole('link', { name: 'BoardGameGeek' })).toHaveAttribute('href', 'https://boardgamegeek.com');
    await expect(footer.getByRole('img', { name: 'Powered by BGG' })).toBeVisible();
    await expect(page.getByRole('main')).not.toContainText(t('fr', 'game.bggRating'));
  });

  test('shows the rows of the record, without the rating rows while no rating site is imported', async ({ page }) => {
    await page.goto('/fr/jeux/azul');
    const record = page.getByRole('region', { name: t('fr', 'game.record') });
    const rows: MessageKey[] = ['game.players', 'game.duration', 'game.age'];
    await expect(record.getByRole('term')).toHaveText(rows.map((k) => t('fr', k)));
  });

  test('lists the sources of its values', async ({ page }) => {
    await page.goto('/fr/jeux/azul');
    await expect(page.getByRole('region', { name: t('fr', 'game.sources') }).getByRole('listitem')).not.toHaveCount(0);
  });

  test('shows the box right after the title, then the record and the summary, when read in order', async ({ page }) => {
    await page.goto('/fr/jeux/azul');
    const inOrder = await page.evaluate(() => {
      const blocks = ['h1', '#images-heading', '#record-heading', 'section[aria-label]'].map((selector) => document.querySelector(selector)!);
      return blocks.every((block, i) => i === 0 || Boolean(blocks[i - 1].compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING));
    });
    expect(inOrder).toBe(true);
  });
});

test.describe('designer and publisher pages', () => {
  test('a designer named on a game page has a page that lists the game', async ({ page }) => {
    await page.goto('/fr/jeux/azul');
    await page
      .getByRole('region', { name: t('fr', 'game.credits') })
      .getByRole('link', { name: 'Michael Kiesling' })
      .click();
    await expect(page).toHaveURL('/fr/auteurs/michael-kiesling');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Michael Kiesling');
    await expect(page.getByRole('main').getByRole('heading', { level: 3, name: /Azul/ })).toBeVisible();
  });

  test('keeps a page with a single game out of search engines, and offers one with several', async ({ page }) => {
    await page.goto('/fr/auteurs/michael-kiesling');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await page.goto('/fr/auteurs/antoine-bauza');
    await expect(page.locator('meta[name="robots"]')).toHaveCount(0);
  });

  test('links a designer to the people they worked with', async ({ page }) => {
    await page.goto('/fr/auteurs/antoine-bauza');
    await page.getByRole('link', { name: 'Bruno Cathala' }).click();
    await expect(page).toHaveURL('/fr/auteurs/bruno-cathala');
  });

  test('should send the former address of a renamed publisher to its page, which shows the former name', async ({ page, request }) => {
    const response = await request.get('/fr/editeurs/placeholder-former-name', { maxRedirects: 0 });
    expect(response.status()).toBe(301);

    await page.goto('/fr/editeurs/placeholder-former-name');
    await expect(page).toHaveURL('/fr/editeurs/days-of-wonder');
    await expect(page.getByRole('main')).toContainText(t('fr', 'credit.formerly'));
    await expect(page.getByRole('main')).toContainText('Placeholder Former Name');
  });

  test('lists the games of a publisher', async ({ page }) => {
    await page.goto('/en/publishers/days-of-wonder');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Days of Wonder');
    await expect(page.getByRole('main').getByRole('heading', { level: 3, name: /Ticket to Ride/ })).toBeVisible();
  });

  test('answers 404 for an unknown designer', async ({ page }) => {
    expect((await page.goto('/fr/auteurs/inconnu'))?.status()).toBe(404);
  });
});

test.describe('language switch', () => {
  test('opens the same game in English', async ({ page }) => {
    await page.goto('/fr/jeux/les-aventuriers-du-rail');
    await page
      .getByRole('list', { name: t('fr', 'nav.language') })
      .getByRole('link', { name: 'en' })
      .click();
    await expect(page).toHaveURL('/en/games/ticket-to-ride');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });
});

test.describe('skip link', () => {
  test('takes the keyboard to the main content', async ({ page }) => {
    await page.goto('/fr/jeux/azul');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: t('fr', 'nav.skipToContent') })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#contenu$/);
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.getElementById('contenu')!.contains(document.activeElement))).toBe(true);
  });
});

test.describe('legal notice', () => {
  test('tells rights holders how to have an image removed', async ({ page }) => {
    await page.goto('/fr/mentions-legales');
    await expect(page.getByRole('main')).toContainText(t('fr', 'legal.images.text'));
  });

  test('says who publishes the site and how to reach them, in every language', async ({ page }) => {
    for (const path of ['/fr/mentions-legales', '/en/legal']) {
      await page.goto(path);
      await expect(page.getByRole('main')).toContainText('contact@ludilist.com');
      await expect(page.getByRole('main')).toContainText('Cloudflare, Inc.');
    }
  });
});

test.describe('unknown game', () => {
  // A reader whose browser prefers English still gets the language of the address.
  test.use({ extraHTTPHeaders: { 'Accept-Language': 'en-US,en' } });

  test('answers 404 with the not-found page in the language of the address', async ({ page }) => {
    const response = await page.goto('/fr/jeux/inconnu');
    expect(response?.status()).toBe(404);
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(t('fr', 'notFound.title'));
  });
});

test.describe('page cache', () => {
  test('should keep pages for 30 days, then serve them while they are rendered again, tagged for a whole-site purge', async ({ request }) => {
    const response = await request.get('/fr/jeux');
    expect(response.headers()['cloudflare-cdn-cache-control']).toBe('public, max-age=2592000, stale-while-revalidate=2592000');
    expect(response.headers()['cache-tag']?.split(',')).toContain('pages');
  });

  test('should tag a game page and its designer page with the games they show, so that a data load purges only those', async ({ page, request }) => {
    const tagsOf = async (path: string) => (await request.get(path)).headers()['cache-tag']?.split(',') ?? [];
    await page.goto('/fr/jeux');
    const gamePath = (await page.locator('main a[href^="/fr/jeux/"]').first().getAttribute('href'))!;
    const gameTag = (await tagsOf(gamePath)).find((tag) => tag.startsWith('game:'))!;

    await page.goto(gamePath);
    const designerPath = (await page.locator('a[href^="/fr/auteurs/"]').first().getAttribute('href'))!;
    const designerTags = await tagsOf(designerPath);
    expect(designerTags).toContain(gameTag);
    expect(designerTags).toContainEqual(expect.stringMatching(/^person:\d+$/));
    expect(designerTags).not.toContain('games');
  });

  test('should carry its styles inside the page, so that a page cached before a deployment keeps them', async ({ page }) => {
    await page.goto('/fr/jeux/azul');
    await expect(page.locator('link[rel="stylesheet"]')).toHaveCount(0);
    const font = await page.locator('body').evaluate((body) => getComputedStyle(body).fontFamily);
    expect(font).toContain('Atkinson Hyperlegible Next');
  });

  test('should refuse to purge the cache without the secret', async ({ request }) => {
    expect((await request.post('/api/purge')).status()).toBe(401);
    expect((await request.post('/api/purge', { headers: { Authorization: 'Bearer guess' } })).status()).toBe(401);
  });
});

test.describe('series', () => {
  test('should present a series as one, with its games, each leading back to it, in every language', async ({ page }) => {
    for (const [locale, games] of [
      ['fr', '/fr/jeux'],
      ['en', '/en/games'],
    ] as const) {
      await page.goto(`${games}/journey-test`);
      const main = page.getByRole('main');
      await expect(main.getByText(t(locale, 'game.series'), { exact: true })).toBeVisible();
      const boxes = main.getByRole('region', { name: new RegExp(t(locale, 'game.boxes')) }).getByRole('heading', { level: 3 });
      await expect(boxes).toHaveText([/Journey Test Animals/, /Journey Test Myths/]);

      await boxes.first().click();
      await expect(page).toHaveURL(`${games}/journey-test-animals`);
      await expect(main.getByText(t(locale, 'game.fromSeries'))).toBeVisible();
      await main.getByRole('link', { name: 'Journey Test', exact: true }).click();
      await expect(page).toHaveURL(`${games}/journey-test`);
    }
  });
});

test.describe('series in the lists', () => {
  test('should label the series, and not its games', async ({ page }) => {
    await page.goto('/fr/jeux?q=journey+test');
    const label = page
      .getByRole('main')
      .getByRole('heading', { level: 3 })
      .filter({ has: page.getByText(t('fr', 'card.series'), { exact: true }) });
    await expect(label).toHaveText([/^\s*Journey Test\s*2018/]);
  });
});

test.describe('former address', () => {
  test('should lead for good to the page of the game', async ({ request }) => {
    const response = await request.get('/fr/jeux/journey-test-ancien', { maxRedirects: 0 });
    expect(response.status()).toBe(301);
    expect(response.headers().location).toContain('/fr/jeux/journey-test-myths');
  });
});

test.describe('header on narrow phones', () => {
  for (const width of [320, 360]) {
    for (const locale of ['fr', 'en'] as const) {
      test(`should keep the logo and the menu on one line at ${width} px in ${locale}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`/${locale}`);
        await page.evaluate(() => document.fonts.ready);
        const header = page.getByRole('banner');
        const logo = (await header.getByRole('link', { name: 'Ludilist' }).boundingBox())!;
        const menu = (await header.getByRole('navigation').boundingBox())!;
        expect(logo.height).toBeLessThan(40);
        expect(menu.y).toBeLessThan(logo.y + logo.height);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      });
    }
  }
});
