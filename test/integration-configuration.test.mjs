/* eslint-env node */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getConfigurationFields, getIntegration } from '../tools/integrations/configuration-fields.js';
import { cloudRequest, listConnections } from '../tools/integrations/connections.js';

[
  'https://collector.example',
  'https://collector.example/vega/forms-collector/1.10.2',
  'https://collector.example/vega/forms-collector/1.10.2/integrations/v1',
].forEach((apiUrl) => {
  test(`configured Collector root preserves isolated management paths: ${apiUrl}`, async (t) => {
    const previousDocument = global.document;
    global.document = { querySelector: () => ({ content: apiUrl }) };
    t.after(() => {
      if (previousDocument === undefined) delete global.document;
      else global.document = previousDocument;
    });
    const paths = [];
    const host = {
      context: { org: 'test-org', repo: 'test-site' },
      fetch: async (url) => {
        paths.push(new URL(url).pathname);
        return new Response(JSON.stringify(url.includes('?') ? { connections: [] } : []));
      },
    };
    await cloudRequest(host, apiUrl, 'aep', '');
    await cloudRequest(host, apiUrl, 'marketo', '');
    await listConnections(host, 'aep', apiUrl);
    const root = new URL(apiUrl).pathname.replace(/\/integrations\/v1$/, '').replace(/\/$/, '');
    assert.deepEqual(paths, [
      `${root}/connections/aepconfig/test-org/test-site`,
      `${root}/connections/marketoconfig/test-org/test-site`,
      `${root}/integrations/v1/connections`,
    ]);
    await assert.rejects(cloudRequest(host, 'https://unconfigured.example', 'aep', ''), {
      reason: 'invalid',
    });
    assert.equal(paths.length, 3);
  });
});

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

test('Google connections ask only for a configuration name; Google sign-in supplies access', () => {
  ['google-drive', 'google-sheets'].forEach((id) => {
    assert.equal(getIntegration(id).pending, undefined);
    assert.deepEqual(getConfigurationFields(id).map((field) => [field.name, field.required]), [['name', true]]);
    assert.ok(!getConfigurationFields(id).some((field) => field.secret));
  });
});

test('Google authorization URLs must point at Google sign-in', async (t) => {
  const apiUrl = 'https://collector.example';
  const previousDocument = global.document;
  global.document = { querySelector: () => ({ content: apiUrl }) };
  t.after(() => {
    if (previousDocument === undefined) delete global.document;
    else global.document = previousDocument;
  });
  const paths = [];
  const reply = (authorizationUrl) => ({
    context: { org: 'test-org', repo: 'test-site' },
    fetch: async (url) => {
      paths.push(new URL(url).pathname);
      return Response.json({ authorizationUrl, expiresAt: 1 });
    },
  });
  const google = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x';
  const body = await cloudRequest(reply(google), apiUrl, 'google-drive', 'authorize', { name: 'Drive' });
  assert.equal(body.authorizationUrl, google);
  assert.deepEqual(paths, ['/integrations/v1/connections/google-drive/test-org/test-site/authorize']);
  await assert.rejects(
    cloudRequest(reply('https://accounts.google.com.evil.example/o/oauth2/v2/auth'), apiUrl, 'google-sheets', 'authorize', {}),
    { reason: 'requestInvalid' },
  );
});

test('AEP separates OAuth inputs from discovered sandbox configuration', () => {
  const fields = getConfigurationFields('aep');
  assert.deepEqual(fields.map((field) => field.name), [
    'name', 'clientId', 'clientSecret', 'oauthUrl', 'orgId', 'platformUrl', 'sandbox_name', 'schema_id', 'dataset_id',
  ]);
  assert.deepEqual(fields.filter((field) => field.required).map((field) => field.name), ['name', 'clientId', 'clientSecret', 'oauthUrl']);
  assert.equal(fields.find((field) => field.name === 'clientSecret').secret, true);
  assert.ok(fields.find((field) => field.name === 'sandbox_name').options);
});

