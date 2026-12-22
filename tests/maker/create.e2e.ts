/** The product's acceptance checks, with the AI provider's replies faked. */
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const KEY = 'fake-key'; // Short, so the secret scan doesn't take it for a real one.
const file = (name: string) => `tests/maker/fixtures/${name}`;
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

const policyReply = {
  name: 'Returns policy',
  description: 'How customers return orders',
  entities: [
    { name: 'Customer', description: 'Someone who buys', source: 'A customer may return an order within 30 days of delivery.', properties: [] },
    { name: 'Order', description: 'A purchase', source: 'Every order contains one or more products.', properties: [{ name: 'deliveryDate', type: 'date', source: 'within 30 days of delivery' }] },
    { name: 'Product', source: 'Each product has a name and a price in pounds.', properties: [{ name: 'price', type: 'decimal', unit: 'GBP', source: 'a price in pounds' }, { name: 'warranty', type: 'string', source: 'Warranty is two years' }] },
  ],
  relationships: [
    { name: 'places', from: 'Customer', to: 'Order', cardinality: 'one-to-many', source: '' },
    { name: 'contains', from: 'Order', to: 'Product', cardinality: 'many-to-many', source: 'Every order contains one or more products.' },
    { name: 'uses', from: 'Customer', to: 'Voucher' },
  ],
};
const shopReply = {
  name: 'Shop',
  entities: [
    { name: 'Customer', source: 'Customers', properties: [{ name: 'customer_id', type: 'string', isIdentifier: true, source: 'Customers > customer_id' }] },
    { name: 'Order', source: 'Orders', properties: [{ name: 'order_id', type: 'string', isIdentifier: true, source: 'Orders > order_id' }] },
    { name: 'Product', source: 'Products', properties: [{ name: 'product_id', type: 'string', isIdentifier: true, source: 'Products > product_id' }] },
  ],
  relationships: [
    { name: 'places', from: 'Customer', to: 'Order', cardinality: 'one-to-many', source: 'Orders > customer_id' },
    { name: 'contains', from: 'Order', to: 'Product', cardinality: 'many-to-many', source: 'Orders > product_id' },
  ],
};

/** Fakes Claude and returns the request bodies it was sent. */
async function fakeClaude(page: Page, reply: object): Promise<string[]> {
  const sent: string[] = [];
  await page.route('https://api.anthropic.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (request.headers()['x-api-key'] !== KEY) {
      return route.fulfill({ status: 401, headers: cors, json: { error: { type: 'authentication_error', message: 'invalid x-api-key' } } });
    }
    if (request.url().includes('/v1/models')) {
      return route.fulfill({ headers: cors, json: { data: [{ id: 'claude-test-opus', display_name: 'Claude Test', max_input_tokens: 200000, max_tokens: 64000 }] } });
    }
    sent.push(request.postData() ?? '');
    const events = [
      { type: 'content_block_delta', delta: { type: 'text_delta', text: JSON.stringify(reply) } },
      { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
    ];
    return route.fulfill({ headers: { ...cors, 'content-type': 'text/event-stream' }, body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') });
  });
  return sent;
}

async function connect(page: Page) {
  await page.goto('/');
  await page.getByLabel('Claude API key').fill(KEY);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByLabel('Model')).toHaveValue('claude-test-opus');
  await page.getByRole('button', { name: 'Continue' }).click();
}

const upload = (page: Page, name: string) => page.locator('input[type=file]').setInputFiles(file(name));

