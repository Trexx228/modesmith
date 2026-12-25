import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_POLICY } from './policy.mjs';

export const SCHEMA_FILES = Object.freeze([
  'proposal.schema.json',
  'policy.schema.json',
  'routing-policy.schema.json',
  'profile.schema.json',
  'mode.schema.json',
  'flow.schema.json',
  'ruleset.schema.json',
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function typeMatches(value, type) {
  switch (type) {
    case 'object': return isPlainObject(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'integer': return Number.isInteger(value);
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: return true;
  }
}

/**
 * Минимальный dependency-free валидатор подмножества JSON Schema draft-07,
 * достаточного для схем ModeSmith (type, required, properties, items,
 * additionalProperties, enum, const, pattern, min/max, anyOf/oneOf/allOf).
 */
export function validateAgainstSchema(value, schema, trail = '$') {
  const errors = [];
  if (!isPlainObject(schema)) return [`${trail}: некорректная схема`];
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((type) => typeMatches(value, type))) {
      return [`${trail}: ожидается тип ${types.join('|')}`];
    }
  }
  if (schema.const !== undefined && value !== schema.const) {
    errors.push(`${trail}: ожидается значение ${JSON.stringify(schema.const)}`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => item === value)) {
    errors.push(`${trail}: значение не входит в enum (${schema.enum.join(', ')})`);
  }
  if (typeof value === 'string') {
    if (Number.isInteger(schema.minLength) && value.length < schema.minLength) errors.push(`${trail}: длина строки меньше ${schema.minLength}`);
    if (Number.isInteger(schema.maxLength) && value.length > schema.maxLength) errors.push(`${trail}: длина строки больше ${schema.maxLength}`);
    if (typeof schema.pattern === 'string') {
      let regex = null;
      try {
        regex = new RegExp(schema.pattern);
      } catch {
        errors.push(`${trail}: некорректный pattern в схеме`);
      }
      if (regex && !regex.test(value)) errors.push(`${trail}: строка не соответствует pattern ${schema.pattern}`);
    }
  }
  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) errors.push(`${trail}: значение меньше ${schema.minimum}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) errors.push(`${trail}: значение больше ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (Number.isInteger(schema.minItems) && value.length < schema.minItems) errors.push(`${trail}: элементов меньше ${schema.minItems}`);
    if (Number.isInteger(schema.maxItems) && value.length > schema.maxItems) errors.push(`${trail}: элементов больше ${schema.maxItems}`);
    if (schema.items && isPlainObject(schema.items)) {
      value.forEach((item, index) => errors.push(...validateAgainstSchema(item, schema.items, `${trail}[${index}]`)));
    }
  }
  if (isPlainObject(value)) {
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) errors.push(`${trail}: отсутствует обязательное поле "${key}"`);
    }
    const props = isPlainObject(schema.properties) ? schema.properties : {};
    for (const [key, propSchema] of Object.entries(props)) {
      if (Object.hasOwn(value, key)) errors.push(...validateAgainstSchema(value[key], propSchema, `${trail}.${key}`));
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(props, key)) errors.push(`${trail}: недопустимое поле "${key}"`);
      }
    } else if (isPlainObject(schema.additionalProperties)) {
      for (const [key, child] of Object.entries(value)) {
        if (!Object.hasOwn(props, key)) errors.push(...validateAgainstSchema(child, schema.additionalProperties, `${trail}.${key}`));
      }
    }
  }
  if (Array.isArray(schema.allOf)) {
    for (const branch of schema.allOf) errors.push(...validateAgainstSchema(value, branch, trail));
  }
  if (Array.isArray(schema.anyOf)) {
    const matches = schema.anyOf.filter((branch) => validateAgainstSchema(value, branch, trail).length === 0);
    if (matches.length === 0) errors.push(`${trail}: значение не соответствует ни одной ветке anyOf`);
  }
  if (Array.isArray(schema.oneOf)) {
    const matches = schema.oneOf.filter((branch) => validateAgainstSchema(value, branch, trail).length === 0);
    if (matches.length !== 1) errors.push(`${trail}: ожидается ровно одна ветка oneOf (совпало ${matches.length})`);
  }
  return errors;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

/**
 * Валидирует схемы каталога и реальные данные библиотеки: mode.json,
 * демо-профили, routing policy, policy-слои и proposal из eval/cases.json.
 */
