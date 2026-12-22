/**
 * Turns the AI's reply into a draft that already follows the Playground's
 * rules, and records every fix so the review page can show it.
 */
import type { Property, Relationship } from '../../data/ontology';

export const MAX_ENTITIES = 30;
const MAX_NAME = 26;

interface Sourced {
  /** The sentence or column this came from, when it really is in the document. */
  source?: string;
  suggested: boolean;
}

export interface DraftProperty extends Property, Sourced {
  key: string;
}

export interface DraftEntity extends Sourced {
  id: string;
  name: string;
  description: string;
  properties: DraftProperty[];
}

export interface DraftRelationship extends Sourced {
  id: string;
  name: string;
  from: string;
  to: string;
  cardinality: Relationship['cardinality'];
  description: string;
}

export interface Draft {
  name: string;
  description: string;
  entities: DraftEntity[];
  relationships: DraftRelationship[];
  /** What was changed or dropped, in plain words. */
  notices: string[];
}

export interface SourceDocument {
  text: string;
  tabular: boolean;
}

type Json = Record<string, unknown>;

const records = (value: unknown): Json[] => (Array.isArray(value)
  ? value.filter((item): item is Json => typeof item === 'object' && item !== null && !Array.isArray(item))
  : []);

/** Plain one-line text without characters that XML can't hold. */
function plain(value: unknown, max = 500): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/[\p{Cc}\p{Cs}\uFFFE\uFFFF\s]+/gu, ' ').trim().slice(0, max).replace(/\p{Cs}$/u, '');
}

const upperFirst = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const lowerFirst = (word: string) => (/^[A-Z]{2}/.test(word) ? word : word.charAt(0).toLowerCase() + word.slice(1));