async function openInDesigner(page: Page, name: string) {
  await upload(page, name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Create ontology' }).click();
  await page.getByRole('button', { name: 'Open in designer' }).click();
  await expect(page.locator('.designer-page')).toBeVisible();
}

const entityHeaders = (page: Page) => page.locator('.designer-entity-header');

for (const name of ['returns-policy.pdf', 'returns-policy.docx']) {
  test(`${name} becomes a graph that can be edited, exported and opened again`, async ({ page }) => {
    const sent = await fakeClaude(page, policyReply);
    await connect(page);
    await upload(page, name);
    await page.getByRole('button', { name: 'Continue' }).click();
    expect(sent).toHaveLength(0); // Nothing leaves before the user agrees.
    await expect(page.getByText('will be sent to Anthropic')).toBeVisible();
    await page.getByRole('button', { name: 'Create ontology' }).click();

    await expect(page.getByRole('heading', { name: 'Check what the AI found' })).toBeVisible();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('A refund is paid to the customer');
    await expect(page.getByText('3 entities, 6 properties, 2 relationships')).toBeVisible();
    await page.getByText('1 thing was adjusted').click();
    await expect(page.getByText('“Voucher” isn’t in the entity list')).toBeVisible();
    await page.getByRole('checkbox', { name: 'warranty' }).uncheck();

    await page.getByRole('button', { name: 'Open in designer' }).click();
    await expect(entityHeaders(page)).toHaveCount(3);
    await expect(page.getByText('Your work isn’t saved automatically.')).toBeVisible();
    await expect(page.getByText('Complete RDF mode')).toHaveCount(0);

    // Add, rename and delete.
    await page.getByTitle('Add entity type').click();
    await expect(entityHeaders(page)).toHaveCount(4);
    await page.getByPlaceholder('Entity name').fill('Refund');
    await expect(entityHeaders(page).filter({ hasText: 'Refund' })).toBeVisible();
    await entityHeaders(page).filter({ hasText: 'Product' }).getByTitle('Delete entity').click();
    await expect(entityHeaders(page)).toHaveCount(3);

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export RDF' }).click();
    const rdf = await readFile(await (await download).path(), 'utf8');
    expect(rdf).toContain('Refund');
    expect(rdf).not.toContain('warranty');

    await page.goto('/#/');
    await page.evaluate(() => localStorage.setItem('ontology-quest-tour-dismissed', 'true'));
    await page.reload();
    await page.getByRole('button', { name: 'Import / Export' }).click();
    await page.locator('input[type="file"]').setInputFiles({ name: 'again.rdf', mimeType: 'application/rdf+xml', buffer: Buffer.from(rdf) });
    await expect(page.getByText('Ontology loaded successfully!')).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Designer' }).click();
    await expect(entityHeaders(page)).toHaveText([/Refund/, /Customer/, /Order/]);
  });
}

test('a workbook with three sheets becomes three linked entities', async ({ page }) => {
  const sent = await fakeClaude(page, shopReply);
  await connect(page);
  await openInDesigner(page, 'shop.xlsx');
  expect(sent[0]).toContain('Columns: customer_id | name | joined');
  expect(sent[0]).toContain('C1 | Ann | 2025-01-02');
  await expect(entityHeaders(page)).toHaveCount(3);
  await page.getByRole('link', { name: 'Back to review' }).click();
  await expect(page.getByText('3 entities, 3 properties, 2 relationships')).toBeVisible();
  await page.getByRole('checkbox', { name: /^Order/ }).first().uncheck();
  await expect(page.getByText('2 entities, 2 properties, 0 relationships')).toBeVisible();
});

test('a new result never replaces designer edits without asking', async ({ page }) => {
  await fakeClaude(page, shopReply);
  await connect(page);
  await openInDesigner(page, 'shop.xlsx');
  await page.getByTitle('Add entity type').click();
  await expect(entityHeaders(page)).toHaveCount(4);
  await page.getByRole('link', { name: 'Back to review' }).click();

  const questions: string[] = [];
  let accept = true;
  page.on('dialog', (dialog) => {
    questions.push(dialog.message());
    void (accept ? dialog.accept() : dialog.dismiss());
  });
  await page.getByRole('button', { name: /^Discard/ }).click();
  await page.getByRole('button', { name: 'Create ontology' }).click();
  accept = false;
  await page.getByRole('button', { name: 'Open in designer' }).click();
  await expect.poll(() => questions.at(-1)).toContain('replaces the ontology you edited');
  await expect(page.getByRole('heading', { name: 'Check what the AI found' })).toBeVisible();
  accept = true;
  await page.getByRole('button', { name: 'Open in designer' }).click();
  await expect(entityHeaders(page)).toHaveCount(3);
});

test('a Japanese PDF without its own character map is read', async ({ page }) => {
  const sent = await fakeClaude(page, shopReply);
  await connect(page);
  await openInDesigner(page, 'japanese.pdf');
  expect(sent[0]).toContain('顧客は注文を行う');
});

test('files that can’t be read each get a clear message', async ({ page }) => {
  await fakeClaude(page, policyReply);
  await connect(page);
  const alert = page.getByRole('alert');
  await upload(page, 'scanned.pdf');
  await expect(alert).toContainText('looks like a scan');
  await page.getByRole('button', { name: 'Remove' }).click();
  await upload(page, 'locked.pdf');
  await expect(alert).toContainText('password-protected');
  await page.locator('input[type=file]').setInputFiles({ name: 'big.txt', mimeType: 'text/plain', buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 'a') });
  await expect(alert).toContainText('The limit is 10 MB');
  await page.locator('input[type=file]').setInputFiles({ name: 'long.txt', mimeType: 'text/plain', buffer: Buffer.alloc(150_010, 'a') });
  await expect(alert).toContainText('10 characters over the limit');
  await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0);
});