export function validateLibrarySchemas(libraryRoot) {
  const root = path.resolve(libraryRoot);
  const schemaDir = path.join(root, 'catalog', 'schemas');
  const errors = [];
  const checked = { schemas: 0, modes: 0, profiles: 0, policies: 0, flows: 0, rulesets: 0, proposals: 0 };
  const schemas = {};
  for (const file of SCHEMA_FILES) {
    const full = path.join(schemaDir, file);
    if (!fs.existsSync(full)) {
      errors.push(`schema ${file}: файл не найден (${full})`);
      continue;
    }
    try {
      const schema = readJson(full);
      if (!isPlainObject(schema) || typeof schema.$schema !== 'string' || typeof schema.$id !== 'string' || !isPlainObject(schema.properties)) {
        errors.push(`schema ${file}: некорректная структура JSON Schema`);
        continue;
      }
      schemas[file] = schema;
      checked.schemas += 1;
    } catch (error) {
      errors.push(`schema ${file}: ${error.message}`);
    }
  }
  const get = (file) => schemas[file] ?? null;

  const modeSchema = get('mode.schema.json');
  const modesDir = path.join(root, 'catalog', 'modes');
  if (modeSchema && fs.existsSync(modesDir)) {
    for (const entry of fs.readdirSync(modesDir, { withFileTypes: true }).filter((item) => item.isDirectory())) {
      const file = path.join(modesDir, entry.name, 'mode.json');
      if (!fs.existsSync(file)) continue;
      try {
        const value = readJson(file);
        checked.modes += 1;
        for (const error of validateAgainstSchema(value, modeSchema, '$')) errors.push(`mode ${entry.name}: ${error}`);
      } catch (error) {
        errors.push(`mode ${entry.name}: ${error.message}`);
      }
    }
  }

  const profileSchema = get('profile.schema.json');
  const profilesDir = path.join(root, 'catalog', 'projects');
  if (profileSchema && fs.existsSync(profilesDir)) {
    for (const name of fs.readdirSync(profilesDir).filter((item) => item.endsWith('.json') && !item.startsWith('_'))) {
      try {
        const value = readJson(path.join(profilesDir, name));
        checked.profiles += 1;
        for (const error of validateAgainstSchema(value, profileSchema, '$')) errors.push(`project ${name}: ${error}`);
      } catch (error) {
        errors.push(`project ${name}: ${error.message}`);
      }
    }
  }
  const localProfile = path.join(root, '.agent', 'modes', 'profile.json');
  if (profileSchema && fs.existsSync(localProfile)) {
    try {
      const value = readJson(localProfile);
      checked.profiles += 1;
      for (const error of validateAgainstSchema(value, profileSchema, '$')) errors.push(`local profile: ${error}`);
    } catch (error) {
      errors.push(`local profile: ${error.message}`);
    }
  }

  const flowSchema = get('flow.schema.json');
  const flowsDir = path.join(root, 'catalog', 'flows');
  if (flowSchema && fs.existsSync(flowsDir)) {
    for (const entry of fs.readdirSync(flowsDir, { withFileTypes: true }).filter((item) => item.isDirectory())) {
      const file = path.join(flowsDir, entry.name, 'flow.json');
      if (!fs.existsSync(file)) continue;
      try {
        const value = readJson(file);
        checked.flows += 1;
        for (const error of validateAgainstSchema(value, flowSchema, '$')) errors.push(`flow ${entry.name}: ${error}`);
      } catch (error) {
        errors.push(`flow ${entry.name}: ${error.message}`);
      }
    }
  }

  const rulesetSchema = get('ruleset.schema.json');
  const rulesetsDir = path.join(root, 'catalog', 'rulesets');
  if (rulesetSchema && fs.existsSync(rulesetsDir)) {
    for (const entry of fs.readdirSync(rulesetsDir, { withFileTypes: true }).filter((item) => item.isDirectory())) {
      const file = path.join(rulesetsDir, entry.name, 'ruleset.json');
      if (!fs.existsSync(file)) continue;
      try {
        const value = readJson(file);
        checked.rulesets += 1;
        for (const error of validateAgainstSchema(value, rulesetSchema, '$')) errors.push(`ruleset ${entry.name}: ${error}`);
      } catch (error) {
        errors.push(`ruleset ${entry.name}: ${error.message}`);
      }
    }
  }

  const routingSchema = get('routing-policy.schema.json');
  const routingFile = path.join(root, 'catalog', 'routing', 'policy.json');
  if (routingSchema && fs.existsSync(routingFile)) {
    try {
      const value = readJson(routingFile);
      checked.policies += 1;
      for (const error of validateAgainstSchema(value, routingSchema, '$')) errors.push(`routing policy: ${error}`);
    } catch (error) {
      errors.push(`routing policy: ${error.message}`);
    }
  }

  const policySchema = get('policy.schema.json');
  if (policySchema) {
    checked.policies += 1;
    for (const error of validateAgainstSchema(DEFAULT_POLICY, policySchema, '$')) errors.push(`default policy: ${error}`);
    const localPolicy = path.join(root, '.agent', 'modes', 'policy.json');
    if (fs.existsSync(localPolicy)) {
      try {
        const value = readJson(localPolicy);
        checked.policies += 1;
        for (const error of validateAgainstSchema(value, policySchema, '$')) errors.push(`local policy: ${error}`);
      } catch (error) {
        errors.push(`local policy: ${error.message}`);
      }
    }
  }

  const proposalSchema = get('proposal.schema.json');
  const casesFile = path.join(root, 'eval', 'cases.json');
  if (proposalSchema && fs.existsSync(casesFile)) {
    try {
      const cases = readJson(casesFile);
      for (const item of Array.isArray(cases.cases) ? cases.cases : []) {
        if (item?.proposal === undefined) continue;
        checked.proposals += 1;
        for (const error of validateAgainstSchema(item.proposal, proposalSchema, '$')) errors.push(`proposal ${item.id ?? '?'}: ${error}`);
      }
    } catch (error) {
      errors.push(`eval cases: ${error.message}`);
    }
  }

  return { ok: errors.length === 0, checked, errors };
}
