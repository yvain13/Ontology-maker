/**
 * The one entry point of Ontology Maker. It shows the create page at
 * #/create and hands every other address to Microsoft's Playground.
 */
import { lazy, Suspense, useEffect, useState } from 'react';
import '@fontsource-variable/atkinson-hyperlegible-next/wght.css';
import { CREATE_HASH } from './brand';
import { CreatePage } from './CreatePage';
import { ReviewPage } from './ReviewPage';
import { useMakerStore } from './store';
import { hasSavedTheme, savedThemeIsDark } from './theme';
import './maker.css';

// The Playground reads the theme once, while loading. New visitors get the
// light one, so moving from the create page to the designer isn't a jolt.
if (!hasSavedTheme()) {
  try {
    localStorage.setItem('theme', 'light');
  } catch { /* Storage is blocked: the Playground falls back to dark. */ }
}

const Playground = lazy(() => import('../App'));

const isCreateHash = (hash: string) => /^#\/create\/?$/.test(hash);
const isDraftDesigner = (hash: string) => /^#\/designer\/?$/.test(hash);

export function MakerRoot() {
  const [hash, setHash] = useState(() => {
    // Only a bare address opens the create page. "#/" stays the Playground's home.
    if (window.location.hash === '') window.history.replaceState(null, '', CREATE_HASH);
    return window.location.hash;
  });
  const hasDraft = useMakerStore((state) => state.draft !== null);

  useEffect(() => {
    const update = () => {
      if (window.location.hash === '') window.history.replaceState(null, '', CREATE_HASH);
      setHash(window.location.hash);
    };
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);

  if (isCreateHash(hash)) {
    return (
      <div className={`maker${savedThemeIsDark() ? ' maker-dark' : ''}`}>
        {hasDraft ? <ReviewPage /> : <CreatePage />}
      </div>
    );
  }

  const showNotice = isDraftDesigner(hash);
  return (
    <div className={showNotice ? 'maker-frame' : 'maker-frame maker-frame-plain'}>
      {showNotice && (
        <div className="maker-save-notice">
          <span>Your work isn’t saved automatically. Use <strong>Export RDF</strong> to keep it.</span>
          <a href={CREATE_HASH}>{hasDraft ? 'Back to review' : 'Create from a document'}</a>
        </div>
      )}
      <Suspense fallback={null}>
        <Playground />
      </Suspense>
    </div>
  );
}
