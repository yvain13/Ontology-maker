import type { ReactNode } from 'react';
import { Attribution, CREATE_HASH, ICON_URL, PRODUCT_NAME } from './brand';

export function PageShell({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="maker-header">
        <a className="maker-brand" href={CREATE_HASH}>
          <img src={ICON_URL} alt="" width={30} height={30} />
          {PRODUCT_NAME}
        </a>
        <nav className="maker-nav" aria-label="Main">
          <a href="#/catalogue">Catalogue</a>
          <a href="#/learn">Learn</a>
          <a href="#/designer">Designer</a>
          <a href="#/">Playground</a>
        </nav>
      </header>
      {children}
      <footer className="maker-footer"><Attribution /></footer>
    </>
  );
}
