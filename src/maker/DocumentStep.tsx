import { useState, type DragEvent, type FormEvent } from 'react';
import { ACCEPTED_EXTENSIONS, LIMITS, parsePageRange, type LoadedDocument } from './lib/document';
import { documentReady, useMakerStore } from './store';

const count = (value: number) => value.toLocaleString('en');

export function DocumentStep() {
  const state = useMakerStore();
  const { document, reading, choosing, text, notes, documentError, addFile, removeDocument, goTo } = state;
  const over = text.length - LIMITS.characters;

  if (!document) return <AddDocument reading={reading} error={documentError} onFile={addFile} />;

  return (
    <>
      <div className="maker-document">
        <div>
          <strong>{document.name}</strong>
          <span role="status">
            {reading ? 'Reading…' : text
              ? `${count(text.length)} of ${count(LIMITS.characters)} characters`
              : document.parts && `${count(document.parts.labels.length)} ${document.parts.unit}s`}
          </span>
        </div>
        <button type="button" className="maker-link" onClick={removeDocument}>Remove</button>
      </div>
      {text && <meter className="maker-meter" min={0} max={LIMITS.characters} value={Math.min(text.length, LIMITS.characters)} aria-label="Text used" data-over={over > 0 || undefined} />}
      {notes.map((note) => <p key={note} className="maker-help">{note}</p>)}

      {over > 0 && (
        <p className="maker-error" role="alert">
          This is {count(over)} characters over the limit.{' '}
          {document.parts ? `Choose fewer ${document.parts.unit}s below, or remove it and upload a shorter file.` : 'Remove it and add a shorter document.'}
        </p>
      )}
      {choosing && document.parts && <ChooseParts key={document.name} parts={document.parts} />}
      {documentError && <p className="maker-error" role="alert">{documentError}</p>}
      {documentReady(state) && (
        <button type="button" className="maker-button" onClick={() => goTo('create')}>Continue</button>
      )}
    </>
  );
}

function AddDocument({ reading, error, onFile }: { reading: boolean; error: string | null; onFile: (file: File) => void }) {
  const addText = useMakerStore((state) => state.addText);
  const [dragging, setDragging] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [dropError, setDropError] = useState<string | null>(null);

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    const { files } = event.dataTransfer;
    setDropError(files.length > 1 ? 'Add one file at a time.' : null);
    if (files.length === 1) onFile(files[0]);
  };

  return (
    <>
      {pasting ? (
        <form className="maker-field" onSubmit={(event) => { event.preventDefault(); void addText(pasted); }}>
          <label htmlFor="maker-paste">Text</label>
          <textarea id="maker-paste" rows={9} value={pasted} onChange={(event) => setPasted(event.target.value)} autoFocus />
          <div className="maker-actions">
            <button type="submit" className="maker-button" disabled={!pasted.trim()}>Use this text</button>
            <button type="button" className="maker-link" onClick={() => setPasting(false)}>Upload a file instead</button>
          </div>
        </form>
      ) : (
        <>
          <label
            className="maker-drop"
            data-dragging={dragging || undefined}
            onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={drop}
          >
            <input
              type="file"
              accept={ACCEPTED_EXTENSIONS}
              disabled={reading}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                setDropError(null);
                if (file) onFile(file);
              }}
            />
            <strong>{reading ? 'Reading…' : 'Choose a file or drop it here'}</strong>
            <span>PDF, Word, Excel, CSV or text. Up to 10 MB and 50 pages.</span>
          </label>
          <button type="button" className="maker-link" onClick={() => setPasting(true)}>Paste text instead</button>
        </>
      )}
      {(dropError ?? error) && <p className="maker-error" role="alert">{dropError ?? error}</p>}
    </>
  );
}

function ChooseParts({ parts }: { parts: NonNullable<LoadedDocument['parts']> }) {
  const { reading, readSelection } = useMakerStore();
  const total = parts.labels.length;
  const [range, setRange] = useState(`1-${Math.min(total, parts.max)}`);
  const [sheets, setSheets] = useState(() => new Set(parts.labels.slice(0, parts.max).map((_, index) => index)));

  const selection = parts.unit === 'page'
    ? parsePageRange(range, total)
    : [...sheets].sort((a, b) => a - b);
  const problem = selection === null
    ? `Use page numbers from 1 to ${total}, such as 1-20, 35.`
    : selection.length === 0
      ? 'Choose at least one sheet.'
      : selection.length > parts.max ? `That’s ${selection.length} ${parts.unit}s. Choose up to ${parts.max}.` : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (selection && !problem) void readSelection(selection);
  };

  return (
    <form className="maker-choose" onSubmit={submit}>
      {parts.unit === 'page' ? (
        <div className="maker-field">
          <label htmlFor="maker-range">Which pages should be read? It has {total}, and the limit is {parts.max}.</label>
          <input id="maker-range" type="text" value={range} onChange={(event) => setRange(event.target.value)} aria-describedby="maker-choose-problem" />
        </div>
      ) : (
        <fieldset>
          <legend>Which sheets should be read? Choose up to {parts.max}.</legend>
          {parts.labels.map((label, index) => (
            <label key={label} className="maker-check">
              <input
                type="checkbox"
                checked={sheets.has(index)}
                onChange={() => setSheets((previous) => {
                  const next = new Set(previous);
                  if (!next.delete(index)) next.add(index);
                  return next;
                })}
              />
              <span>{label}</span>
            </label>
          ))}
        </fieldset>
      )}
      <p id="maker-choose-problem" className="maker-error" role="status">{problem}</p>
      <button type="submit" className="maker-button maker-button-quiet" disabled={Boolean(problem) || reading}>
        Read these {parts.unit}s
      </button>
    </form>
  );
}
