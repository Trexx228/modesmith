import fs from 'node:fs';
import path from 'node:path';
import { UserError } from './util.mjs';

export const METHOD_STATUSES = new Set(['active', 'stale', 'deprecated', 'draft']);
export const METHOD_RISKS = new Set(['low', 'medium', 'high']);

// Экспертная ревизия высокорискового метода: владелец или явный эксперт.
const EXPERT_REVIEW_RE = /^(?:owner-review|expert-review)(?:[-:].*)?$/;

export function isExpertReviewed(method) {
  const by = method?.revision?.reviewedBy;
  return typeof by === 'string' && EXPERT_REVIEW_RE.test(by.trim());
}

export function isHighRiskMethod(method) {
  return method?.risk === 'high';
}

/**
 * Политика высокорисковых методов: активный high-risk метод обязан иметь
 * экспертную ревизию; без неё допустим только draft с предупреждением.
 */
export function highRiskPolicy(method) {
  if (!isHighRiskMethod(method)) return null;
  if (isExpertReviewed(method)) return null;
  if (method.status === 'active') {
    return {
      code: 'HIGH_RISK_UNREVIEWED',
      violation: true,
      warning: `Высокорисковый метод "${method.id}" активен без экспертной ревизии: нужен reviewedBy "owner-review"/"expert-review" или статус draft.`,
    };
  }
  if (method.status === 'draft') {
    return {
      code: 'HIGH_RISK_DRAFT',
      violation: false,
      warning: `Высокорисковый метод "${method.id}" в статусе draft: требует экспертной проверки до активного использования; не используйте как единственное основание решений.`,
    };
  }
  return null;
}

export function methodPolicyWarning(method) {
  const policy = highRiskPolicy(method);
  return policy?.warning ?? null;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new UserError(`Не удалось прочитать ${file}: ${error.message}`, 'METHODS_READ_ERROR');
  }
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim().length > 0);
}

function parseCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null;
  return date;
}

function isDate(value) {
  return parseCalendarDate(value) !== null;
}

function normalizeDate(value, field = 'now') {
  let raw;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw new UserError(`Некорректная дата ${field}: invalid Date.`, 'BAD_ARGS');
    }
    raw = value.toISOString().slice(0, 10);
  } else {
    raw = value;
  }
  if (!parseCalendarDate(raw)) {
    throw new UserError(
      `Некорректная дата ${field}: "${String(value)}". Ожидается реальная календарная дата в формате YYYY-MM-DD.`,
      'BAD_ARGS',
    );
  }
  return raw;
}

