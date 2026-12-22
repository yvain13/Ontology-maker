import { useEffect, useRef, useState } from 'react';
import { PageShell } from './PageShell';
import type { DraftEntity, DraftProperty, DraftRelationship } from './lib/normalize';
import { useMakerStore } from './store';

const TYPE_LABELS: Record<DraftProperty['type'], string> = {
  string: 'Text', integer: 'Whole number', decimal: 'Number', double: 'Number',
  date: 'Date', datetime: 'Date and time', boolean: 'Yes or no', enum: 'List',
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function ReviewPage() {
  const { draft, excluded, opened, document, toggle, markOpened, discardDraft } = useMakerStore();
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => heading.current?.focus(), []);
  if (!draft) return null;

  const nameOf = new Map(draft.entities.map(({ id, name }) => [id, name]));
  const entities = draft.entities.filter(({ id }) => !excluded.has(id));
  const properties = entities.flatMap((entity) =>
    entity.properties.filter((property) => property.isIdentifier || !excluded.has(property.key)));
  const relationships = draft.relationships.filter(({ id, from, to }) => !excluded.has(id) && !excluded.has(from) && !excluded.has(to));

  const open = async () => {
    try {
      const designer = await import('./lib/openInDesigner');
      if (opened && designer.designerHasEdits()
        && !window.confirm('Open this version? It replaces the changes you made in the designer.')) return;
      designer.openDraft(draft, excluded);
      markOpened();
    } catch {
      setError('The designer couldn’t open this. Check your connection, then try again.');
    }
  };

  const discard = () => {
    if (window.confirm('Discard this result? Creating another uses your AI account again.')) discardDraft();
  };

  return (
    <PageShell>
      <main className="maker-review">
        <h1 ref={heading} tabIndex={-1}>Check what the AI found</h1>
        <p className="maker-review-lead">
          Untick anything wrong. The words marked yellow come from {document?.name ?? 'your document'}.
          Items labelled <span className="maker-suggested">Suggested</span> have no matching words there, so check them first.
        </p>

        {draft.notices.length > 0 && (
          <details className="maker-notices">
            <summary>{plural(draft.notices.length, 'thing was', 'things were')} adjusted</summary>
            <ul>{draft.notices.map((notice, index) => <li key={index}>{notice}</li>)}</ul>
          </details>
        )}

        <h2>Entities</h2>
        <ul className="maker-list">
          {draft.entities.map((entity) => (
            <EntityItem key={entity.id} entity={entity} excluded={excluded} toggle={toggle} startOpen={draft.entities.length <= 8} />
          ))}
        </ul>

        <h2>Relationships</h2>
        {draft.relationships.length === 0 && <p className="maker-help">None found. You can add them in the designer.</p>}
        <ul className="maker-list">
          {draft.relationships.map((relationship) => (
            <RelationshipItem key={relationship.id} relationship={relationship} nameOf={nameOf} excluded={excluded} toggle={toggle} />
          ))}
        </ul>
      </main>

      <div className="maker-bar">
        {error && <p className="maker-error" role="alert">{error}</p>}
        <span role="status">
          {plural(entities.length, 'entity', 'entities')}, {plural(properties.length, 'property', 'properties')}, {plural(relationships.length, 'relationship', 'relationships')}
        </span>
        <button type="button" className="maker-link" onClick={discard}>Discard</button>
        {opened && <a href="#/designer">Return to designer</a>}
        <button type="button" className="maker-button" disabled={entities.length === 0} onClick={() => void open()}>
          Open in designer
        </button>
      </div>
    </PageShell>
  );
}

interface ItemProps {
  excluded: ReadonlySet<string>;
  toggle: (key: string) => void;
}

function EntityItem({ entity, excluded, toggle, startOpen }: ItemProps & { entity: DraftEntity; startOpen: boolean }) {
  const off = excluded.has(entity.id);
  return (
    <li className="maker-entity" data-off={off || undefined}>
      <div className="maker-row">
        <label>
          <input type="checkbox" checked={!off} onChange={() => toggle(entity.id)} />
          <strong>{entity.name}</strong>
        </label>
        <Source item={entity} />
        {entity.description && <p>{entity.description}</p>}
      </div>
      <details open={startOpen}>
        <summary>{plural(entity.properties.length, 'property', 'properties')}<span className="maker-visually-hidden"> of {entity.name}</span></summary>
        <ul>
          {entity.properties.map((property) => (
            <li key={property.key} className="maker-row" data-off={(!property.isIdentifier && excluded.has(property.key)) || undefined}>
              <label>
                <input
                  type="checkbox"
                  checked={property.isIdentifier || !excluded.has(property.key)}
                  disabled={off || property.isIdentifier}
                  onChange={() => toggle(property.key)}
                />
                <span>{property.name}</span>
                <small>{TYPE_LABELS[property.type]}{property.unit && ` (${property.unit})`}{property.isIdentifier && ', identifier'}</small>
              </label>
              <Source item={property} />
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

function RelationshipItem({ relationship, nameOf, excluded, toggle }: ItemProps & { relationship: DraftRelationship; nameOf: Map<string, string> }) {
  const { id, from, to, name, cardinality } = relationship;
  const missing = [from, to].find((entity) => excluded.has(entity));
  const off = missing !== undefined || excluded.has(id);
  return (
    <li className="maker-row" data-off={off || undefined}>
      <label>
        <input type="checkbox" checked={!off} disabled={missing !== undefined} onChange={() => toggle(id)} />
        <span><strong>{nameOf.get(from)}</strong> {name} <strong>{nameOf.get(to)}</strong></span>
        <small>{missing ? `needs ${nameOf.get(missing)}` : cardinality.replaceAll('-', ' ')}</small>
      </label>
      <Source item={relationship} />
    </li>
  );
}

function Source({ item }: { item: { source?: string; suggested: boolean } }) {
  return item.source
    ? <q className="maker-source"><mark>{item.source}</mark></q>
    : <span className="maker-source"><span className="maker-suggested">Suggested</span></span>;
}
