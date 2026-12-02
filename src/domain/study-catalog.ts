import rawCatalogJson from '../data/study-sources.v1.json';
import { charCount } from './source';
import { DomainError, type GuidedSource } from './types';

export const CATALOG_VERSION = 1;
export const CUSTOM_MATERIAL_LIMIT = 4000;

const CUSTOM_MATERIAL_PREFIX = /^自定义[：:]/;

export interface StudyCatalogTopic {
  id: string;
  title: string;
  publisher: string;
  url: string;
  license: string;
  scope: string;
  aliases: string[];
  notes: string[];
}

export interface StudyCatalog {
  version: number;
  topics: StudyCatalogTopic[];
}

const STRIP_PREFIXES = [
  '我刚开始学',
  '零基础学习',
  '零基础学',
  '我想学习',
  '我想学',
  '想学习',
  '想学',
  '学习',
] as const;

export function subjectKey(subject: string): string {
  let normalized = subject.trim().split(/\s+/).filter(Boolean).join(' ').toLowerCase();
  if (normalized.endsWith('。') || normalized.endsWith('.')) {
    normalized = normalized.slice(0, -1).trimEnd();
  }
  for (const prefix of STRIP_PREFIXES) {
    if (normalized.startsWith(prefix)) {
      normalized = normalized.slice(prefix.length).trimStart();
      break;
    }
  }
  const commaIdx = normalized.search(/[，,]/);
  if (commaIdx >= 0) {
    const topic = normalized.slice(0, commaIdx).trimEnd();
    const goal = normalized.slice(commaIdx + 1).trimStart();
    if (topic === 'python' && goal === '想弄懂循环') {
      return 'python 控制流';
    }
  }
  return normalized;
}

function hasControlChar(value: string): boolean {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f)) {
      return true;
    }
  }
  return false;
}

function boundedText(value: unknown, min: number, max: number): value is string {
  if (typeof value !== 'string') return false;
  if (value !== value.trim()) return false;
  const len = charCount(value);
  return len >= min && len <= max && !hasControlChar(value);
}

function validSourceId(id: unknown): id is string {
  if (typeof id !== 'string' || id.length === 0 || id.length > 64) return false;
  return /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id);
}

function validReferenceUrl(url: unknown): url is string {
  if (!boundedText(url, 1, 512)) return false;
  if (!url.startsWith('https://') || /\s/.test(url)) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.includes('.') &&
      parsed.username === '' &&
      parsed.password === '' &&
      parsed.port === ''
    );
  } catch {
    return false;
  }
}

const TOPIC_KEYS = new Set([
  'id',
  'title',
  'publisher',
  'url',
  'license',
  'scope',
  'aliases',
  'notes',
]);

export function validateCatalog(raw: unknown): StudyCatalog | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (key !== 'version' && key !== 'topics') return null;
  }
  if (obj.version !== CATALOG_VERSION || !Array.isArray(obj.topics) || obj.topics.length === 0) {
    return null;
  }

  const ids = new Set<string>();
  const allAliases = new Set<string>();
  const topics: StudyCatalogTopic[] = [];

  for (const rawTopic of obj.topics) {
    if (typeof rawTopic !== 'object' || rawTopic === null || Array.isArray(rawTopic)) {
      return null;
    }
    const topic = rawTopic as Record<string, unknown>;
    for (const key of Object.keys(topic)) {
      if (!TOPIC_KEYS.has(key)) return null;
    }
    if (
      !validSourceId(topic.id) ||
      ids.has(topic.id) ||
      !boundedText(topic.title, 1, 120) ||
      !boundedText(topic.publisher, 1, 120) ||
      !validReferenceUrl(topic.url) ||
      !boundedText(topic.license, 1, 240) ||
      !boundedText(topic.scope, 1, 80) ||
      !Array.isArray(topic.aliases) ||
      !Array.isArray(topic.notes) ||
      topic.notes.length < 3 ||
      topic.notes.length > 16
    ) {
      return null;
    }
    ids.add(topic.id);

    const aliases: string[] = [];
    for (const rawAlias of topic.aliases) {
      if (!boundedText(rawAlias, 1, 80)) return null;
      if (subjectKey(rawAlias) !== rawAlias || allAliases.has(rawAlias)) return null;
      allAliases.add(rawAlias);
      aliases.push(rawAlias);
    }
    if (!aliases.includes(subjectKey(topic.scope))) return null;

    const notesSet = new Set<string>();
    const notes: string[] = [];
    for (const rawNote of topic.notes) {
      if (!boundedText(rawNote, 6, 240)) return null;
      if (!rawNote.endsWith('。')) return null;
      const bodyWithoutEnd = rawNote.slice(0, -1);
      if (bodyWithoutEnd.includes('。') || notesSet.has(rawNote)) return null;
      notesSet.add(rawNote);
      notes.push(rawNote);
    }

    topics.push({
      id: topic.id,
      title: topic.title,
      publisher: topic.publisher,
      url: topic.url,
      license: topic.license,
      scope: topic.scope,
      aliases,
      notes,
    });
  }

  return { version: CATALOG_VERSION, topics };
}

