import { useState, type FormEvent } from 'react';
import { providerById, PROVIDERS } from './lib/providers';
import { selectedModel, useMakerStore } from './store';

export function ConnectStep() {
  const {
    providerId, key, connecting, models, modelId, allowTraining, connectError,
    setProvider, setKey, connect, setModel, setAllowTraining, goTo,
  } = useMakerStore();
  const [showKey, setShowKey] = useState(false);
  const provider = providerById(providerId);
  const connected = models.length > 0;
  const free = models.filter((model) => model.free);
  const paid = models.filter((model) => !model.free);
  const option = (model: typeof models[number]) => <option key={model.id} value={model.id}>{model.label}</option>;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (connected) goTo('document');
    else void connect();
  };

  return (
    <form onSubmit={submit} autoComplete="off">
      <fieldset className="maker-providers">
        <legend>Which AI do you have a key for?</legend>
        {PROVIDERS.map(({ id, name }) => (
          <label key={id}>
            <input type="radio" name="provider" value={id} checked={id === providerId} onChange={() => setProvider(id)} />
            <span>{name}</span>
          </label>
        ))}
      </fieldset>

      <div className="maker-field">
        <div className="maker-field-head">
          <label htmlFor="maker-key">{provider.name} API key</label>
          <a href={provider.keyUrl} target="_blank" rel="noopener noreferrer">Get a key</a>
        </div>
        <div className="maker-key">
          <input
            id="maker-key"
            type={showKey ? 'text' : 'password'}
            value={key}
            onChange={(event) => setKey(event.target.value)}
            placeholder={provider.keyExample}
            autoComplete="off"
            spellCheck={false}
            data-1p-ignore
            data-lpignore="true"
            aria-describedby="maker-key-help"
            aria-invalid={connectError ? true : undefined}
          />
          <button type="button" className="maker-link" onClick={() => setShowKey(!showKey)} aria-pressed={showKey} aria-label="Show API key">
            {showKey ? 'Hide' : 'Show'}
          </button>
        </div>
        <p id="maker-key-help" className="maker-help">
          Your key stays in this tab, goes only to {provider.name}, and is gone when you refresh. Use a separate key with a low spending limit.
        </p>
      </div>

      {connected && (
        <div className="maker-field">
          <label htmlFor="maker-model">Model</label>
          <select id="maker-model" value={modelId} onChange={(event) => setModel(event.target.value)}>
            {free.length > 0 ? (
              <>
                <optgroup label="Free">{free.map(option)}</optgroup>
                <optgroup label="Paid">{paid.map(option)}</optgroup>
              </>
            ) : models.map(option)}
          </select>
          {selectedModel({ models, modelId })?.free && (
            <p className="maker-help">Free models vary in quality and have a daily limit, so check the result closely.</p>
          )}
        </div>
      )}

      {connected && providerId === 'openrouter' && (
        <label className="maker-check">
          <input type="checkbox" checked={allowTraining} onChange={(event) => setAllowTraining(event.target.checked)} />
          <span>Allow model providers that may train on my text. Some free models won’t run without this.</span>
        </label>
      )}

      {connectError && <p className="maker-error" role="alert">{connectError}</p>}
      <button type="submit" className="maker-button" disabled={connecting}>
        {connecting ? 'Connecting…' : connected ? 'Continue' : 'Connect'}
      </button>
    </form>
  );
}
