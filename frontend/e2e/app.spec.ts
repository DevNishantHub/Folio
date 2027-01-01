import { expect, test, type Page } from '@playwright/test';

// The API is mocked, so these cover the frontend only and need no Google account.
function tinyPdf(text: string, pages = 1) {
  const stream = `BT /F1 24 Tf 40 700 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${Array(pages).fill('3 0 R').map((ref, i) => (i ? `${5 + i} 0 R` : ref)).join(' ')}] /Count ${pages} >>`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  for (let i = 1; i < pages; i++) objects.push(objects[2]);
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  return Buffer.from(`${out}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
}

const user = { id: 'u1', email: 'a@b.c', displayName: 'Ann', avatarUrl: '', driveConnected: true, csrfToken: 't' };
const book = {
  id: 'b1', title: 'Test Book', author: '', folderPath: '/', hasCover: true, currentPage: 1,
  percentage: 0, pageCount: 1, subject: '', description: '', originalFilename: 't.pdf', fileSize: 1,
};

async function mockApi(page: Page) {
  let signedIn = true;
  const highlights: unknown[] = [];
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === '/api/auth/me') return signedIn ? json(user) : json({ error: 'unauthorized' }, 401);
    if (path === '/api/auth/logout') {
      signedIn = false;
      return json({ ok: true });
    }
    if (path.endsWith('/content')) return route.fulfill({ contentType: 'application/pdf', body: tinyPdf('Hello Folio') });
    if (path.endsWith('/highlights')) {
      if (method === 'POST') highlights.push({ id: 'h1', note: '', ...route.request().postDataJSON() });
      return json({ highlights });
    }
    if (path.endsWith('/progress')) return json({ currentPage: 1, percentage: 0 });
    if (path === '/api/books/b1') return json(book);
    return json({ books: [], total: 0, folders: [], collections: [], bookmarks: [], notes: [] });
  });
}

test('signed out visitors see login and can read the privacy page', async ({ page }) => {
  await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: {} }));
  await page.goto('/');
  await expect(page).toHaveURL(/\/login/);
  await page.getByRole('link', { name: 'Privacy' }).click();
  await expect(page.getByRole('heading', { name: 'Privacy' })).toBeVisible();
});

test('sign out returns to login', async ({ page }) => {
  await mockApi(page);
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Sign Out' }).click();
  await expect(page).toHaveURL(/\/login/);
});

test('reader searches, highlights and saves for offline', async ({ page }) => {
  await mockApi(page);
  await page.goto('/read/b1');
  await expect(page.locator('.textLayer')).toContainText('Hello Folio');

  await page.locator('.textLayer span').first().selectText();
  await page.getByRole('button', { name: 'Highlight', exact: true }).click();
  await expect(page.locator('[data-pdf-page] .pointer-events-none.absolute')).not.toHaveCount(0);

  await page.keyboard.press('t');
  await page.getByRole('tab', { name: /Find/ }).click();
  await page.getByLabel('Search this book').fill('folio');
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await expect(page.getByText('Found on 1 page')).toBeVisible();

  await page.getByRole('button', { name: 'Save for offline' }).click();
  await expect(page.getByRole('button', { name: 'Remove offline copy' })).toBeVisible();
});

test('a saved book opens without a connection', async ({ page, context }) => {
  await mockApi(page);
  await page.goto('/read/b1');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect(page.locator('.textLayer')).toContainText('Hello Folio');
  await page.keyboard.press('t');
  await page.getByRole('button', { name: 'Save for offline' }).click();
  await expect(page.getByRole('button', { name: 'Remove offline copy' })).toBeVisible();

  await page.unroute('**/api/**');
  await page.route('**/api/**', (route) => route.abort('internetdisconnected'));
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('.textLayer')).toContainText('Hello Folio');
});

test('a returning user sees the app before the server answers', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Choose your Google Drive folder/ })).toBeVisible();

  await page.unroute('**/api/**');
  await page.route('**/api/**', () => new Promise(() => undefined));
  await page.reload();
  await expect(page.getByRole('navigation').first()).toBeAttached();
  await expect(page.getByRole('heading', { name: /Choose your Google Drive folder/ })).toBeVisible();
});

test('an expired session still ends up on login', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Choose your Google Drive folder/ })).toBeVisible();

  await page.unroute('**/api/**');
  await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: {} }));
  await page.reload();
  await expect(page).toHaveURL(/\/login/);
});

test('the next page is drawn before the reader turns to it', async ({ page }) => {
  await mockApi(page);
  await page.route('**/content', (route) =>
    route.fulfill({ contentType: 'application/pdf', body: tinyPdf('Hello Folio', 5) })
  );
  await page.goto('/read/b1');
  const next = page.locator('[data-pdf-page="2"] canvas');
  await expect(next).toHaveCSS('opacity', '1');
  await expect(next).toBeHidden();
  await page.keyboard.press('ArrowRight');
  await expect(next).toBeVisible();
});