test('return links accept only the DA editor of the same site', async () => {
  const { default: formReturnUrl } = await import('../tools/integrations/return-url.js');
  const editor = 'https://da.live/edit#/test-org/test-site/forms/contact';
  const search = (value) => `?${new URLSearchParams({ returnUrl: value })}`;
  assert.equal(formReturnUrl(search(editor), 'test-org', 'test-site'), editor);
  [
    'https://da.live/edit#/other-org/test-site/forms/contact',
    'https://da.live.evil.example/edit#/test-org/test-site/forms/contact',
    'https://da.live/app#/test-org/test-site/forms/contact',
    'data:text/html,back',
    'not a url',
  ].forEach((value) => assert.equal(formReturnUrl(search(value), 'test-org', 'test-site'), undefined, value));
  assert.equal(formReturnUrl('', 'test-org', 'test-site'), undefined);
});

test('AEP reset posts the revision and accepts only a deleted confirmation', async (t) => {
  const apiUrl = 'https://collector.example';
  const previousDocument = global.document;
  global.document = { querySelector: () => ({ content: apiUrl }) };
  t.after(() => {
    if (previousDocument === undefined) delete global.document;
    else global.document = previousDocument;
  });
  const requests = [];
  const host = (body) => ({
    context: { org: 'test-org', repo: 'test-site' },
    fetch: async (url, options) => {
      requests.push({ path: new URL(url).pathname, method: options.method, body: options.body });
      return Response.json(body);
    },
  });
  const deleted = await cloudRequest(host({ type: 'aep', status: 'deleted' }), apiUrl, 'aep', 'reset', { revision: 'r1' });
  assert.deepEqual(deleted, { type: 'aep', status: 'deleted' });
  assert.deepEqual(requests[0], {
    path: '/connections/aepconfig/test-org/test-site/reset', method: 'POST', body: '{"revision":"r1"}',
  });
  await assert.rejects(
    cloudRequest(host({ type: 'aep', status: 'connected', revision: 'r2' }), apiUrl, 'aep', 'reset', { revision: 'r1' }),
    { reason: 'requestInvalid' },
  );
});

test('AEP Data Source maps XDM fields to form items with their XDM paths', async () => {
  const { buildItems, componentFor } = await import('../tools/integrations/aep-data-source-model.js');
  const fields = [
    {
      path: 'personalEmail',
      name: 'personalEmail',
      title: 'Personal email',
      type: 'object',
      children: [{
        path: 'personalEmail.address', name: 'address', title: 'Email', type: 'string', format: 'email', required: true,
      }],
    },
    {
      path: 'person',
      name: 'person',
      title: 'Person',
      type: 'object',
      children: [{
        path: 'person.gender', name: 'gender', title: 'Gender', type: 'string', enum: ['male', 'female'], enumNames: ['Male', 'Female'],
      }],
    },
    {
      path: 'loyalty',
      name: 'loyalty',
      title: 'Loyalty',
      type: 'array',
      itemType: 'object',
      children: [{
        path: 'loyalty[].points', name: 'points', title: 'Points', type: 'integer',
      }],
    },
  ];
  const selected = new Set(['personalEmail.address', 'loyalty[].points']);
  const [email, loyalty] = buildItems(fields, { selected, taken: new Set(['address']) });
  assert.equal(email.fieldType, 'panel');
  assert.deepEqual(email.items[0], {
    fieldType: 'email',
    type: 'string',
    format: 'email',
    name: 'address1',
    label: { value: 'Email' },
    required: true,
    dataRef: '$.personalEmail.address',
    properties: { 'aep:xdmPath': 'personalEmail.address' },
  });
  assert.equal(loyalty.repeatable, true);
  assert.equal(loyalty.dataRef, '$.loyalty');
  assert.equal(loyalty.items[0].dataRef, undefined);
  assert.equal(loyalty.items[0].properties['aep:xdmPath'], 'loyalty[].points');
  const flat = buildItems(fields, { selected: new Set(['person.gender']), grouped: false });
  assert.deepEqual(flat.map((item) => [item.fieldType, item.enumNames]), [['drop-down', ['Male', 'Female']]]);
  assert.equal(componentFor({ type: 'boolean' }).fieldType, 'checkbox');
  assert.equal(componentFor({ type: 'string', format: 'date' }).fieldType, 'date-input');
  assert.equal(componentFor({ type: 'long' }).type, 'integer');
});

