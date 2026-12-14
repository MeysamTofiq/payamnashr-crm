import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, csvCell } from '../../src/imports/parse';
import { catalogSchema, categoryPath } from '../../src/catalog/schema';

test('CSV preserves quoted commas/newlines and rejects malformed or oversized tables', () => {
  assert.deepEqual(parseCsv(Buffer.from('\uFEFFname,note\r\n"الف، ب","a,b\n""quoted"""\r\n')), { headers: ['name', 'note'], rows: [['الف، ب', 'a,b\n"quoted"']] });
  for (const text of ['name,name\na,b', 'name\n"open', 'name,note\na', 'name\n"value"after', 'name\na\u0000b']) assert.throws(() => parseCsv(Buffer.from(text)));
  assert.throws(() => parseCsv(Buffer.from([0xff, 0xfe, 0xff])));
  assert.equal(csvCell('=HYPERLINK("evil")'), '"\'=HYPERLINK(""evil"")"');
  assert.equal(csvCell(' @SUM(1)'), '"\' @SUM(1)"');
});
test('catalog validates cycles, depth, parent scope duplicates and inherited category paths', () => {
  const base = { kind: 'catalog', key: 'testCatalog', label: 'کاتالوگ', moduleKey: 'products', moduleVersion: 2, skuField: 'skuCode', groups: [], categories: [{ key: 'root', label: 'ریشه', parent: null }, { key: 'child', label: 'فرزند', parent: 'root' }] };
  assert.deepEqual(categoryPath(catalogSchema.parse(base), 'child'), ['root', 'child']);
  assert.equal(catalogSchema.safeParse({ ...base, maximumDepth: 1 }).success, false);
  assert.equal(catalogSchema.safeParse({ ...base, categories: [{ ...base.categories[0], parent: 'child' }, base.categories[1]] }).success, false);
  assert.equal(catalogSchema.safeParse({ ...base, categories: [...base.categories, { key: 'other', label: 'فرزند', parent: 'root' }] }).success, false);
});
