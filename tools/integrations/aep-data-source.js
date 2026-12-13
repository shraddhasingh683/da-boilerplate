/*
 * AEP Data Source: a DA sidebar that shows the stored schema of the site's AEP dataset (see
 * Integrations > Adobe Experience Platform) and adds the chosen fields to the form block where
 * the cursor is. Each field keeps its XDM path, so submissions can be shaped for the dataset.
 */
// eslint-disable-next-line import/no-unresolved
import DA_SDK from 'https://da.live/nx/utils/sdk.js';
import { cloudRequest, ConnectionError } from './connections.js';
import {
  blockHtml, insertItem, readFormBlock, usedNames,
} from '../form-editor/form-model.js';
import {
  buildItems, isGroup, isSupportedLeaf, leaves, matches,
} from './aep-data-source-model.js';

const app = document.querySelector('#app');
// Assigned once render() is defined; handlers above it call this.
let rerender = () => {};
const state = {
  sdk: null,
  host: null,
  schema: null,
  live: null, // { html, blockIndex, editable }
  form: null, // readFormBlock() of the selected block
  selected: new Set(), // XDM paths of chosen leaf fields
  expanded: new Set(),
  filter: '',
  grouped: true,
  busy: false,
  message: '',
};

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([key, value]) => {
    if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value === true) node.setAttribute(key, '');
    else if (value !== false && value !== undefined) node.setAttribute(key, value);
  });
  node.append(...children.flat().filter(Boolean));
  return node;
}

/* ---------- Document ---------- */

async function addFields() {
  const { form, live, sdk } = state;
  if (!form?.model || !live?.editable || !state.selected.size) return;
  const model = structuredClone(form.model);
  const items = buildItems(state.schema.fields, {
    selected: state.selected, grouped: state.grouped, taken: usedNames(model),
  });
  items.forEach((item) => insertItem(model, [], item));
  state.busy = true;
  rerender();
  let result;
  try {
    result = await sdk.actions.sendHTML(blockHtml(form, model), {
      replace: true,
      expected: { html: live.html, blockIndex: live.blockIndex },
    });
  } catch (error) {
    result = { ok: false, message: error?.message };
  }
  state.busy = false;
  if (result?.ok) {
    const count = state.selected.size;
    state.message = `Added ${count} field${count === 1 ? '' : 's'} to the form.`;
    state.selected.clear();
  } else {
    const reason = result?.message || result?.error || 'the document changed; try again.';
    state.message = `Could not add fields: ${reason}`;
  }
  if (result?.ok && typeof result.html === 'string') {
    // eslint-disable-next-line no-use-before-define
    receive({ html: result.html, selection: result.selection, editable: result.editable });
  } else {
    rerender();
  }
}

function receive({ html, selection, editable }) {
  const blockIndex = selection?.blockIndex ?? null;
  state.live = { html, blockIndex, editable: editable !== false };
  state.form = blockIndex === null ? null : readFormBlock(html, blockIndex);
  rerender();
}

/* ---------- Rendering ---------- */

function toggle(field, checked) {
  leaves(field).filter(isSupportedLeaf).forEach((leaf) => {
    if (checked) state.selected.add(leaf.path);
    else state.selected.delete(leaf.path);
  });
  rerender();
}

function toggleOpen(field) {
  if (state.expanded.has(field.path)) state.expanded.delete(field.path);
  else state.expanded.add(field.path);
  rerender();
}

function isChecked(field) {
  if (!isGroup(field)) return state.selected.has(field.path);
  const groupLeaves = leaves(field).filter(isSupportedLeaf);
  return groupLeaves.length > 0 && groupLeaves.every((leaf) => state.selected.has(leaf.path));
}

function fieldLabel(field) {
  const supported = isGroup(field) || isSupportedLeaf(field);
  const type = field.type === 'array' ? `array of ${field.itemType}` : field.format || field.type;
  const checkbox = h('input', {
    type: 'checkbox',
    checked: isChecked(field),
    disabled: !supported || state.busy,
    onchange: (event) => toggle(field, event.target.checked),
  });
  return h(
    'label',
    { class: supported ? '' : 'ds-unsupported', title: field.description || field.path },
    checkbox,
    h('span', { class: 'ds-title', text: field.title }),
    field.required ? h('span', { class: 'ds-required', text: '*' }) : null,
    h('span', { class: 'ds-type', text: type }),
  );
}

