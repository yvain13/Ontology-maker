export const PRODUCT_NAME = 'Ontology Maker';
export const CREATE_HASH = '#/create';
export const ICON_URL = `${import.meta.env.BASE_URL}maker/icon.svg`;

/** Stands in for the logo block of the Playground's header. */
export function PlaygroundBrand({ context }: { context: string }) {
  return (
    <a className="header-logo" href={CREATE_HASH} title="Create an ontology from a document" style={{ color: 'inherit', textDecoration: 'none' }}>
      <img src={ICON_URL} alt="" width={32} height={32} />
      <div>
        <span className="header-title">{PRODUCT_NAME}</span>
        <span className="header-context">{context}</span>
      </div>
    </a>
  );
}

export function Attribution() {
  return (
    <>
      Built on Microsoft’s open-source{' '}
      <a href="https://github.com/microsoft/Ontology-Playground" target="_blank" rel="noopener noreferrer">Ontology Playground</a>.
      Not affiliated with Microsoft.
    </>
  );
}
