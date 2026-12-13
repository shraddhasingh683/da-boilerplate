/*
 * AEP Data Source: maps fields of a stored XDM schema snapshot (from the Collector) to
 * Adaptive Form items. Kept free of DOM and DA SDK code so it can be unit tested.
 */
import { uniqueName } from '../form-editor/form-model.js';

export const isGroup = (field) => Array.isArray(field.children) && field.children.length > 0;
export const leaves = (field) => (isGroup(field) ? field.children.flatMap(leaves) : [field]);
// Arrays of plain values have no form equivalent yet; arrays of objects become repeatable panels.
export const isSupportedLeaf = (field) => field.type !== 'array' && field.type !== 'object';
export const matches = (field, filter) => !filter
  || `${field.title} ${field.path}`.toLowerCase().includes(filter)
  || (isGroup(field) && field.children.some((child) => matches(child, filter)));

const NUMBER_TYPES = ['number', 'integer', 'long', 'int', 'short', 'byte', 'double'];

/** Form component for an XDM field: dropdown, checkbox, number, date, email or text. */
export function componentFor(field) {
  if (Array.isArray(field.enum) && field.enum.length) {
    return {
      fieldType: 'drop-down',
      type: field.type === 'string' ? 'string' : 'number',
      enum: field.enum,
      enumNames: field.enumNames || field.enum.map(String),
    };
  }
  if (field.type === 'boolean') return { fieldType: 'checkbox', type: 'boolean', enum: [true, false] };
  if (NUMBER_TYPES.includes(field.type)) {
    return { fieldType: 'number-input', type: ['number', 'double'].includes(field.type) ? 'number' : 'integer' };
  }
  if (field.type === 'date' || field.format === 'date') {
    return { fieldType: 'date-input', type: 'string', format: 'date' };
  }
  if (field.format === 'email') return { fieldType: 'email', type: 'string', format: 'email' };
  return { fieldType: 'text-input', type: 'string' };
}

function itemFor(field, taken, insideArray) {
  return {
    ...componentFor(field),
    name: uniqueName(field.name, taken),
    label: { value: field.title },
    ...(field.required ? { required: true } : {}),
    ...(field.description ? { description: field.description } : {}),
    // Absolute data binding only outside repeatable panels; the XDM path is always kept.
    ...(insideArray ? {} : { dataRef: `$.${field.path}` }),
    properties: { 'aep:xdmPath': field.path },
  };
}

/**
 * Form items for the selected leaf paths under `fields`. With `grouped`, XDM objects become
 * panels; arrays of objects always become repeatable panels. `taken` holds names in use.
 */
export function buildItems(fields, options, insideArray = false) {
  const { selected, grouped = true, taken = new Set() } = options;
  return fields.flatMap((field) => {
    if (isGroup(field)) {
      if (!leaves(field).some((leaf) => selected.has(leaf.path))) return [];
      const array = field.type === 'array';
      const items = buildItems(field.children, { selected, grouped, taken }, insideArray || array);
      if (!grouped && !array) return items;
      return [{
        fieldType: 'panel',
        name: uniqueName(field.name, taken),
        label: { value: field.title },
        ...(array ? { type: 'array', repeatable: true, minOccurs: 0 } : {}),
        ...(insideArray ? {} : { dataRef: `$.${field.path}` }),
        properties: { 'aep:xdmPath': field.path },
        items,
      }];
    }
    return selected.has(field.path) ? [itemFor(field, taken, insideArray)] : [];
  });
}