/** At most 26 letters, digits, hyphens and underscores, starting and ending with a letter or digit. */
export function cleanName(raw: string, style: 'entity' | 'member'): string {
  const words = raw
    .normalize('NFKD')
    .replace(/[\p{M}'’]/gu, '')
    .split(/[^A-Za-z0-9_-]+/)
    .filter(Boolean)
    .map((word, index) => (style === 'entity' || index > 0 ? upperFirst(word) : lowerFirst(word)));
  let name = '';
  for (const word of words) {
    if (name && name.length + word.length > MAX_NAME) break;
    name += word;
  }
  return trimName(name.replace(/^[-_]+/, '').slice(0, MAX_NAME));
}

const trimName = (name: string) => name.replace(/^[-_]+|[-_]+$/g, '');

function unique(name: string, taken: (candidate: string) => boolean): string {
  let candidate = name;
  for (let number = 2; taken(candidate); number += 1) {
    const suffix = String(number);
    candidate = trimName(name.slice(0, MAX_NAME - suffix.length)) + suffix;
  }
  return candidate;
}

function describe(description: string, raw: string, name: string): string {
  if (raw.toLowerCase() === name.toLowerCase()) return description;
  return [description, `Named “${raw}” in the original.`].filter(Boolean).join(' ');
}

const TYPES: Record<string, Property['type']> = {
  string: 'string', text: 'string',
  integer: 'integer', int: 'integer',
  decimal: 'decimal', number: 'decimal', currency: 'decimal', money: 'decimal',
  double: 'double', float: 'double',
  date: 'date',
  datetime: 'datetime', timestamp: 'datetime',
  boolean: 'boolean', bool: 'boolean',
  enum: 'enum',
};

const CARDINALITIES: readonly Relationship['cardinality'][] = [
  'one-to-one', 'one-to-many', 'many-to-one', 'many-to-many',
];

/** Lets quotes match across line breaks, curly quotes and other punctuation. */
const comparable = (value: string) =>
  ` ${value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()} `;

export function createSourceChecker(document: SourceDocument): (quote: unknown) => Sourced {
  const haystack = comparable(document.text);
  const found = (quote: string) => {
    const needle = comparable(quote);
    return needle.trim() !== '' && haystack.includes(needle);
  };
  return (value) => {
    const quote = plain(value, 400);
    // Spreadsheet sources read "Orders > customer_id".
    const isReal = found(quote) || (document.tabular && quote !== '' && quote.split('>').every(found));
    return isReal ? { source: quote, suggested: false } : { suggested: true };
  };
}

export function normalizeDraft(reply: Json, document: SourceDocument): Draft {
  const checkSource = createSourceChecker(document);
  const notices: string[] = [];
  const entities: DraftEntity[] = [];
  /** Every spelling the AI used for an entity, so relationships can find it. */
  const idByName = new Map<string, string>();
  const lookupKey = (name: string) => comparable(name).replaceAll(' ', '');

  const proposed = records(reply.entities);
  if (proposed.length > MAX_ENTITIES) {
    notices.push(`The AI found ${proposed.length} entities. Only the first ${MAX_ENTITIES}, the most important, are kept.`);
  }
  proposed.slice(0, MAX_ENTITIES).forEach((item, index) => {
    const raw = plain(item.name, 200);
    const known = raw ? idByName.get(lookupKey(raw)) : undefined;
    const properties = readProperties(item.properties, checkSource);
    if (known) {
      const existing = entities.find((entity) => entity.id === known)!;
      const names = new Set(existing.properties.map((property) => property.name));
      existing.properties.push(...properties.filter((property) => !names.has(property.name)));
      return;
    }
    const cleaned = cleanName(raw, 'entity') || `Entity${index + 1}`;
    const name = unique(cleaned, (candidate) =>
      entities.some((entity) => toId(entity.name) === toId(candidate)));
    const id = toId(name);
    if (raw) idByName.set(lookupKey(raw), id);
    entities.push({
      id,
      name,
      description: describe(plain(item.description), raw || name, name),
      properties,
      ...checkSource(item.source),
    });
  });
  // Cleaned names only fill gaps, so they never take over another entity's spelling.
  for (const entity of entities) {
    if (!idByName.has(lookupKey(entity.name))) idByName.set(lookupKey(entity.name), entity.id);
  }

  entities.forEach(ensureIdentifier);
  separateConflictingTypes(entities, notices);
  for (const entity of entities) {
    for (const property of entity.properties) property.key = `${entity.id}/${property.name}`;
  }

  const relationships: DraftRelationship[] = [];
  const seen = new Set<string>();
  for (const item of records(reply.relationships)) {
    const raw = plain(item.name, 200);
    const fromName = plain(item.from, 200);
    const toName = plain(item.to, 200);
    const from = idByName.get(lookupKey(fromName));
    const to = idByName.get(lookupKey(toName));
    const missing = [!from && fromName, !to && toName].filter(Boolean);
    if (!from || !to) {
      notices.push(`Dropped the relationship “${fromName || '?'} ${raw || 'relates to'} ${toName || '?'}”, because ${
        missing.length ? `${missing.map((name) => `“${name}”`).join(' and ')} ${missing.length > 1 ? 'aren’t' : 'isn’t'} in the entity list` : 'one end is missing'
      }.`);
      continue;
    }
    const identity = `${from} ${lookupKey(raw)} ${to}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    // Different names can clean up to the same one, and both should stay.
    const name = unique(cleanName(raw, 'member') || 'relatesTo', (candidate) =>
      relationships.some((other) => other.from === from && other.to === to && other.name === candidate));
    const cardinality = CARDINALITIES.find((value) => value === item.cardinality) ?? 'one-to-many';
    relationships.push({
      id: `rel-${relationships.length + 1}-${toId(name)}`,
      name,
      from,
      to,
      cardinality,
      description: describe(plain(item.description), raw || name, name),
      ...checkSource(item.source),
    });
  }

  return {
    name: plain(reply.name, 100) || 'New ontology',
    description: plain(reply.description),
    entities,
    relationships,
    notices,
  };
}

/** The RDF writer joins entity and property with "_", so ids must not contain one. */
const toId = (name: string) => name.toLowerCase().replaceAll('_', '-');

function readProperties(value: unknown, checkSource: (quote: unknown) => Sourced): DraftProperty[] {
  const properties: DraftProperty[] = [];
  const rawNames = new Set<string>();
  for (const item of records(value)) {
    const raw = plain(item.name, 200);
    if (!raw || rawNames.has(raw.toLowerCase())) continue;
    rawNames.add(raw.toLowerCase());
    const name = unique(
      cleanName(raw, 'member') || `property${properties.length + 1}`,
      (candidate) => properties.some((property) => property.name.toLowerCase() === candidate.toLowerCase()),
    );
    const type = TYPES[plain(item.type).toLowerCase()] ?? 'string';
    const values = type === 'enum' && Array.isArray(item.values)
      // The RDF writer separates values with commas.
      ? [...new Set(item.values.map((entry) => plain(entry, 80).replace(/\s*,\s*/g, ' ')).filter(Boolean))]
      : [];
    const unit = plain(item.unit, 30);
    properties.push({
      key: '',
      name,
      type: type === 'enum' && values.length === 0 ? 'string' : type,
      ...(item.isIdentifier === true ? { isIdentifier: true } : {}),
      ...(unit ? { unit } : {}),
      ...(values.length ? { values } : {}),
      description: describe(plain(item.description), raw, name),
      ...checkSource(item.source),
    });
  }
  return properties;
}

/** Exactly one identifier for each entity, of a type the Playground accepts. */
function ensureIdentifier(entity: DraftEntity): void {
  const fallback = `${trimName(lowerFirst(entity.name).slice(0, MAX_NAME - 2))}Id`;
  const named = (name: string) =>
    entity.properties.find((property) => comparable(property.name).replaceAll(' ', '') === comparable(name).replaceAll(' ', ''));
  let identifier = entity.properties.find((property) => property.isIdentifier) ?? named(fallback) ?? named('id');
  if (!identifier) {
    identifier = {
      key: '',
      name: fallback,
      type: 'string',
      description: `Identifies one ${entity.name}.`,
      suggested: true,
    };
  }
  for (const property of entity.properties) delete property.isIdentifier;
  identifier.isIdentifier = true;
  if (identifier.type !== 'integer') {
    identifier.type = 'string';
    delete identifier.values;
  }
  entity.properties = [identifier, ...entity.properties.filter((property) => property !== identifier)];
}

function separateConflictingTypes(entities: DraftEntity[], notices: string[]): void {
  const typeByName = new Map<string, Property['type']>();
  for (const entity of entities) {
    for (const property of entity.properties) {
      const claimed = typeByName.get(property.name);
      if (claimed && claimed !== property.type) {
        const previous = property.name;
        const combined = cleanName(`${entity.name} ${previous}`, 'member');
        property.name = unique(combined === previous ? `${combined}2` : combined, (candidate) =>
          (typeByName.has(candidate) && typeByName.get(candidate) !== property.type)
          || entity.properties.some((other) => other !== property && other.name === candidate));
        notices.push(`Renamed “${previous}” on ${entity.name} to “${property.name}”, because another entity uses that name for a different type of data.`);
      }
      typeByName.set(property.name, property.type);
    }
  }
}
