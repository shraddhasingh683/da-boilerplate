/*
 * Data Source: a DA sidebar that shows the stored schema of the site's AEP dataset (see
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
  schemaStatus: 'idle', // idle | loading | loaded | error
  schemaError: '',
  apiUrl: '',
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
  node.append(...children.flat(Infinity).filter(Boolean));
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

/** The AEP settings the Submission wizard saved on the form, if AEP is its destination. */
function aepSettings(model) {
  const draft = model?.properties?.['fd:submitDraft'];
  return draft?.action === 'aep' && draft.settings?.connectionRef ? draft.settings : null;
}

async function loadSchema() {
  if (state.schemaStatus !== 'idle') return;
  state.schemaStatus = 'loading';
  rerender();
  try {
    state.schema = await cloudRequest(state.host, state.apiUrl, 'aep', 'schema');
    state.schema.fields.forEach((field) => { if (isGroup(field)) state.expanded.add(field.path); });
    state.schemaStatus = 'loaded';
  } catch (error) {
    state.schemaStatus = 'error';
    state.schemaError = error instanceof ConnectionError && error.reason === 'endpointUnavailable'
      ? 'No dataset schema is stored yet. In Integrations > Adobe Experience Platform, save the schema and dataset (or use Refresh schema).'
      : (error.message || 'Could not load the dataset schema.');
  }
  rerender();
}

function receive({ html, selection, editable }) {
  const blockIndex = selection?.blockIndex ?? null;
  state.live = { html, blockIndex, editable: editable !== false };
  state.form = blockIndex === null ? null : readFormBlock(html, blockIndex);
  // The schema is shown once the form uses an AEP cloud configuration (chosen in Submission).
  if (aepSettings(state.form?.model)) loadSchema();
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
    field.name !== field.title ? h('span', { class: 'ds-name', text: field.name }) : null,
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
    ? field.children.flatMap((child) => renderField(child, depth + 1) || []) : [];
  return [row, ...children];
}

function renderHeader(schema) {
  const fetched = new Date(schema.fetchedAt).toLocaleString();
  return h(
    'header',
    { class: 'ds-header' },
    h('h1', { text: 'Data Source' }),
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

const note = (text, error = false) => h('p', { class: error ? 'ds-empty ds-error' : 'ds-empty', text });

function renderBody() {
  const settings = aepSettings(state.form?.model);
  if (!state.form?.model) return [note('Place the cursor in a form block to use its data source.')];
  if (!settings) {
    return [note('This form has no Adobe Experience Platform destination yet. In Submission, choose '
      + 'Adobe Experience Platform and a cloud configuration; its dataset schema appears here.')];
  }
  if (state.schemaStatus === 'error') return [note(state.schemaError, true)];
  if (state.schemaStatus !== 'loaded') return [note('Loading the dataset schema…')];
  const mismatch = settings.aepDatasetId && settings.aepDatasetId !== state.schema.datasetId
    ? note(`This form uses dataset ${settings.aepDatasetId}, but the site's AEP configuration now uses `
      + `${state.schema.datasetName}. Update the form in Submission.`, true)
    : null;
  const rows = state.schema.fields.map((field) => renderField(field, 0));
  const tree = h('div', { class: 'ds-tree', role: 'tree' }, rows);
  return [mismatch, renderTools(), tree, renderFooter()].filter(Boolean);
}

function render() {
  const header = state.schemaStatus === 'loaded' && aepSettings(state.form?.model)
    ? renderHeader(state.schema) : h('header', { class: 'ds-header' }, h('h1', { text: 'Data Source' }));
  app.replaceChildren(header, ...renderBody());
}
rerender = render;

/* ---------- Start ---------- */

async function init() {
  app.replaceChildren(h('p', { class: 'ds-empty', text: 'Connecting to DA…' }));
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
  state.apiUrl = document.querySelector('meta[name="forms-integrations-api"]')?.content;
  if (typeof sdk.actions.subscribeLiveDocument !== 'function') {
    app.replaceChildren(note('This version of DA does not share the live document with extensions.', true));
    return;
  }
  render();
  sdk.actions.subscribeLiveDocument(receive);
}

init();