test('long PDFs and big workbooks ask which parts to read', async ({ page }) => {
  await fakeClaude(page, policyReply);
  await connect(page);
  await upload(page, 'sixty-pages.pdf');
  const range = page.getByLabel(/Which pages/);
  await range.fill('1-60');
  await expect(page.getByText('That’s 60 pages. Choose up to 50.')).toBeVisible();
  await range.fill('1-2, 60');
  await page.getByRole('button', { name: 'Read these pages' }).click();
  await expect(page.getByText(/of 150,000 characters/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible();

  await page.getByRole('button', { name: 'Remove' }).click();
  await upload(page, 'twelve-sheets.xlsx');
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(10);
  await page.getByRole('checkbox', { name: 'Sheet 12' }).check();
  await expect(page.getByText('That’s 11 sheets. Choose up to 10.')).toBeVisible();
});

test('a wrong key is explained, keeps the document, and is never stored', async ({ page }) => {
  await fakeClaude(page, policyReply);
  await connect(page);
  await upload(page, 'returns-policy.pdf');
  await page.getByRole('button', { name: 'Continue' }).click();

  await page.getByRole('button', { name: 'Change: Connect your AI' }).click();
  await page.getByLabel('Claude API key').fill('wrong');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('didn’t accept this API key');
  await page.getByLabel('Claude API key').fill(KEY);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('returns-policy.pdf')).toBeVisible();

  const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href]));
  expect(stored).not.toContain(KEY);
  await page.reload();
  await expect(page.getByLabel('Claude API key')).toHaveValue('');
});

test('a failed request keeps the document loaded', async ({ page }) => {
  await fakeClaude(page, policyReply);
  await connect(page);
  await upload(page, 'returns-policy.pdf');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.route('https://api.anthropic.com/v1/messages', (route) =>
    route.fulfill({ status: 400, headers: cors, json: { error: { message: 'Your credit balance is too low' } } }));
  await page.getByRole('button', { name: 'Create ontology' }).click();
  await expect(page.getByRole('alert')).toContainText('no credit left');
  await expect(page.getByRole('button', { name: 'Try again' })).toBeEnabled();
});

test('the Playground, its catalogue and lessons still work, with no policy violations', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (message) => { if (/Content.Security.Policy/i.test(message.text())) violations.push(message.text()); });
  await page.addInitScript(() => localStorage.setItem('ontology-quest-tour-dismissed', 'true'));
  await page.goto('/#/');
  await expect(page.locator('.graph-container')).toBeVisible();
  await page.goto('/#/catalogue/official/cosmic-coffee');
  await expect(page.locator('.header-context')).toHaveText(/coffee/i);
  await page.goto('/#/learn');
  await expect(page.getByRole('heading').first()).toBeVisible();
  await page.goto('/#/designer/official/cosmic-coffee');
  await expect(entityHeaders(page).first()).toBeVisible();
  await expect(page.getByText('Your work isn’t saved automatically.')).toHaveCount(0);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Turn a document into an ontology you can edit');
  expect(violations).toEqual([]);
});