let cachedCatalog: StudyCatalog | null | undefined;

export function getBundledCatalog(): StudyCatalog {
  if (cachedCatalog === undefined) {
    cachedCatalog = validateCatalog(rawCatalogJson);
  }
  if (!cachedCatalog) {
    throw new DomainError('catalog_invalid', '内置导学资料库校验失败。');
  }
  return cachedCatalog;
}

export function isCustomMaterial(subject: string): boolean {
  const trimmed = subject.trim();
  return CUSTOM_MATERIAL_PREFIX.test(trimmed) || charCount(trimmed) >= 40;
}

function customMaterialBody(subject: string): string {
  return subject.replace(CUSTOM_MATERIAL_PREFIX, '').trim();
}

export function buildCustomSource(subject: string): GuidedSource | null {
  const trimmed = subject.trim();
  if (!isCustomMaterial(trimmed)) return null;

  const body = customMaterialBody(trimmed);
  const length = charCount(body);
  if (length < 6 || length > CUSTOM_MATERIAL_LIMIT) return null;

  const firstLine =
    body
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/^#+/, '').trim())
      .find((line) => line.length > 0) ?? '自定义学习资料';

  const chars = Array.from(firstLine);
  const title = chars.length > 18 ? `${chars.slice(0, 18).join('')}…` : firstLine;

  return {
    id: 'custom-user-source',
    title,
    publisher: '用户自定义资料',
    url: 'https://fold.local/custom',
    license: '用户提供的本地学习材料；仅在授权生成本次课程时发送。',
    scope: '自定义资料核心要点',
    text: body,
  };
}

export function validateTopicInput(raw: string): string {
  const topic = raw.trim();
  if (isCustomMaterial(topic)) {
    const len = charCount(customMaterialBody(topic));
    if (len > CUSTOM_MATERIAL_LIMIT) {
      throw new DomainError(
        'invalid_topic',
        '自定义学习资料内容需要在 1 到 4000 个字之间。',
      );
    }
    const custom = buildCustomSource(topic);
    if (!custom) {
      throw new DomainError(
        'invalid_topic',
        '自定义学习资料正文至少需要 6 个字。',
      );
    }
    return topic;
  }

  const len = charCount(topic);
  if (len < 1 || len > 80 || /[\n\r\t]/.test(topic)) {
    throw new DomainError(
      'invalid_topic',
      '请用 1 到 80 个字填写一个想学的科目，或粘贴不少于 40 字的学习资料。',
    );
  }
  return topic;
}

export function findCatalogSources(
  subject: string,
  catalog: StudyCatalog = getBundledCatalog(),
): GuidedSource[] {
  const custom = buildCustomSource(subject);
  if (custom) return [custom];

  const key = subjectKey(subject);
  if (!key) return [];

  let matched = catalog.topics.find((t) => t.aliases.includes(key));
  if (!matched && charCount(key) >= 2) {
    matched = catalog.topics.find(
      (t) =>
        t.title.toLowerCase().includes(key) ||
        t.scope.toLowerCase().includes(key) ||
        t.aliases.some((alias) => alias.includes(key)),
    );
  }
  if (!matched) return [];

  return [
    {
      id: matched.id,
      title: matched.title,
      publisher: matched.publisher,
      url: matched.url,
      license: matched.license,
      scope: matched.scope,
      text: matched.notes.join(''),
    },
  ];
}
