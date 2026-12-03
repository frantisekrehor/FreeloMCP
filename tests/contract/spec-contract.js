/**
 * Contract helpers: check a captured HTTP request against freelo-api.yaml.
 *
 * Freelo silently ignores unknown keys (and some wrongly typed values), so a
 * tool that sends the wrong parameter name reports success and does nothing.
 * These helpers turn that into a test failure.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import yaml from 'js-yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const spec = yaml.safeLoad(fs.readFileSync(path.join(__dirname, '..', '..', 'freelo-api.yaml'), 'utf8'));

const resolve = (node) => {
  if (Array.isArray(node)) return node.map(resolve);
  if (node && typeof node === 'object') {
    if (node.$ref) {
      return resolve(node.$ref.split('/').slice(1).reduce((acc, key) => acc[key], spec));
    }
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, resolve(v)]));
  }
  return node;
};

// Specific paths first (fewer {params}), so /task/{id}/description beats /task/{id}.
const routes = Object.keys(spec.paths)
  .map((template) => ({
    template,
    params: (template.match(/\{/g) || []).length,
    regex: new RegExp('^' + template.replace(/\{[^}]+\}/g, '[^/]+') + '$')
  }))
  .sort((a, b) => a.params - b.params);

/** Find the spec operation for a concrete request path. */
export function findOperation(method, urlPath) {
  const route = routes.find((r) => r.regex.test(urlPath) && spec.paths[r.template][method.toLowerCase()]);
  if (!route) return null;
  return { template: route.template, op: resolve(spec.paths[route.template][method.toLowerCase()]) };
}

/** Merge properties and required lists of a schema, including allOf/oneOf/anyOf branches. */
const flatten = (schema = {}) => {
  const branches = [schema, ...(schema.allOf || []), ...(schema.oneOf || []), ...(schema.anyOf || [])];
  const properties = {};
  const required = new Set();
  for (const branch of branches) {
    Object.assign(properties, branch.properties || {});
    // Required keys only count from the main schema and allOf (oneOf branches are alternatives).
    if (branch === schema || (schema.allOf || []).includes(branch)) {
      (branch.required || []).forEach((key) => required.add(key));
    }
  }
  return { properties, required, hasProperties: Object.keys(properties).length > 0 };
};

const typeOf = (value) => (Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value);

const checkValue = (where, value, schema, problems) => {
  if (value === null || value === undefined || !schema) return;
  const type = schema.type;
  if (type === 'integer' || type === 'number') {
    if (typeof value !== 'number') problems.push(`${where}: expected ${type}, got ${typeOf(value)} (${JSON.stringify(value)})`);
  } else if (type === 'boolean') {
    if (typeof value !== 'boolean') problems.push(`${where}: expected boolean, got ${typeOf(value)}`);
  } else if (type === 'string') {
    if (typeof value !== 'string') problems.push(`${where}: expected string, got ${typeOf(value)}`);
  } else if (type === 'array') {
    if (!Array.isArray(value)) {
      problems.push(`${where}: expected array, got ${typeOf(value)}`);
      return;
    }
    value.forEach((item, i) => checkValue(`${where}[${i}]`, item, schema.items, problems));
  } else if (type === 'object' || schema.properties || schema.oneOf || schema.allOf) {
    if (typeOf(value) !== 'object') {
      problems.push(`${where}: expected object, got ${typeOf(value)}`);
      return;
    }
    checkObject(where, value, schema, problems);
  }
  if (schema.enum && !schema.enum.includes(value)) {
    problems.push(`${where}: ${JSON.stringify(value)} not in enum ${JSON.stringify(schema.enum)}`);
  }
};

const checkObject = (where, obj, schema, problems, { checkRequired = true } = {}) => {
  const { properties, required, hasProperties } = flatten(schema);
  if (!hasProperties) return; // free-form object in spec
  for (const [key, value] of Object.entries(obj)) {
    if (!(key in properties)) {
      problems.push(`${where}.${key}: not in spec (known: ${Object.keys(properties).join(', ')})`);
      continue;
    }
    checkValue(`${where}.${key}`, value, properties[key], problems);
  }
  if (checkRequired) {
    for (const key of required) {
      if (!(key in obj)) problems.push(`${where}.${key}: required by spec but not sent`);
    }
  }
};

/**
 * Check one captured request. Returns a list of human-readable problems.
 * @param {{method: string, path: string, query: Array<[string, string]>, body: any, isJson: boolean}} req
 */
export function checkRequest(req) {
  const found = findOperation(req.method, req.path);
  if (!found) return [`${req.method} ${req.path}: endpoint not in spec`];
  const { template, op } = found;
  const problems = [];
  const label = `${req.method} ${template}`;

  const queryDefs = Object.fromEntries((op.parameters || []).filter((p) => p.in === 'query').map((p) => [p.name, p.schema || {}]));
  for (const [key, value] of req.query) {
    const qs = queryDefs[key];
    if (!qs) {
      problems.push(`${label} query ${key}: not in spec (known: ${Object.keys(queryDefs).join(', ') || 'none'})`);
      continue;
    }
    // Array params (`x[]`) describe their items; scalars describe themselves.
    const item = qs.type === 'array' ? (qs.items || {}) : qs;
    if (item.enum && !item.enum.map(String).includes(value)) {
      problems.push(`${label} query ${key}=${value}: not in enum ${JSON.stringify(item.enum)}`);
    } else if (item.type === 'integer' && !/^-?\d+$/.test(value)) {
      problems.push(`${label} query ${key}=${value}: expected integer`);
    }
  }

  const bodySchema = op.requestBody?.content?.['application/json']?.schema;
  if (req.isJson && req.body !== undefined && req.body !== '') {
    if (!bodySchema) {
      if (typeOf(req.body) === 'object' && Object.keys(req.body).length > 0) {
        problems.push(`${label} body: spec defines no JSON body, sent ${Object.keys(req.body).join(', ')}`);
      }
    } else {
      checkObject(`${label} body`, req.body, bodySchema, problems);
    }
  } else if (bodySchema && op.requestBody?.required && flatten(bodySchema).required.size > 0 && req.method !== 'GET') {
    problems.push(`${label} body: required by spec but none sent`);
  }
  return problems;
}