test('Microsoft connections ask for a name and Entra app, then a site and list or folder', async (t) => {
  assert.deepEqual(getConfigurationFields('sharepoint-list').map((field) => field.name), [
    'name', 'clientId', 'clientSecret', 'tenantId', 'siteId', 'listId',
  ]);
  assert.deepEqual(getConfigurationFields('sharepoint').map((field) => field.name).slice(-3), [
    'siteId', 'driveId', 'folderId',
  ]);
  assert.deepEqual(getConfigurationFields('onedrive').map((field) => field.name).slice(-1), ['folderId']);
  const apiUrl = 'https://collector.example';
  const previousDocument = global.document;
  global.document = { querySelector: () => ({ content: apiUrl }) };
  t.after(() => {
    if (previousDocument === undefined) delete global.document;
    else global.document = previousDocument;
  });
  const calls = [];
  const host = (body) => ({
    context: { org: 'test-org', repo: 'test-site' },
    fetch: async (url, options) => {
      calls.push(`${options.method} ${new URL(url).pathname}`);
      return Response.json(body);
    },
  });
  await cloudRequest(host({ revision: 'r1', resources: [{ id: 'l1', name: 'Requests' }] }), apiUrl, 'sharepoint-list', 'resources', { kind: 'lists' });
  await cloudRequest(host({ type: 'sharepoint-list', status: 'deleted' }), apiUrl, 'sharepoint-list', 'reset', { revision: 'r1' });
  assert.deepEqual(calls, [
    'POST /integrations/v1/connections/sharepoint-list/test-org/test-site/resources',
    'POST /integrations/v1/connections/sharepoint-list/test-org/test-site/reset',
  ]);
});

test('monday.com asks only for a name, then a board and optional group; sign-in goes to monday.com', async (t) => {
  assert.deepEqual(getConfigurationFields('monday').map((field) => field.name), ['name', 'boardId', 'groupId']);
  const apiUrl = 'https://collector.example';
  const previousDocument = global.document;
  global.document = { querySelector: () => ({ content: apiUrl }) };
  t.after(() => {
    if (previousDocument === undefined) delete global.document;
    else global.document = previousDocument;
  });
  const calls = [];
  const host = (body) => ({
    context: { org: 'test-org', repo: 'test-site' },
    fetch: async (url, options) => {
      calls.push(`${options.method} ${new URL(url).pathname}`);
      return Response.json(body);
    },
  });
  await cloudRequest(host({ authorizationUrl: 'https://auth.monday.com/oauth2/authorize?client_id=x' }), apiUrl, 'monday', 'authorize', { name: 'Leads' });
  await assert.rejects(
    cloudRequest(host({ authorizationUrl: 'https://evil.example/oauth2/authorize' }), apiUrl, 'monday', 'authorize', { name: 'Leads' }),
    (error) => error.reason === 'requestInvalid',
  );
  await cloudRequest(host({ revision: 'r1', resources: [{ id: '123', name: 'Leads' }] }), apiUrl, 'monday', 'resources', { kind: 'boards' });
  assert.deepEqual(calls.slice(0, 1).concat(calls.slice(-1)), [
    'POST /integrations/v1/connections/monday/test-org/test-site/authorize',
    'POST /integrations/v1/connections/monday/test-org/test-site/resources',
  ]);
});
