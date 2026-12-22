import { describe, expect, it } from 'vitest';
import { validateGeneratedOntology } from '../../lib/ontologyValidation';
import { cleanName, normalizeDraft } from './normalize';
import { buildOntology } from './openInDesigner';

const document = { text: 'A customer may return an order\nwithin 30 days. Every order has a status.', tabular: false };

describe('cleanName', () => {
  it.each([
    ['Customer', 'entity', 'Customer'],
    ['customer order', 'entity', 'CustomerOrder'],
    ['Order Date', 'member', 'orderDate'],
    ['customer_id', 'member', 'customer_id'],
    ['SKU', 'member', 'SKU'],
    ['Café crème', 'entity', 'CafeCreme'],
    ['Customer’s name', 'member', 'customersName'],
    ['International Shipping Return Authorisation', 'entity', 'InternationalShipping'],
    ['abcdefghijklmnopqrstuvwxyz0123', 'member', 'abcdefghijklmnopqrstuvwxyz'],
    ['_x_', 'member', 'x'],
    ['顧客', 'entity', ''],
  ] as const)('cleans %s as an %s', (raw, style, expected) => {
    expect(cleanName(raw, style)).toBe(expected);
  });
});

describe('normalizeDraft', () => {
  it('keeps only sources that are really in the document', () => {
    const draft = normalizeDraft({
      entities: [
        { name: 'Order', source: 'return an order within 30 days', properties: [{ name: 'status', type: 'string', source: 'Orders are blue' }] },
      ],
    }, document);
    expect(draft.entities[0]).toMatchObject({ suggested: false, source: 'return an order within 30 days' });
    expect(draft.entities[0].properties.find(({ name }) => name === 'status')).toMatchObject({ suggested: true });
    expect(draft.entities[0].properties.find(({ name }) => name === 'status')).not.toHaveProperty('source');
  });

  it('accepts sheet and column sources for spreadsheets', () => {
    const sheet = { text: 'Sheet: Orders\nColumns: order_id | customer_id', tabular: true };
    const draft = normalizeDraft({ entities: [
      { name: 'Order', source: 'Orders', properties: [
        { name: 'customer_id', type: 'string', source: 'Orders > customer_id' },
        { name: 'colour', type: 'string', source: 'Orders > colour' },
      ] },
    ] }, sheet);
    expect(draft.entities[0].properties.map(({ name, suggested }) => [name, suggested])).toEqual([
      ['orderId', true], ['customer_id', false], ['colour', true],
    ]);
  });

  it('adds one suggested identifier when there is none, and uses a matching property when there is', () => {
    const draft = normalizeDraft({ entities: [
      { name: 'Customer', properties: [] },
      { name: 'Order', properties: [{ name: 'total', type: 'number' }, { name: 'order_id', type: 'decimal' }] },
    ] }, document);
    expect(draft.entities[0].properties).toMatchObject([{ name: 'customerId', type: 'string', isIdentifier: true, suggested: true }]);
    expect(draft.entities[1].properties).toMatchObject([
      { name: 'order_id', type: 'string', isIdentifier: true }, { name: 'total', type: 'decimal' },
    ]);
  });

  it('renames a property that clashes with another entity’s type', () => {
    const draft = normalizeDraft({ entities: [
      { name: 'Return', properties: [{ name: 'status', type: 'string' }] },
      { name: 'Order', properties: [{ name: 'status', type: 'boolean' }] },
    ] }, document);
    expect(draft.entities[1].properties.map(({ name }) => name)).toContain('orderStatus');
    expect(draft.notices.join()).toContain('orderStatus');
  });

  it('drops relationships to unknown entities and says so', () => {
    const draft = normalizeDraft({
      entities: [{ name: 'Customer', properties: [] }, { name: 'Purchase order', properties: [] }],
      relationships: [
        { name: 'places', from: 'customer', to: 'PurchaseOrder', cardinality: 'one-to-many' },
        { name: 'uses', from: 'Customer', to: 'Voucher' },
      ],
    }, document);
    expect(draft.relationships).toHaveLength(1);
    expect(draft.notices).toEqual([expect.stringContaining('“Voucher” isn’t in the entity list')]);
  });

  it('keeps different relationships whose names clean up to the same one', () => {
    const draft = normalizeDraft({
      entities: [{ name: '顧客' }, { name: '注文' }],
      relationships: ['行う', '取り消す', '行う'].map((name) => ({ name, from: '顧客', to: '注文' })),
    }, document);
    expect(draft.relationships.map(({ name, description }) => [name, description])).toEqual([
      ['relatesTo', 'Named “行う” in the original.'], ['relatesTo2', 'Named “取り消す” in the original.'],
    ]);
  });

  it('survives a hostile reply and always satisfies the Playground’s rules', () => {
    const long = 'International Shipping Return Authorisation';
    const entities = [
      { name: 'a', properties: [{ name: 'b_c', type: 'string' }] },
      { name: 'a_b', properties: [{ name: 'c', type: 'string' }] },
      { name: 'a-b', properties: [{ name: 'c', type: 'date' }] },
      { name: long, properties: [{ name: 'Status', type: 'enum', values: ['a,b', 'a b', null] }, { name: 'status', type: 'enum', values: [] }] },
      { name: `${long} Two`, properties: [{ name: 'status', type: 'bool' }, { name: 'statu\u0000s', type: 7 }] },
      { name: '顧客', properties: [{ name: '名前', type: 'string', isIdentifier: true }, { name: '住所', type: 'date', isIdentifier: true }] },
      { name: 5, properties: 'none' }, null, 'x', {},
      ...Array.from({ length: 40 }, (_, index) => ({ name: `Thing ${index}` })),
    ];
    const draft = normalizeDraft({ name: '\u0001', entities, relationships: [{}, { from: 'a', to: '顧客' }, 3] }, document);
    // The first 30 are read, and "a-b" is the same thing as "a_b".
    expect(draft.entities).toHaveLength(29);
    expect(validateGeneratedOntology(buildOntology(draft, new Set()))).toEqual([]);
    for (const { properties } of draft.entities) expect(properties.filter(({ isIdentifier }) => isIdentifier)).toHaveLength(1);
  });
});
