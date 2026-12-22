/** The bridge from Ontology Maker into Microsoft's Playground. */
import type { Ontology } from '../../data/ontology';
import { navigate } from '../../lib/router';
import { parseRDF } from '../../lib/rdf/parser';
import { serializeToRDF } from '../../lib/rdf/serializer';
import { useAppStore } from '../../store/appStore';
import { ENTITY_COLORS, useDesignerStore } from '../../store/designerStore';
import type { Draft } from './normalize';

/** Keys of the entities, properties and relationships the user unticked. */
export type Excluded = ReadonlySet<string>;

/** Icons the designer also offers, so they show as selected there. */
const ICONS: [RegExp, string][] = [
  [/customer|client|person|people|user|employee|staff|member|patient|student|contact|manager|agent|owner/i, '👤'],
  [/payment|refund|invoice|price|fee|account|transaction|card|billing/i, '💳'],
  [/order|cart|basket|purchase|sale/i, '🛒'],
  [/product|item|parcel|package|shipment|stock|good|asset/i, '📦'],
  [/company|supplier|vendor|store|shop|branch|department|organi[sz]ation|warehouse|office/i, '🏢'],
  [/policy|contract|document|report|form|request|claim|return|rule/i, '📋'],
  [/country|region|location|address|site|web/i, '🌐'],
];

const iconFor = (name: string) => ICONS.find(([pattern]) => pattern.test(name))?.[1] ?? '🏷️';

/** Drops unticked items, and relationships that lost one of their ends. */
export function buildOntology(draft: Draft, excluded: Excluded): Ontology {
  const entities = draft.entities.filter(({ id }) => !excluded.has(id));
  const kept = new Set(entities.map(({ id }) => id));
  return {
    name: draft.name,
    description: draft.description,
    entityTypes: entities.map(({ id, name, description, properties }, index) => ({
      id,
      name,
      description,
      icon: iconFor(name),
      color: ENTITY_COLORS[index % ENTITY_COLORS.length],
      properties: properties
        .filter((property) => property.isIdentifier || !excluded.has(property.key))
        .map((property) => ({
          name: property.name,
          type: property.type,
          description: property.description,
          ...(property.isIdentifier ? { isIdentifier: true } : {}),
          ...(property.unit ? { unit: property.unit } : {}),
          ...(property.values ? { values: property.values } : {}),
        })),
    })),
    relationships: draft.relationships
      .filter(({ id, from, to }) => !excluded.has(id) && kept.has(from) && kept.has(to))
      .map(({ id, name, from, to, cardinality, description }) => ({ id, name, from, to, cardinality, description })),
  };
}

/**
 * Opens RDF/XML in the designer as a plain, fully editable draft.
 *
 * The Playground's own import keeps the source RDF attached, which locks most
 * editing. Leaving the source out is what keeps everything editable here.
 */
export function openFromRdf(rdf: string): void {
  const { ontology } = parseRDF(rdf);
  // Source details would mark a later export as derived from another file.
  delete ontology.rdfMetadata;
  // The Playground gets it too. Otherwise its Designer button would replace
  // this draft with whichever ontology was open there before.
  useAppStore.getState().loadOntology(ontology);
  useDesignerStore.getState().loadDraft(ontology);
  navigate({ page: 'designer' });
}

export function openDraft(draft: Draft, excluded: Excluded): void {
  openFromRdf(serializeToRDF(buildOntology(draft, excluded)));
}

export function designerHasEdits(): boolean {
  return useDesignerStore.getState()._past.length > 0;
}
