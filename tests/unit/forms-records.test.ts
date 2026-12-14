import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { calculateCell } from '../../src/forms/formula';
import { fieldSchema } from '../../src/metadata/schema';
import { parseField } from '../../src/records/values';
import { formSchema } from '../../src/forms/schema';

test('bounded formula interpreter calculates exact amounts and rejects active or invalid expressions', () => {
  const run = (formula: string) => calculateCell({ name: 'Test', cells: { A12: { formula, value: '999' } } }, 'A12', { A1: '12', A2: '25000000', A3: '0', A4: '0.05' }, 0);
  assert.equal(run('ROUND((A1*A2+A3)*(1-A4),0)'), '285000000');
  assert.equal(calculateCell({ name: 'Exact', cells: { A12: { formula: '0.1+0.2', value: '0' } } }, 'A12', {}, 2), '0.30');
  for (const formula of ['A12', '1/0', 'ROUND(1,99)', 'WEBSERVICE("https://example.com")', 'process.exit()', '[external.xlsx]Sheet1!A1', '('.repeat(40) + '1' + ')'.repeat(40)]) assert.throws(() => run(formula));
});
test('metadata values enforce precision, dates, bounded rows and safe URLs', () => {
  const field = (type: string, extra = {}) => fieldSchema.parse({ id: randomUUID(), apiKey: 'testValue', label: 'مقدار', type, ...extra });
  assert.equal(parseField(field('currency', { currency: 'IRR', precision: 0 }), '9007199254740993'), '9007199254740993');
  assert.throws(() => parseField(field('decimal'), 0.3));
  assert.throws(() => parseField(field('decimal'), '0.001'));
  assert.throws(() => parseField(field('date'), '2026-02-30'));
  assert.throws(() => parseField(field('url'), 'javascript:alert(1)'));
  assert.throws(() => parseField(field('url'), 'https://user:pass@example.com'));
  const rows = field('rows', { columns: [{ apiKey: 'amount', label: 'مبلغ', type: 'decimal', required: true }] });
  assert.equal((parseField(rows, [{ amount: '0.1' }]) as { amount: string }[])[0]!.amount, '0.10000000');
  assert.throws(() => parseField(rows, [{ amount: '1', injected: true }]));
  assert.throws(() => parseField(rows, [{}]));
});
test('form visibility graph rejects cycles and unavailable dependencies', () => {
  const base = { kind: 'form', key: 'testForm', label: 'فرم', moduleKey: 'testModule', moduleVersion: 2, sections: [{ key: 'main', label: 'اطلاعات' }], listFields: ['first'], buttons: [{ key: 'save', label: 'ذخیره', action: 'save' }] };
  assert.equal(formSchema.safeParse({ ...base, fields: [{ fieldKey: 'first', section: 'main', visibleWhen: { field: 'second', operator: 'filled' } }, { fieldKey: 'second', section: 'main', visibleWhen: { field: 'first', operator: 'filled' } }] }).success, false);
  assert.equal(formSchema.safeParse({ ...base, fields: [{ fieldKey: 'first', section: 'main', visibleWhen: { field: 'missing', operator: 'filled' } }] }).success, false);
});