function renderField(field, depth) {
  if (!matches(field, state.filter)) return null;
  const group = isGroup(field);
  const open = !!state.filter || state.expanded.has(field.path);
  const twisty = group
    ? h('button', {
      class: 'ds-twisty',
      type: 'button',
      'aria-expanded': open ? 'true' : 'false',
      'aria-label': `Expand ${field.title}`,
      onclick: () => toggleOpen(field),
    }, open ? '▾' : '▸')
    : h('span', { class: 'ds-twisty' });
  const row = h('div', { class: 'ds-row', style: `--depth:${depth}` }, twisty, fieldLabel(field));
  const children = group && open
    ? field.children.map((child) => renderField(child, depth + 1)) : [];
  return [row, ...children];
}

function renderHeader(schema) {
  const fetched = new Date(schema.fetchedAt).toLocaleString();
  return h(
    'header',
    { class: 'ds-header' },
    h('h1', { text: 'AEP Data Source' }),
    h('p', { class: 'ds-meta', text: `${schema.schemaTitle} · dataset ${schema.datasetName} · ${schema.fieldCount} fields` }),
    h('p', { class: 'ds-meta', text: `Schema fetched ${fetched}. Refresh it in Integrations > Adobe Experience Platform.` }),
  );
}

function renderTools() {
  const search = h('input', {
    type: 'search',
    placeholder: 'Search fields',
    value: state.filter,
    'aria-label': 'Search fields',
    oninput: (event) => {
      state.filter = event.target.value.trim().toLowerCase();
      rerender();
      document.querySelector('.ds-tools input[type="search"]')?.focus();
    },
  });
  const grouped = h('input', {
    type: 'checkbox',
    checked: state.grouped,
    onchange: (event) => { state.grouped = event.target.checked; },
  });
  const option = h('label', { class: 'ds-option' }, grouped, 'Group as panels');
  return h('div', { class: 'ds-tools' }, search, option);
}

function renderFooter() {
  const { form, live } = state;
  const count = state.selected.size;
  const target = form?.model ? `Adds to the form block (${form.model.items.length} items).`
    : 'Place the cursor in a form block to add fields.';
  const button = h('button', {
    class: 'accent',
    type: 'button',
    disabled: state.busy || !count || !form?.model || !live?.editable,
    onclick: addFields,
  }, state.busy ? 'Adding…' : `Add ${count ? `${count} ` : ''}field${count === 1 ? '' : 's'}`);
  return h('footer', { class: 'ds-footer' }, h('p', { role: 'status', text: state.message || target }), button);
}

function render() {
  if (!state.schema) return;
  const rows = state.schema.fields.map((field) => renderField(field, 0));
  const tree = h('div', { class: 'ds-tree', role: 'tree' }, rows);
  app.replaceChildren(renderHeader(state.schema), renderTools(), tree, renderFooter());
}
rerender = render;

/* ---------- Start ---------- */

async function init() {
  app.replaceChildren(h('p', { class: 'ds-empty', text: 'Loading the AEP dataset schema…' }));
  let sdk;
  try {
    sdk = await DA_SDK;
  } catch (error) {
    app.replaceChildren(h('p', { class: 'ds-empty ds-error', text: `Could not connect to DA: ${error.message}` }));
    return;
  }
  const context = sdk.context || {};
  const org = context.org || context.owner;
  const repo = context.repo || context.site;
  if (!org || !repo || typeof sdk.actions?.daFetch !== 'function') {
    app.replaceChildren(h('p', { class: 'ds-empty ds-error', text: 'Open this plugin from the DA editor of your site.' }));
    return;
  }
  state.sdk = sdk;
  state.host = {
    context: { org, repo },
    fetch: (url, options) => sdk.actions.daFetch(url, { ...options, credentials: 'omit', redirect: 'error' }),
  };
  const apiUrl = document.querySelector('meta[name="forms-integrations-api"]')?.content;
  try {
    state.schema = await cloudRequest(state.host, apiUrl, 'aep', 'schema');
  } catch (error) {
    const text = error instanceof ConnectionError && error.reason === 'endpointUnavailable'
      ? 'No AEP dataset schema is stored for this site. In Integrations > Adobe Experience Platform, save a schema and dataset (or use Refresh schema).'
      : (error.message || 'Could not load the AEP dataset schema.');
    app.replaceChildren(h('p', { class: 'ds-empty ds-error', text }));
    return;
  }
  state.schema.fields.forEach((field) => { if (isGroup(field)) state.expanded.add(field.path); });
  if (typeof sdk.actions.subscribeLiveDocument === 'function') {
    sdk.actions.subscribeLiveDocument(receive);
  }
  render();
}

init();
