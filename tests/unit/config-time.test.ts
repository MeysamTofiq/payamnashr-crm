import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, DEFAULT_PRODUCT_BRAND_NAME } from '../../src/runtime/config';
import { utcInstant, jalaliDate } from '../../src/runtime/time';

test('config validates and reports keys without leaking submitted values', () => {
  assert.equal(loadConfig({}).PRODUCT_BRAND_NAME, DEFAULT_PRODUCT_BRAND_NAME);
  assert.equal(loadConfig({ PORT: '4123', PRODUCT_BRAND_NAME: 'نام تازه' }).PORT, 4123);
  assert.throws(() => loadConfig({ MONGODB_URI: 'secret-value', PORT: '0' }), (error) => {
    assert.ok(error instanceof Error);
    assert.match(error.message, /MONGODB_URI/);
    assert.doesNotMatch(error.message, /secret-value/);
    return true;
  });
});

test('UTC conversion accepts explicit offsets and rejects invalid calendar data', () => {
  assert.equal(utcInstant('2026-12-05T12:30:00+03:30'), '2026-12-05T09:00:00.000Z');
  for (const value of ['2026-02-30T00:00:00Z', '2026-12-05', '1405/09/14', '2026-12-05T25:00:00Z', '2026-12-05T00:00:00+14:30'])
    assert.throws(() => utcInstant(value));
  assert.equal(utcInstant('2024-02-29T00:00:00Z'), '2024-02-29T00:00:00.000Z');
});

test('Jalali display honors timezone while storage remains UTC', () => {
  const instant = '2026-03-20T22:00:00Z';
  assert.notEqual(jalaliDate(instant, 'UTC'), jalaliDate(instant, 'Asia/Tehran'));
  assert.throws(() => jalaliDate(instant, 'not/a-zone'));
});
