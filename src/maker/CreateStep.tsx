import { providerById } from './lib/providers';
import { canCreate, requestTokens, selectedModel, tooLongForModel, useMakerStore } from './store';

export function CreateStep() {
  const state = useMakerStore();
  const { document, running, failure, run, cancel, goTo } = state;
  const provider = providerById(state.providerId);
  const model = selectedModel(state);
  if (!document || !model) return null;

  if (running) {
    return (
      <div className="maker-running">
        <p role="status">
          {running.retrying ? 'The first reply couldn’t be read, so it is trying once more. ' : ''}
          {running.entities.length
            ? `Found ${running.entities.length} so far. This can take a minute or two.`
            : `${provider.name} is reading ${document.name}. This can take a minute or two.`}
        </p>
        <ul aria-hidden="true">{running.entities.map((name, index) => <li key={index}><mark>{name}</mark></li>)}</ul>
        <button type="button" className="maker-button maker-button-quiet" onClick={cancel}>Cancel</button>
      </div>
    );
  }

  const needsOtherModel = failure?.kind && ['key', 'credit', 'rate', 'model', 'too-long', 'privacy', 'refused', 'cut-off', 'format'].includes(failure.kind);

  return (
    <>
      <p>
        The text of <strong>{document.name}</strong> will be sent to <strong>{provider.company}</strong> under their data terms.
        Don’t send confidential or client files without approval.
      </p>
      <p className="maker-help">
        About {requestTokens(state.text).toLocaleString('en')} tokens to {model.label}, plus its reply, charged to your {provider.name} account
        {model.free ? ' at no cost' : ''}. If the first reply can’t be read, it asks once more.
      </p>
      {tooLongForModel(state) && (
        <p className="maker-error" role="alert">This document is too long for {model.label}. Pick another model in step 1, or a shorter document.</p>
      )}
      {failure && <p className="maker-error" role="alert">{failure.message} Your document is still loaded.</p>}
      <div className="maker-actions">
        <button type="button" className="maker-button" disabled={!canCreate(state)} onClick={() => void run()}>
          {failure ? 'Try again' : 'Create ontology'}
        </button>
        {needsOtherModel && (
          <button type="button" className="maker-link" onClick={() => goTo('connect')}>Change key or model</button>
        )}
      </div>
    </>
  );
}
