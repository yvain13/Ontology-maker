import { beforeEach, describe, expect, it } from 'vitest';
import { parseRDF } from '../../lib/rdf/parser';
import { serializeToRDF } from '../../lib/rdf/serializer';
import { useAppStore } from '../../store/appStore';
import { useDesignerStore } from '../../store/designerStore';
import { normalizeDraft } from './normalize';
import { buildOntology, designerHasEdits, openDraft } from './openInDesigner';

const draft = normalizeDraft({
  name: 'Shop & Co <returns>',
  description: 'How returns work',
  entities: [
    { name: 'Customer', description: 'Buys "things"', properties: [{ name: 'email', type: 'string' }] },
    { name: 'Order_Line', properties: [{ name: 'state', type: 'enum', values: ['Open', 'Closed'] }, { name: 'total', type: 'decimal', unit: 'GBP' }] },
    { name: 'Order', properties: [{ name: 'Line_total', type: 'integer' }] },
  ],
  relationships: [
    { name: 'places', from: 'Customer', to: 'Order', cardinality: 'one-to-many' },
    { name: 'contains', from: 'Order', to: 'Order_Line', cardinality: 'many-to-many' },
  ],
}, { text: 'Customer', tabular: false });

describe('opening a draft', () => {
  beforeEach(() => {
    window.location.hash = '#/create';
    openDraft(draft, new Set());
  });

  it('opens the same graph as a plain draft in the designer and the Playground', () => {
    const { ontology, rdfDocument, validationErrors } = useDesignerStore.getState();
    const { rdfMetadata, ...opened } = ontology;
    expect(rdfMetadata).toBeUndefined();
    const expected = buildOntology(draft, new Set());
    expect(opened.entityTypes.map(({ id }) => id)).toEqual(expected.entityTypes.map(({ id }) => id));
    expect(opened).toMatchObject(JSON.parse(JSON.stringify(expected, (key, value) => (key === 'description' && value === '' ? undefined : value))));
    expect(rdfDocument).toBeNull();
    expect(validationErrors).toEqual([]);
    expect(window.location.hash).toBe('#/designer');
    expect(useAppStore.getState().currentOntology).toBe(ontology);
  });

  it('leaves everything editable', () => {
    const designer = useDesignerStore.getState();
    expect(designerHasEdits()).toBe(false);
    designer.addEntity();
    designer.updateEntity('customer', { name: 'Shopper' });
    designer.removeEntity('order');
    const { ontology, mutationError } = useDesignerStore.getState();
    expect(mutationError).toBeNull();
    expect(ontology.entityTypes.map(({ name }) => name)).toEqual(['New Entity', 'Shopper', 'Order_Line']);
    expect(designerHasEdits()).toBe(true);
  });

  it('exports RDF that opens again with the same entities and relationships', () => {
    const { ontology } = useDesignerStore.getState();
    const again = parseRDF(serializeToRDF(ontology)).ontology;
    expect(again.entityTypes).toEqual(ontology.entityTypes);
    expect(again.relationships).toEqual(ontology.relationships);
  });
});

it('drops unticked items and the relationships that depended on them, but never an identifier', () => {
  const ontology = buildOntology(draft, new Set(['order-line', 'customer/email', 'customer/customerId']));
  expect(ontology.entityTypes.map(({ name }) => name)).toEqual(['Customer', 'Order']);
  expect(ontology.entityTypes[0].properties.map(({ name }) => name)).toEqual(['customerId']);
  expect(ontology.relationships.map(({ name }) => name)).toEqual(['places']);
});
