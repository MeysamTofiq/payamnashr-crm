import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Page } from 'playwright-core';
import { withTestMongo } from '../tests/helpers/mongo-host.mjs';
import { seedInstallation } from '../src/runtime/settings';
import { IdentityService } from '../src/identity/service';
import { loadIdentityConfig } from '../src/identity/config';
import { MetadataService } from '../src/metadata/service';
import { RecordService } from '../src/records/service';
import { moduleSchema } from '../src/metadata/schema';
import { fixtureWorkbook } from '../tests/helpers/excel-poc.mjs';
import { CatalogService } from '../src/catalog/service';
import { ImportService } from '../src/imports/service';

async function availablePort(): Promise<number> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

async function waitForImportState(page: Page, id: string, expected: string) {
  const deadline = Date.now() + 30000;
  let state = '';
  while (Date.now() < deadline) {
    const response = await page.request.get(new URL(`/api/v1/imports/${id}`, page.url()).href);
    assert.equal(response.status(), 200);
    state = ((await response.json()) as { state: string }).state;
    if (state === expected) return;
    await delay(200);
  }
  throw new Error(`Import expected ${expected}; last state: ${state}`);
}

async function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null) return;
  const exit = once(child, 'exit');
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 8000);
  timer.unref();
  try { await exit; } finally { clearTimeout(timer); }
}

