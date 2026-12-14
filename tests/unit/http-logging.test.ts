import test from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { createLogger } from '../../src/runtime/logging';
import { apiResponse, ApplicationError, requestId } from '../../src/runtime/http';

test('request ID validates untrusted header input', () => {
  assert.equal(requestId('request_12345'), 'request_12345');
  assert.notEqual(requestId('bad\nheader'), 'bad\nheader');
});

test('logger redacts credential fields at documented boundaries', () => {
  let output = '';
  const stream = new Writable({ write(chunk, _encoding, callback) { output += String(chunk); callback(); } });
  const log = createLogger(stream);
  log.level = 'info';
  log.info({ password: 'secret-one', config: { mongodbUri: 'secret-two' }, req: { headers: { authorization: 'secret-three' } } }, 'safe event');
  assert.match(output, /REDACTED/);
  assert.doesNotMatch(output, /secret-one|secret-two|secret-three/);
});

test('unexpected errors return problem details and never raw connection text', async () => {
  const response = await apiResponse(new Request('http://localhost/test'), async () => { throw new Error('mongodb://password/private'); });
  assert.equal(response.status, 500);
  assert.match(response.headers.get('content-type') ?? '', /application\/problem\+json/);
  assert.doesNotMatch(await response.text(), /password|mongodb/);
  assert.ok(response.headers.get('x-request-id'));
});

test('known domain errors preserve status and request correlation', async () => {
  const response = await apiResponse(new Request('http://localhost/test', { headers: { 'x-request-id': 'request_12345' } }), async () => {
    throw new ApplicationError('INVALID_INPUT', 400, 'ورودی نامعتبر');
  });
  assert.equal(response.status, 400);
  assert.equal(response.headers.get('x-request-id'), 'request_12345');
});