function normalizeQuery(value) {
  return String(value ?? '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length >= 3);
}

export function methodsRoot(libraryRoot) {
  return path.join(path.resolve(libraryRoot), 'catalog', 'methods');
}

export function authoritiesFile(libraryRoot) {
  return path.join(path.resolve(libraryRoot), 'catalog', 'authorities', 'sources.json');
}

/**
 * Загружает полную библиотеку методов: таксономию доменов, реестр авторитетных
 * источников и доменные паки методов.
 */
export function loadMethodCatalog(libraryRoot) {
  const root = path.resolve(libraryRoot);
  const taxonomyFile = path.join(methodsRoot(root), 'taxonomy.json');
  const taxonomy = readJson(taxonomyFile);
  const authoritiesData = readJson(authoritiesFile(root));
  const authorities = Array.isArray(authoritiesData.authorities) ? authoritiesData.authorities : [];
  const domains = Array.isArray(taxonomy.domains) ? taxonomy.domains : [];
  const packs = [];
  const methods = {};
  for (const domain of domains) {
    const packFile = path.join(methodsRoot(root), domain.id, 'pack.json');
    if (!fs.existsSync(packFile)) continue;
    const pack = readJson(packFile);
    packs.push({ ...pack, _file: packFile });
    for (const method of pack.methods ?? []) {
      methods[method.id] = { ...method, domain: method.domain ?? pack.domain, _packFile: packFile };
    }
  }
  return {
    root,
    taxonomy,
    authoritiesData,
    authorities,
    domains,
    packs,
    methods,
    files: { taxonomy: taxonomyFile, authorities: authoritiesFile(root) },
  };
}

export function validateMethodCatalog(catalog) {
  const errors = [];
  const warnings = [];
  const domainIds = new Set();
  for (const domain of catalog.domains) {
    if (!isNonEmptyString(domain.id)) errors.push('taxonomy: домен без id');
    else if (domainIds.has(domain.id)) errors.push(`taxonomy: домен "${domain.id}" повторяется`);
    else domainIds.add(domain.id);
    if (!isNonEmptyString(domain.title)) errors.push(`taxonomy: домен "${domain.id}" без title`);
    if (!isNonEmptyString(domain.description)) errors.push(`taxonomy: домен "${domain.id}" без description`);
  }
  if (domainIds.size === 0) errors.push('taxonomy: нет доменов');

  const authorityIds = new Set();
  for (const authority of catalog.authorities) {
    if (!isNonEmptyString(authority.id)) errors.push('authorities: запись без id');
    else if (authorityIds.has(authority.id)) errors.push(`authorities: id "${authority.id}" повторяется`);
    else authorityIds.add(authority.id);
    if (!isNonEmptyString(authority.name)) errors.push(`authorities: "${authority.id}" без name`);
    if (!isStringArray(authority.works ?? []) || (authority.works ?? []).length === 0) {
      errors.push(`authorities: "${authority.id}" должен иметь непустой works`);
    }
    if (!Array.isArray(authority.domains) || authority.domains.some((domain) => !domainIds.has(domain))) {
      errors.push(`authorities: "${authority.id}" ссылается на неизвестный домен`);
    }
  }

  const seenMethods = new Set();
  const packDomains = new Map();
  for (const pack of catalog.packs) {
    if (!isNonEmptyString(pack.domain) || !domainIds.has(pack.domain)) {
      errors.push(`methods: пак ${path.basename(pack._file)} ссылается на неизвестный домен "${pack.domain}"`);
    }
    if (packDomains.has(pack.domain)) errors.push(`methods: домен "${pack.domain}" имеет несколько паков`);
    packDomains.set(pack.domain, pack);
    if (!Array.isArray(pack.methods) || pack.methods.length === 0) {
      errors.push(`methods: пак "${pack.domain}" не содержит методов`);
      continue;
    }
    for (const method of pack.methods) {
      const prefix = `method "${method.id ?? '?'}"`;
      if (!isNonEmptyString(method.id)) errors.push(`${prefix}: нет id`);
      else if (seenMethods.has(method.id)) errors.push(`${prefix}: id повторяется`);
      else seenMethods.add(method.id);
      if (!isNonEmptyString(method.name)) errors.push(`${prefix}: нет name`);
      if (!isNonEmptyString(method.summary)) errors.push(`${prefix}: нет summary`);
      if (!isStringArray(method.whenToUse) || method.whenToUse.length === 0) errors.push(`${prefix}: нет whenToUse`);
      if (!isStringArray(method.whenNotToUse ?? [])) errors.push(`${prefix}: whenNotToUse должен быть массивом`);
      if (!isStringArray(method.steps) || method.steps.length === 0) errors.push(`${prefix}: нет steps`);
      if (!isStringArray(method.antiPatterns) || method.antiPatterns.length === 0) errors.push(`${prefix}: нет antiPatterns`);
      if (!isStringArray(method.qualityCriteria) || method.qualityCriteria.length === 0) errors.push(`${prefix}: нет qualityCriteria`);
      if (!Array.isArray(method.authorityIds) || method.authorityIds.length === 0) errors.push(`${prefix}: нет authorityIds`);
      else {
        for (const authorityId of method.authorityIds) {
          if (!authorityIds.has(authorityId)) errors.push(`${prefix}: неизвестный authorityId "${authorityId}"`);
        }
      }
      if (!METHOD_RISKS.has(method.risk)) errors.push(`${prefix}: risk должен быть low|medium|high`);
      if (!METHOD_STATUSES.has(method.status)) errors.push(`${prefix}: status должен быть active|stale|deprecated|draft`);
      if ((method.domain ?? pack.domain) !== pack.domain) errors.push(`${prefix}: domain не совпадает с доменом пака`);
      const revision = method.revision;
      if (!revision || typeof revision !== 'object') {
        errors.push(`${prefix}: нет revision`);
      } else {
        for (const field of ['version', 'reviewedBy']) {
          if (!isNonEmptyString(revision[field])) errors.push(`${prefix}: revision.${field} пуст`);
        }
        for (const field of ['addedAt', 'reviewedAt', 'reviewDueAt']) {
          if (!isDate(revision[field])) errors.push(`${prefix}: revision.${field} должен быть датой YYYY-MM-DD`);
        }
        if (isDate(revision.reviewedAt) && isDate(revision.reviewDueAt) && revision.reviewDueAt < revision.reviewedAt) {
          errors.push(`${prefix}: reviewDueAt раньше reviewedAt`);
        }
      }
      const riskPolicy = highRiskPolicy(method);
      if (riskPolicy?.violation) {
        errors.push(`${prefix}: ${riskPolicy.warning}`);
      } else if (riskPolicy?.warning) {
        warnings.push(`${prefix}: ${riskPolicy.warning}`);
      }
    }
  }
  for (const domainId of domainIds) {
    if (!packDomains.has(domainId)) errors.push(`methods: у домена "${domainId}" нет пака методов`);
  }
  return { ok: errors.length === 0, errors, warnings };
}

export function getMethod(catalog, id) {
  return typeof id === 'string' && Object.hasOwn(catalog.methods ?? {}, id) ? catalog.methods[id] : null;
}

export function methodRefsOf(mode, stageId = null) {
  const refs = [...(Array.isArray(mode?.methodRefs) ? mode.methodRefs : [])];
  const stage = (mode?.stages ?? []).find((item) => item.id === stageId);
  if (stage && Array.isArray(stage.methodRefs)) refs.push(...stage.methodRefs);
  return [...new Set(refs)];
}

export function methodsForMode(catalog, mode, stageId = null) {
  return methodRefsOf(mode, stageId)
    .map((id) => getMethod(catalog, id))
    .filter(Boolean);
}

/**
 * Компактный индекс для decision: полный текст метода загружается через
 * get_method(id) (или CLI methods show), чтобы не раздувать ответы plan/route.
 */
export function compactMethods(methods) {
  return methods.map((method) => {
    const warning = methodPolicyWarning(method);
    return {
      id: method.id,
      name: method.name,
      domain: method.domain,
      summary: method.summary,
      risk: method.risk,
      status: method.status,
      ...(typeof method.score === 'number' ? { score: method.score } : {}),
      ...(Array.isArray(method.matched) ? { matched: method.matched } : {}),
      ...(warning ? { warning } : {}),
      detail: 'get_method',
    };
  });
}

/**
 * Компактный индекс для MCP list_methods: без summary/authorityIds, полный
 * текст доступен через search_methods/get_method. Одно предупреждение на метод.
 */
export function compactMethodList(methods) {
  return methods.map((method) => {
    const warning = methodPolicyWarning(method);
    return {
      id: method.id,
      name: method.name,
      domain: method.domain,
      risk: method.risk,
      status: method.status,
      reviewDueAt: method.reviewDueAt ?? null,
      ...(warning ? { warning } : {}),
      detail: 'get_method',
    };
  });
}

export function validateModeMethodRefs(lib, catalog) {
  const errors = [];
  for (const [modeId, mode] of Object.entries(lib.modes ?? {})) {
    const refs = methodRefsOf(mode);
    if (refs.length === 0) errors.push(`mode ${modeId}: не задан methodRefs`);
    for (const ref of refs) {
      if (!getMethod(catalog, ref)) errors.push(`mode ${modeId}: неизвестный methodRef "${ref}"`);
    }
    for (const stage of mode.stages ?? []) {
      for (const ref of stage.methodRefs ?? []) {
        if (!getMethod(catalog, ref)) errors.push(`mode ${modeId} stage ${stage.id}: неизвестный methodRef "${ref}"`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

export function listMethods(catalog, { domain = null, status = null } = {}) {
  return Object.values(catalog.methods)
    .filter((method) => !domain || method.domain === domain)
    .filter((method) => !status || method.status === status)
    .map((method) => ({
      id: method.id,
      name: method.name,
      domain: method.domain,
      summary: method.summary,
      risk: method.risk,
      status: method.status,
      reviewDueAt: method.revision?.reviewDueAt,
      authorityIds: method.authorityIds,
      ...(() => {
        const warning = methodPolicyWarning(method);
        return warning ? { warning } : {};
      })(),
    }))
    .sort((a, b) => a.domain.localeCompare(b.domain) || a.name.localeCompare(b.name));
}

export function searchMethods(catalog, { query = '', domain = null } = {}) {
  const tokens = normalizeQuery(query);
  const results = [];
  for (const method of Object.values(catalog.methods)) {
    if (domain && method.domain !== domain) continue;
    const haystack = [
      method.id,
      method.name,
      method.summary,
      ...(method.whenToUse ?? []),
      ...(method.steps ?? []),
      ...(method.antiPatterns ?? []),
      ...(method.qualityCriteria ?? []),
    ].join(' ').toLowerCase();
    const matched = tokens.filter((token) => haystack.includes(token));
    const score = tokens.length === 0 ? 1 : Number((matched.length / tokens.length).toFixed(3));
    if (tokens.length > 0 && matched.length === 0) continue;
    results.push({ ...method, score, matched });
  }
  return results.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

export function revisionReport(catalog, { now = new Date(), compact = false } = {}) {
  const today = normalizeDate(now, 'now');
  const items = Object.values(catalog.methods).map((method) => {
    const due = method.revision?.reviewDueAt ?? null;
    const dueTime = due ? Date.parse(`${due}T00:00:00Z`) : NaN;
    const todayTime = Date.parse(`${today}T00:00:00Z`);
    const daysOverdue = Number.isNaN(dueTime) ? null : Math.floor((todayTime - dueTime) / 86400000);
    const overdue = daysOverdue !== null && daysOverdue > 0;
    return {
      id: method.id,
      name: method.name,
      domain: method.domain,
      status: method.status,
      risk: method.risk,
      reviewedBy: method.revision?.reviewedBy ?? null,
      expertReviewed: isExpertReviewed(method),
      reviewedAt: method.revision?.reviewedAt ?? null,
      reviewDueAt: due,
      overdue,
      daysOverdue: overdue ? daysOverdue : 0,
      policy: highRiskPolicy(method),
    };
  });
  const dueItems = items.filter((item) => item.overdue && item.status !== 'deprecated');
  const policyViolations = items
    .filter((item) => item.policy?.violation)
    .map((item) => ({
      id: item.id,
      domain: item.domain,
      code: item.policy.code,
      warning: item.policy.warning,
    }));
  const policyWarnings = items
    .filter((item) => item.policy && !item.policy.violation && item.policy.warning)
    .map((item) => ({ id: item.id, domain: item.domain, code: item.policy.code, warning: item.policy.warning }));
  // Одно предупреждение на метод: полный текст остаётся в policyWarnings/
  // policyViolations, а items[].policy хранит только код и флаг нарушения.
  const itemRows = items.map(({ policy, ...item }) => ({
    ...item,
    ...(policy ? { policy: { code: policy.code, violation: Boolean(policy.violation) } } : {}),
  }));
  const compactItemRows = itemRows
    .filter((item) => item.overdue || item.policy?.code)
    .map((item) => ({
      id: item.id,
      domain: item.domain,
      status: item.status,
      risk: item.risk,
      reviewDueAt: item.reviewDueAt,
      overdue: item.overdue,
      daysOverdue: item.daysOverdue,
      ...(item.policy?.code ? { policy: item.policy } : {}),
    }));
  return {
    ok: policyViolations.length === 0,
    today,
    summary: {
      total: items.length,
      active: items.filter((item) => item.status === 'active').length,
      stale: items.filter((item) => item.status === 'stale').length,
      deprecated: items.filter((item) => item.status === 'deprecated').length,
      draft: items.filter((item) => item.status === 'draft').length,
      due: dueItems.length,
      policyViolations: policyViolations.length,
      policyWarnings: policyWarnings.length,
      byDomain: Object.fromEntries(
        catalog.domains.map((domain) => [domain.id, items.filter((item) => item.domain === domain.id).length]),
      ),
    },
    policyViolations,
    policyWarnings,
    due: dueItems.sort((a, b) => b.daysOverdue - a.daysOverdue),
    ...(compact
      ? {
          items: compactItemRows,
          itemsTotal: itemRows.length,
          itemsOmitted: itemRows.length - compactItemRows.length,
        }
      : { items: itemRows }),
  };
}

function addDays(dateString, days) {
  const time = Date.parse(`${dateString}T00:00:00Z`) + days * 86400000;
  return new Date(time).toISOString().slice(0, 10);
}

/**
 * Обновляет ревизию метода в его доменном паке: дату проверки, следующую дату,
 * статус и заметку. Старая версия метода не удаляется из истории notes.
 */
export function reviewMethod({ libraryRoot, id, note, now = new Date(), intervalDays = 180, status = 'active' }) {
  if (!isNonEmptyString(note)) throw new UserError('review требует непустую заметку --note', 'BAD_ARGS');
  if (!Number.isInteger(intervalDays) || intervalDays < 1) {
    throw new UserError('intervalDays должен быть целым числом >= 1', 'BAD_ARGS');
  }
  if (!METHOD_STATUSES.has(status)) throw new UserError('Недопустимый статус метода', 'BAD_ARGS');
  const today = normalizeDate(now, 'now');
  const catalog = loadMethodCatalog(libraryRoot);
  const method = getMethod(catalog, id);
  if (!method) throw new UserError(`Метод "${id}" не найден`, 'METHOD_NOT_FOUND');
  const packFile = method._packFile;
  const pack = readJson(packFile);
  const target = pack.methods.find((item) => item.id === id);
  target.status = status;
  target.revision = {
    ...target.revision,
    version: String(target.revision?.version ?? '1.0.0'),
    reviewedAt: today,
    reviewDueAt: addDays(today, intervalDays),
    reviewedBy: 'owner-review',
    notes: [
      ...(Array.isArray(target.revision?.notes) ? target.revision.notes : []),
      { at: today, note: note.trim(), intervalDays },
    ],
  };
  const tmp = `${packFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(pack, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, packFile);
  return { id, domain: pack.domain, status, reviewedAt: today, reviewDueAt: target.revision.reviewDueAt };
}

/**
 * Пакетная ревизия методов: явные ids и/или все просроченные (`due: true`).
 * С `dryRun: true` ничего не записывает и возвращает выбранные методы.
 */
export function reviewMethods({
  libraryRoot,
  ids = [],
  due = false,
  note,
  now = new Date(),
  intervalDays = 180,
  status = 'active',
  dryRun = false,
} = {}) {
  if (!Number.isInteger(intervalDays) || intervalDays < 1) {
    throw new UserError('intervalDays должен быть целым числом >= 1', 'BAD_ARGS');
  }
  if (!METHOD_STATUSES.has(status)) throw new UserError('Неизвестный статус метода', 'BAD_ARGS');
  if (!dryRun && !isNonEmptyString(note)) {
    throw new UserError('review требует непустую заметку --note', 'BAD_ARGS');
  }
  const today = normalizeDate(now, 'now');
  const catalog = loadMethodCatalog(libraryRoot);
  const selected = [];
  const add = (id) => {
    if (typeof id !== 'string' || !id.trim()) return;
    const clean = id.trim();
    if (!getMethod(catalog, clean)) throw new UserError(`Метод "${clean}" не найден`, 'METHOD_NOT_FOUND');
    if (!selected.includes(clean)) selected.push(clean);
  };
  if (due) {
    const report = revisionReport(catalog, { now: today });
    for (const item of report.due) add(item.id);
  }
  for (const id of Array.isArray(ids) ? ids : []) add(id);
  if (selected.length === 0) {
    return { ok: true, dryRun: Boolean(dryRun), today, intervalDays, status, reviewed: [] };
  }
  if (dryRun) {
    const reviewed = selected.map((id) => {
      const method = getMethod(catalog, id);
      return {
        id,
        domain: method.domain,
        status: method.status,
        currentStatus: method.status,
        reviewedAt: method.revision?.reviewedAt ?? null,
        reviewDueAt: method.revision?.reviewDueAt ?? null,
        nextStatus: status,
        nextReviewDueAt: addDays(today, intervalDays),
      };
    });
    return { ok: true, dryRun: true, today, intervalDays, status, reviewed };
  }
  const reviewed = selected.map((id) => reviewMethod({
    libraryRoot,
    id,
    note,
    now: today,
    intervalDays,
    status,
  }));
  return { ok: true, dryRun: false, today, intervalDays, status, reviewed };
}
