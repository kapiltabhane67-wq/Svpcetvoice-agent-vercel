import test from 'node:test';
import assert from 'node:assert/strict';
import { isSameOrigin } from '../../server/auth/security.js';

const request = (protocol, host) => ({ protocol, get: (name) => (name === 'host' ? host : undefined) });

test('the deployment origin is trusted without extra configuration; other origins are not', () => {
  assert.equal(isSameOrigin(request('https', 'assistant.college.example'), 'https://assistant.college.example'), true);
  assert.equal(isSameOrigin(request('https', 'assistant.college.example'), 'http://assistant.college.example'), false);
  assert.equal(isSameOrigin(request('https', 'assistant.college.example'), 'https://evil.example'), false);
  assert.equal(isSameOrigin(request('https', 'assistant.college.example'), undefined), false);
});
