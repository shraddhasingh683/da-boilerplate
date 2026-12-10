/* eslint-env node */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getConfigurationFields, getIntegration } from '../tools/integrations/configuration-fields.js';

test('switching REST authentication replaces credentials rather than mixing modes', () => {
  const oauth = getConfigurationFields('rest', 'OAuth 2.0');
  assert.ok(oauth.some((field) => field.name === 'client_secret' && field.secret));
  const basic = getConfigurationFields('rest', 'Basic Authentication');
  assert.ok(basic.some((field) => field.name === 'password' && field.secret));
  assert.ok(!basic.some((field) => field.name === 'client_secret'));
  const apiKey = getConfigurationFields('rest', 'API Key');
  assert.ok(apiKey.some((field) => field.name === 'apiKey' && field.secret));
  assert.ok(!apiKey.some((field) => field.name === 'password'));
  assert.ok(getConfigurationFields('rest').every((field) => !field.secret));
});

test('custom authentication headers are exposed only for the matching OAuth choice', () => {
  assert.ok(getConfigurationFields('rest', 'OAuth 2.0', 'Custom Header')
    .some((field) => field.name === 'customHeader'));
  assert.ok(!getConfigurationFields('rest', 'OAuth 2.0')
    .some((field) => field.name === 'customHeader'));
  assert.ok(!getConfigurationFields('rest', 'Basic Authentication', 'Custom Header')
    .some((field) => field.name === 'customHeader'));
});

test('unknown integrations and authentication modes do not silently become unauthenticated', () => {
  assert.throws(() => getIntegration('unknown'), RangeError);
  assert.throws(() => getConfigurationFields('rest', 'unknown'), RangeError);
  assert.throws(() => getConfigurationFields('rest', '__proto__'), RangeError);
  assert.throws(() => getConfigurationFields('rest', 'OAuth 2.0', 'unknown'), RangeError);
});

test('unverified Google contracts do not fall back to another provider credential form', () => {
  ['google-drive', 'google-sheets'].forEach((id) => {
    assert.ok(getIntegration(id).pending);
    assert.deepEqual(getConfigurationFields(id), []);
  });
});

test('AEP separates OAuth inputs from discovered sandbox configuration', () => {
  const fields = getConfigurationFields('aep');
  assert.deepEqual(fields.map((field) => field.name), ['clientId', 'clientSecret', 'oauthUrl', 'orgId', 'platformUrl', 'sandbox_name']);
  assert.deepEqual(fields.filter((field) => field.required).map((field) => field.name), ['clientId', 'clientSecret', 'oauthUrl']);
  assert.equal(fields.find((field) => field.name === 'clientSecret').secret, true);
  assert.ok(fields.find((field) => field.name === 'sandbox_name').options);
});