async function withWeb(environment: Record<string, string>, action: (url: string) => Promise<void>) {
  const port = await availablePort();
  const binary = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
  const child = spawn(process.execPath, [binary, 'start', '-p', String(port), '-H', '127.0.0.1'], {
    env: { ...process.env, ...environment, AUTH_ORIGIN: `http://127.0.0.1:${port}`, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const worker = spawn(process.execPath, ['--import', 'tsx', 'scripts/worker.ts'], { env: { ...process.env, ...environment }, stdio: 'ignore', windowsHide: true });
  let output = '';
  child.stdout?.on('data', (chunk) => { output += String(chunk); });
  child.stderr?.on('data', (chunk) => { output += String(chunk); });
  let launchError: Error | undefined;
  child.on('error', (error) => { launchError = error; });
  const url = `http://127.0.0.1:${port}`;
  let startupFailure = '';
  try {
    let running = false;
    for (let attempt = 0; attempt < 150; attempt++) {
      if (launchError) throw launchError;
      if (child.exitCode !== null) throw new Error(`Next exited: ${output.slice(-1200)}`);
      try { const response = await fetch(`${url}/api/v1/health/live`, { signal: AbortSignal.timeout(2000) }); if (response.status === 200) { running = true; break; } startupFailure = `HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`; }
      catch (error) { startupFailure = error instanceof Error ? error.message : 'connection failed'; }
      await delay(100);
    }
    if (!running) throw new Error(`Next startup timed out: ${startupFailure}; ${output.slice(-1200)}`);
    await action(url);
  } finally { await stop(child); await stop(worker); }
}

const checks: string[] = [];
const artifacts: string[] = [];
await mkdir('.runtime/generated', { recursive: true });
const storage = await mkdtemp(path.resolve('.runtime', 'smoke-files-'));
try {
  await withTestMongo(async (client) => {
    const database = `crm_smoke_${randomUUID().replaceAll('-', '')}`;
    const db = client.db(database);
    const brand = 'آزمون نام مرکزی';
    try {
      await seedInstallation(db, brand);
      const identity = new IdentityService(client, database, loadIdentityConfig({}));
      await identity.initialize();
      const bootstrap = await identity.issueBootstrap(), password = randomUUID();
      await identity.completeBootstrap({ token: bootstrap.token, username: 'smoke-admin', displayName: 'آزمایش رابط', password }, 'smoke');
      const metadata = new MetadataService(identity); await metadata.initialize(); await new RecordService(identity).initialize();
      await new CatalogService(identity).initialize(); await new ImportService(identity).initialize();
      const actor = (await identity.authenticate((await identity.login('smoke-admin', password, 'smoke')).token))!;
      const definition = await metadata.save(actor, { version: 0, payload: moduleSchema.parse({ kind: 'module', key: 'smokeQuotes', label: 'محاسبه آزمایشی', titleField: 'quoteTitle', fields: [
        { id: randomUUID(), apiKey: 'quoteTitle', label: 'عنوان محاسبه', type: 'text', required: true },
        ...[['quantity', 'تعداد'], ['unitPrice', 'قیمت واحد'], ['adjustment', 'تعدیل'], ['discount', 'تخفیف']].map(([apiKey, label]) => ({ id: randomUUID(), apiKey, label, type: 'decimal', required: true })),
        { id: randomUUID(), apiKey: 'total', label: 'نتیجه محاسبه', type: 'computed', readOnly: true, precision: 0 },
      ] }) }, 'smoke');
      const quotes = await metadata.publish(actor, definition._id, definition.version, 'smoke');
      const publish = async (payload: unknown) => { const head = await metadata.save(actor, { version: 0, payload }, 'smoke'); return metadata.publish(actor, head._id, head.version, 'smoke'); };
      const accounts = await publish(moduleSchema.parse({ kind: 'module', key: 'smokeAccounts', label: 'مشتری آزمایشی', titleField: 'accountName', hierarchy: { parentField: 'accountParent', maximumDepth: 4 }, fields: [
        { id: randomUUID(), apiKey: 'accountName', label: 'نام مشتری', type: 'text', required: true, searchable: true },
        { id: randomUUID(), apiKey: 'accountParent', label: 'حساب بالادست', type: 'relation', targetModule: 'smokeAccounts' },
        { id: randomUUID(), apiKey: 'accountDocument', label: 'پیوست مشتری', type: 'file' },
      ] }));
      await publish({ kind: 'conversion', key: 'smokeConversion', label: 'اتصال به مشتری آزمایشی', sourceModule: 'smokeQuotes', sourceVersion: quotes.version,
        allowedWhen: [{ field: 'quantity', values: ['2'] }], targets: [{ moduleKey: 'smokeAccounts', moduleVersion: accounts.version, existingPolicy: 'linkOnly', mappings: [{ source: 'quoteTitle', target: 'accountName' }] }] });
      const existingAccount = await new RecordService(identity).create((await identity.authenticate(actor.token))!, 'smokeAccounts', { schemaVersion: accounts.version, values: { accountName: 'مشتری مقصد آزمایشی' } }, 'smoke');
      await new RecordService(identity).create((await identity.authenticate(actor.token))!, 'smokeAccounts', { schemaVersion: accounts.version, values: { accountName: 'شعبه آزمایشی', accountParent: existingAccount.id } }, 'smoke');
      const productModule = await publish(moduleSchema.parse({ kind: 'module', key: 'smokeProducts', label: 'کالای آزمایشی', titleField: 'productName', fields: [
        { id: randomUUID(), apiKey: 'productName', label: 'نام محصول', type: 'text', required: true, searchable: true },
        { id: randomUUID(), apiKey: 'productSku', label: 'کد کالا', type: 'text', required: true },
        { id: randomUUID(), apiKey: 'productAmount', label: 'مبلغ ریال', type: 'currency', currency: 'IRR', precision: 0, required: true },
      ] }));
      await publish({ kind: 'catalog', key: 'smokeCatalog', label: 'کاتالوگ آزمایشی', moduleKey: 'smokeProducts', moduleVersion: productModule.version, skuField: 'productSku', categories: [{ key: 'root', label: 'دسته آزمایشی' }], groups: [] });
      await publish({ kind: 'importProfile', key: 'smokeImport', label: 'واردسازی آزمایشی', moduleKey: 'smokeProducts', moduleVersion: productModule.version, catalogKey: 'smokeCatalog', categoryColumn: 'دسته', mappings: [{ column: 'نام', field: 'productName' }, { column: 'کد', field: 'productSku' }, { column: 'مبلغ', field: 'productAmount' }] });
      await publish({ kind: 'report', key: 'smokeReport', label: 'گزارش آزمایشی', moduleKey: 'smokeProducts', moduleVersion: productModule.version, description: 'جمع مبلغ کالاهای آزمایشی به ریال', timezone: 'Asia/Tehran', measures: [{ key: 'amountTotal', label: 'جمع مبلغ', operation: 'sum', field: 'productAmount' }] });
      await publish({ kind: 'report', key: 'smokeGroupedReport', label: 'مبلغ بر حسب کالا', moduleKey: 'smokeProducts', moduleVersion: productModule.version, description: 'گروه‌بندی مبلغ fixture به ریال؛ شاخص سازمانی نیست', timezone: 'Asia/Tehran', groupBy: ['productSku'], measures: [{ key: 'amountTotal', label: 'جمع مبلغ', operation: 'sum', field: 'productAmount' }] });
      await publish({ kind: 'dashboard', key: 'smokeDashboard', label: 'داشبورد آزمایشی', widgets: [
        { key: 'amount', title: 'جمع مبلغ آزمایشی', reportKey: 'smokeReport', view: 'kpi' },
        { key: 'shares', title: 'سهم مبلغ کالاها', reportKey: 'smokeGroupedReport', view: 'pie' },
        { key: 'stages', title: 'ترتیب صریح آزمایشی', reportKey: 'smokeGroupedReport', view: 'funnel', sequence: ['UI-PRODUCT', 'CSV-PRODUCT'] },
      ] });
      const environment = { MONGODB_URI: `mongodb://${client.options.hosts[0]?.toString()}/?directConnection=true`,
        MONGODB_DATABASE: database, STORAGE_ROOT: storage, LOG_LEVEL: 'silent' };
      await withWeb(environment, async (url) => {
        const live = await fetch(`${url}/api/v1/health/live`, { headers: { 'x-request-id': 'smoke_request_123' } });
        assert.equal(live.status, 200);
        assert.equal(live.headers.get('x-request-id'), 'smoke_request_123');
        assert.equal(live.headers.get('cache-control'), 'no-store');
        assert.equal(live.headers.get('x-powered-by'), null);
        assert.equal(live.headers.get('x-content-type-options'), 'nosniff');
        const ready = await fetch(`${url}/api/v1/health/ready`);
        assert.equal(ready.status, 200);
        assert.equal((await ready.json()).status, 'ready');
        const home = await fetch(url);
        assert.equal(home.status, 200);
        const html = await home.text();
        assert.match(html, /dir="rtl"/);
        assert.ok(html.includes(brand));
        assert.match(html, /<title>.*آزمون نام مرکزی/);
        assert.equal((await fetch(`${url}/missing-smoke-route`)).status, 404);
        assert.equal((await fetch(`${url}/api/v1/health/live`, { method: 'POST' })).status, 405);
        checks.push('built Next.js production server', 'liveness/readiness 200', 'request ID and no-store', 'security headers',
          'database brand in page and title', 'RTL', '404 and unsupported method');
        if (process.env.TEST_BROWSER_EXECUTABLE) {
          const browser = await chromium.launch({ executablePath: process.env.TEST_BROWSER_EXECUTABLE, headless: true });
          const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
          const page = await context.newPage();
          const errors: string[] = [];
          page.on('pageerror', (error) => errors.push(error.message));
          try {
            await page.goto(url);
            await page.getByRole('heading', { name: `زیرساخت ${brand}` }).waitFor();
            const font = await page.evaluate(async () => {
              await document.fonts.ready;
              const family = getComputedStyle(document.body).fontFamily.split(',')[0]!.trim();
              return { family, loaded: Array.from(document.fonts).some((face) => face.status === 'loaded' && /vazirmatn/i.test(face.family)),
                available: document.fonts.check(`16px ${family}`, 'پیغامنشر فارسی ۱۲۳') };
            });
            assert.match(font.family, /vazirmatn/i);
            assert.equal(font.loaded, true);
            assert.equal(font.available, true);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
            const desktop = path.resolve('.runtime/generated/P03_RUNTIME_DESKTOP.png');
            await page.screenshot({ path: desktop, fullPage: true }); artifacts.push('P03_RUNTIME_DESKTOP.png');
            await page.setViewportSize({ width: 360, height: 844 });
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
            const mobile = path.resolve('.runtime/generated/P03_RUNTIME_MOBILE.png');
            await page.screenshot({ path: mobile, fullPage: true }); artifacts.push('P03_RUNTIME_MOBILE.png');
            assert.deepEqual(errors, []);
            checks.push('isolated Chromium desktop/mobile 360px', 'self-hosted Vazirmatn loaded for Persian text',
              'no horizontal overflow or page errors');
            await page.setViewportSize({ width: 1440, height: 1000 });
            await page.goto(`${url}/login`);
            await page.getByLabel('نام کاربری لاتین').fill('smoke-admin');
            await page.getByLabel('رمز عبور', { exact: true }).fill(password);
            await page.getByRole('button', { name: 'ورود به حساب', exact: true }).click();
            await page.waitForURL('**/workspace');
            await page.getByRole('link', { name: 'اطلاعات پایه و فرم‌ساز', exact: true }).click();
            await page.getByRole('button', { name: 'فرم تازه', exact: true }).click();
            await page.getByLabel('ماژول پایه', { exact: true }).or(page.locator('p.form-error[role="alert"]')).waitFor();
            if (await page.locator('p.form-error[role="alert"]').count()) throw new Error(`Form builder: ${await page.locator('p.form-error[role="alert"]').allTextContents()}`);
            await page.getByLabel('عنوان', { exact: true }).fill('فرم محاسبه آزمایشی');
            await page.getByLabel('کلید پایدار', { exact: true }).fill('smokeForm');
            await page.getByLabel('ماژول پایه', { exact: true }).selectOption('smokeQuotes');
            await page.getByLabel('قالب Excel بارگذاری‌شده').setInputFiles({ name: 'fixture.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: await fixtureWorkbook() });
            await page.getByRole('status').filter({ hasText: 'قالب امن بارگذاری شد' }).waitFor();
            await page.getByRole('button', { name: 'ذخیره‌ی پیش‌نویس', exact: true }).click();
            await page.getByRole('status').filter({ hasText: 'پیش‌نویس ذخیره شد' }).waitFor();
            await page.getByRole('button', { name: 'اعتبارسنجی', exact: true }).click();
            await page.getByRole('status').filter({ hasText: 'اعتبارسنجی موفق بود' }).waitFor();
            await page.getByRole('button', { name: 'انتشار نسخه‌ی ذخیره‌شده', exact: true }).click();
            await page.getByRole('status').filter({ hasText: 'نسخه‌ی منتشرشده ثبت شد' }).waitFor();
            await page.screenshot({ path: path.resolve('.runtime/generated/P06_FORM_BUILDER.png'), fullPage: true }); artifacts.push('P06_FORM_BUILDER.png');
            await page.goto(`${url}/workspace/modules/smokeQuotes`);
            for (const [key, value] of Object.entries({ quoteTitle: 'نمونه آزمایشی', quantity: '12', unitPrice: '25000000', adjustment: '0', discount: '0.05' })) await page.locator(`[name="${key}"]`).fill(value);
            await page.getByRole('button', { name: 'ذخیره', exact: true }).click();
            await page.getByRole('status').filter({ hasText: 'رکورد با موفقیت ذخیره شد' }).waitFor();
            assert.equal(await page.locator('[name="total"]').inputValue(), '285000000');
            await page.locator('[name="quantity"]').fill('2');
            await page.getByRole('button', { name: 'ذخیره', exact: true }).click();
            await page.waitForFunction(() => (document.querySelector('[name="total"]') as HTMLInputElement)?.value === '47500000');
            await page.screenshot({ path: path.resolve('.runtime/generated/P07_RECORD_DESKTOP.png'), fullPage: true }); artifacts.push('P07_RECORD_DESKTOP.png');
            await page.setViewportSize({ width: 360, height: 844 });
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
            await page.screenshot({ path: path.resolve('.runtime/generated/P07_RECORD_MOBILE.png'), fullPage: true }); artifacts.push('P07_RECORD_MOBILE.png');
            assert.deepEqual(errors, []);
            checks.push('identity UI login', 'private form UI create/validate/publish', 'XLSX upload and four-input A12 mapping', 'record UI create and exact recalculation', 'CRM mobile 360px without overflow or page errors');
            await page.setViewportSize({ width: 1440, height: 1000 });
            await page.getByLabel('نوع تبدیل', { exact: true }).selectOption('smokeConversion');
            await page.getByRole('button', { name: 'جست‌وجوی مقصد مجاز', exact: true }).click();
            await page.getByLabel('رکورد مقصد').selectOption(existingAccount.id);
            await page.getByRole('button', { name: 'ثبت تبدیل', exact: true }).click();
            await page.getByRole('status').filter({ hasText: 'تبدیل با موفقیت ثبت شد' }).waitFor();
            await page.getByRole('link', { name: 'نمایش مقصد smokeAccounts', exact: true }).waitFor();
            assert.equal(await page.getByRole('button', { name: 'نمونه آزمایشی', exact: true }).count(), 0);
            assert.equal((await new RecordService(identity).get((await identity.authenticate(actor.token))!, 'smokeAccounts', existingAccount.id)).values.accountName, 'مشتری مقصد آزمایشی');
            await page.screenshot({ path: path.resolve('.runtime/generated/P07_CONVERSION.png'), fullPage: true }); artifacts.push('P07_CONVERSION.png');
            checks.push('conditional conversion UI links selected existing account and removes source from active list');
            await page.getByRole('link', { name: 'نمایش مقصد smokeAccounts', exact: true }).click();
            await page.getByRole('button', { name: 'نمایش ساختار', exact: true }).click();
            await page.getByRole('link', { name: 'شعبه آزمایشی', exact: true }).click();
            await page.getByRole('button', { name: 'نمایش ساختار', exact: true }).click();
            await page.getByRole('navigation', { name: 'مسیر والد', exact: true }).getByRole('link', { name: 'مشتری مقصد آزمایشی', exact: true }).waitFor();
            await page.screenshot({ path: path.resolve('.runtime/generated/P07_ACCOUNT_HIERARCHY.png'), fullPage: true }); artifacts.push('P07_ACCOUNT_HIERARCHY.png');
            await page.setViewportSize({ width: 360, height: 844 });
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
            await page.screenshot({ path: path.resolve('.runtime/generated/P07_ACCOUNT_HIERARCHY_MOBILE.png'), fullPage: true }); artifacts.push('P07_ACCOUNT_HIERARCHY_MOBILE.png');
            checks.push('account hierarchy UI shows custom labels, permitted children and parent path on desktop/mobile');
            await page.getByRole('button', { name: 'نمایش یادداشت‌ها', exact: true }).click();
            const notePanel = page.getByRole('region', { name: 'یادداشت‌های پرونده', exact: true });
            const plainText = 'یادداشت آزمایشی <img src=x onerror=alert(1)>';
            await notePanel.getByLabel('متن یادداشت', { exact: true }).fill(plainText);
            const createdNote = page.waitForResponse((response) => response.url().endsWith('/notes') && response.request().method() === 'POST');
            await notePanel.getByRole('button', { name: 'ثبت یادداشت', exact: true }).click();
            const noteResponse = await createdNote;
            assert.equal(noteResponse.status(), 201);
            await notePanel.getByRole('status').filter({ hasText: 'یادداشت با موفقیت ثبت شد' }).waitFor();
            assert.equal(await notePanel.locator('img').count(), 0);
            const noteEndpoint = noteResponse.url(), noteHeaders = noteResponse.request().headers();
            assert.equal((await page.request.post(noteEndpoint, { data: { body: 'جعل نویسنده', authorId: randomUUID() }, headers: {
              origin: url, 'x-csrf-protection': '1', 'x-csrf-token': noteHeaders['x-csrf-token']!,
            } })).status(), 400);
            assert.equal((await page.request.post(noteEndpoint, { data: { body: 'بدون CSRF' } })).status(), 403);
            assert.equal((await page.request.get(`${noteEndpoint}?limit=1&limit=2`)).status(), 400);
            await notePanel.getByRole('button', { name: 'پاسخ', exact: true }).click();
            await notePanel.getByLabel('متن یادداشت', { exact: true }).fill('پاسخ آزمایشی');
            await notePanel.getByRole('button', { name: 'ثبت پاسخ', exact: true }).click();
            await notePanel.getByRole('status').filter({ hasText: 'یادداشت با موفقیت ثبت شد' }).waitFor();
            await notePanel.getByRole('link', { name: 'در پاسخ به یادداشت قبلی', exact: true }).waitFor();
            const rootNote = notePanel.getByRole('article').filter({ hasText: plainText });
            await rootNote.getByRole('button', { name: 'ویرایش یادداشت', exact: true }).click();
            await notePanel.getByLabel('متن یادداشت', { exact: true }).fill('یادداشت ویرایش‌شده');
            await notePanel.getByLabel('دلیل تغییر یادداشت', { exact: true }).fill('اصلاح متن آزمایشی');
            await notePanel.getByRole('button', { name: 'ذخیره ویرایش یادداشت', exact: true }).click();
            await notePanel.getByRole('status').filter({ hasText: 'یادداشت با موفقیت ثبت شد' }).waitFor();
            const editedNote = notePanel.getByRole('article').filter({ hasText: 'یادداشت ویرایش‌شده' });
            await editedNote.getByRole('button', { name: 'نسخه‌های یادداشت', exact: true }).click();
            const noteHistory = notePanel.getByRole('region', { name: 'نسخه‌های ثبت‌شده یادداشت', exact: true });
            await noteHistory.getByText(plainText, { exact: true }).waitFor();
            await noteHistory.getByText('دلیل: اصلاح متن آزمایشی', { exact: true }).waitFor();
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
            await page.screenshot({ path: path.resolve('.runtime/generated/P07_NOTES_MOBILE.png'), fullPage: true }); artifacts.push('P07_NOTES_MOBILE.png');
            await page.setViewportSize({ width: 1440, height: 1000 });
            await page.screenshot({ path: path.resolve('.runtime/generated/P07_NOTES.png'), fullPage: true }); artifacts.push('P07_NOTES.png');
            await editedNote.getByRole('button', { name: 'غیرفعال‌کردن یادداشت', exact: true }).click();
            await notePanel.getByLabel('دلیل تغییر یادداشت', { exact: true }).fill('پایان بررسی آزمایشی');
            await notePanel.getByRole('button', { name: 'تأیید غیرفعال‌کردن', exact: true }).click();
            await notePanel.getByRole('status').filter({ hasText: 'یادداشت با موفقیت ثبت شد' }).waitFor();
            await notePanel.getByText('این یادداشت غیرفعال شده است.', { exact: true }).waitFor();
            await notePanel.getByRole('article').filter({ hasText: 'پاسخ آزمایشی' }).waitFor();
            checks.push('notes UI create/reply/edit/history/deactivate; plain text, CSRF and forged author rejected; mobile 360px');
            await page.getByLabel('پیوست مشتری', { exact: true }).setInputFiles({ name: 'integrity-fixture.txt', mimeType: 'text/plain', buffer: Buffer.from('synthetic attachment') });
            await page.getByRole('link', { name: 'دریافت فایل ثبت‌شده', exact: true }).waitFor();
            const downloadHref = await page.getByRole('link', { name: 'دریافت فایل ثبت‌شده', exact: true }).getAttribute('href');
            assert.ok(downloadHref);
            await page.getByRole('button', { name: 'ذخیره', exact: true }).click();
            await page.getByRole('status').filter({ hasText: 'رکورد با موفقیت ذخیره شد' }).waitFor();
            const integrityPanel = page.getByRole('region', { name: 'سلامت پیوست‌های پرونده', exact: true });
            const checkIntegrity = async (text: string) => {
              const checked = page.waitForResponse((response) => response.url().endsWith('/api/v1/files/integrity') && response.request().method() === 'POST');
              await integrityPanel.getByRole('button', { name: 'بررسی سلامت پیوست‌ها', exact: true }).click();
              assert.equal((await checked).status(), 200); await integrityPanel.getByText(text, { exact: false }).waitFor();
            };
            await checkIntegrity('سالم؛ اندازه و محتوای فایل مطابق نسخه ثبت‌شده است.');
            assert.equal((await page.request.get(new URL(downloadHref, url).href)).status(), 200);
            const artifact = await db.collection<{ _id: string; key: string }>('file_artifacts').findOne({ _id: downloadHref.split('/').at(-1)! });
            assert.ok(artifact);
            await writeFile(path.join(storage, artifact.key), 'modified fixture content');
            await checkIntegrity('محتوای فایل با نسخه ثبت‌شده مطابقت ندارد.');
            assert.equal((await page.request.get(new URL(downloadHref, url).href)).status(), 409);
            await rm(path.join(storage, artifact.key));
            await checkIntegrity('فایل ثبت‌شده در محل نگهداری پیدا نشد.');
            assert.equal((await page.request.get(new URL(downloadHref, url).href)).status(), 409);
            await page.setViewportSize({ width: 360, height: 844 });
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
            await page.screenshot({ path: path.resolve('.runtime/generated/P07_FILE_INTEGRITY_MOBILE.png'), fullPage: true }); artifacts.push('P07_FILE_INTEGRITY_MOBILE.png');
            assert.deepEqual(errors, []);
            checks.push('attachment UI checks valid/corrupt/missing content; damaged downloads rejected; mobile 360px');
            await page.setViewportSize({ width: 1440, height: 1000 });
            await page.goto(`${url}/workspace/tools`);
            await page.getByLabel('بخش منتشرشده').selectOption('catalog:smokeCatalog');
            await page.locator('[name="productName"]').fill('کالای نمونه');
            await page.locator('[name="productSku"]').fill('UI-PRODUCT');
            await page.locator('[name="productAmount"]').fill('9007199254740993');
            await page.getByRole('button', { name: 'ثبت محصول', exact: true }).click();
            await page.getByRole('listitem').filter({ hasText: 'کالای نمونه' }).waitFor();
            await page.screenshot({ path: path.resolve('.runtime/generated/P08_CATALOG.png'), fullPage: true }); artifacts.push('P08_CATALOG.png');
            await page.getByLabel('بخش منتشرشده').selectOption('importProfile:smokeImport');
            const uploading = page.waitForResponse((response) => response.url().endsWith('/api/v1/imports') && response.request().method() === 'POST');
            await page.getByLabel('فایل CSV UTF-8 یا XLSX').setInputFiles({ name: 'import.csv', mimeType: 'text/csv', buffer: Buffer.from('نام,کد,مبلغ,دسته\nکالای واردشده,CSV-PRODUCT,7,root') });
            const upload = await (await uploading).json() as { id: string };
            assert.ok(upload.id);
            await page.getByRole('status').filter({ hasText: 'در حال پردازش…' }).waitFor({ state: 'hidden' });
            await waitForImportState(page, upload.id, 'ready');
            const refreshing = page.waitForResponse((response) => response.url().endsWith(`/api/v1/imports/${upload.id}`) && response.request().headers()['x-csrf-protection'] === '1');
            await page.getByRole('button', { name: 'به‌روزرسانی گزارش', exact: true }).click();
            const refreshed = await refreshing;
            assert.equal(refreshed.status(), 200);
            assert.equal((await refreshed.json()).state, 'ready');
            await page.getByText(/^وضعیت: ready/).waitFor();
            await page.getByRole('button', { name: 'شروع ثبت', exact: true }).click();
            await waitForImportState(page, upload.id, 'completed');
            await page.getByRole('button', { name: 'به‌روزرسانی گزارش', exact: true }).click();
            await page.getByRole('cell', { name: 'created', exact: true }).waitFor();
            await page.screenshot({ path: path.resolve('.runtime/generated/P09_IMPORT.png'), fullPage: true }); artifacts.push('P09_IMPORT.png');
            await page.getByLabel('بخش منتشرشده').selectOption('dashboard:smokeDashboard');
            await page.getByRole('heading', { name: 'جمع مبلغ آزمایشی', exact: true }).waitFor();
            await page.getByText('9007199254741000', { exact: false }).first().waitFor();
            assert.equal(await page.getByRole('img', { name: 'مبلغ بر حسب کالا', exact: true }).count(), 2);
            assert.equal(await page.getByRole('columnheader', { name: 'کد کالا', exact: true }).count(), 2);
            assert.equal(await page.locator('.funnel-stage').count(), 2);
            await page.screenshot({ path: path.resolve('.runtime/generated/P10_DASHBOARD.png'), fullPage: true }); artifacts.push('P10_DASHBOARD.png');
            await page.setViewportSize({ width: 360, height: 844 });
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
            for (const stage of await page.locator('.funnel-stage').all()) assert.ok((await stage.boundingBox())!.height < 100, 'funnel labels must remain readable at 360px');
            await page.screenshot({ path: path.resolve('.runtime/generated/P10_DASHBOARD_MOBILE.png'), fullPage: true }); artifacts.push('P10_DASHBOARD_MOBILE.png');
            assert.deepEqual(errors, []);
            checks.push('catalog UI stores amount above Number.MAX_SAFE_INTEGER exactly', 'CSV import UI dry-run and commit through real worker', 'dashboard exact sum, currency, pie/funnel charts and mobile layout');
          } catch (failure) {
            await page.screenshot({ path: path.resolve('.runtime/generated/SMOKE_FAILURE.png'), fullPage: true });
            artifacts.push('SMOKE_FAILURE.png');
            console.error(JSON.stringify({ pageErrors: errors, visibleText: await page.locator('main').innerText() }, null, 2));
            throw failure;
          } finally { await browser.close(); }
        }
      });
      await withWeb({ ...environment, MONGODB_URI: 'mongodb://127.0.0.1:1/?directConnection=true', MONGODB_SELECTION_TIMEOUT_MS: '200' }, async (url) => {
        const ready = await fetch(`${url}/api/v1/health/ready`);
        assert.equal(ready.status, 503);
        const response = await ready.text();
        assert.match(response, /not-ready/); assert.doesNotMatch(response, /mongodb:\/\//);
        assert.equal((await fetch(`${url}/api/v1/health/live`)).status, 200);
        checks.push('dependency outage: readiness 503, liveness 200, no connection string disclosure');
      });
    } finally { await db.dropDatabase(); }
  });
  const report = { executedAt: new Date().toISOString(), status: 'passed', fixtureDataOnly: true, checks, artifacts };
  await writeFile('.runtime/generated/P03_SMOKE_RESULTS.json', `${JSON.stringify(report, null, 2)}\n`);
  await writeFile('.runtime/generated/P04_P10_SMOKE_RESULTS.json', `${JSON.stringify(report, null, 2)}\n`);
  await rm('.runtime/generated/SMOKE_FAILURE.png', { force: true });
  console.log(JSON.stringify(report, null, 2));
} catch (failure) {
  await writeFile('.runtime/generated/P04_P10_SMOKE_RESULTS.json', `${JSON.stringify({ executedAt: new Date().toISOString(), status: 'failed', fixtureDataOnly: true, checks, artifacts, error: failure instanceof Error ? failure.name : 'Failure' }, null, 2)}\n`);
  throw failure;
} finally { await rm(storage, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
