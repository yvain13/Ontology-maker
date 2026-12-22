/**
 * State for the create page. Nothing here is ever persisted: the API key and
 * the document live in memory and are gone after a refresh.
 */
import { create } from 'zustand';
import { DocumentError, estimateTokens, LIMITS, loadFile, loadPastedText, type LoadedDocument } from './lib/document';
import { estimateOverheadTokens, extractDraft } from './lib/extract';
import type { Draft } from './lib/normalize';
import {
  AiError, defaultModel, listModels, providerById,
  type FailureKind, type ModelInfo, type ProviderId,
} from './lib/providers';

export type Step = 'connect' | 'document' | 'create';

interface Failure {
  message: string;
  kind?: FailureKind;
}

interface MakerState {
  step: Step;

  providerId: ProviderId;
  key: string;
  connecting: boolean;
  models: ModelInfo[];
  modelId: string;
  allowTraining: boolean;
  connectError: string | null;

  document: LoadedDocument | null;
  reading: boolean;
  /** The user has to choose pages or sheets, because all of them are too much. */
  choosing: boolean;
  text: string;
  notes: string[];
  documentError: string | null;

  running: { entities: string[]; retrying: boolean } | null;
  failure: Failure | null;

  draft: Draft | null;
  excluded: ReadonlySet<string>;
  /** The draft has been opened in the designer at least once. */
  opened: boolean;

  goTo: (step: Step) => void;
  setProvider: (id: ProviderId) => void;
  setKey: (key: string) => void;
  connect: () => Promise<void>;
  setModel: (id: string) => void;
  setAllowTraining: (allow: boolean) => void;

  addFile: (file: File) => Promise<void>;
  addText: (text: string) => Promise<void>;
  readSelection: (selection: number[]) => Promise<void>;
  removeDocument: () => void;

  run: () => Promise<void>;
  cancel: () => void;
  toggle: (key: string) => void;
  markOpened: () => void;
  discardDraft: () => void;
}

const noDocument = { document: null, reading: false, choosing: false, text: '', notes: [], documentError: null };
const disconnected = { models: [], modelId: '', connecting: false, connectError: null };

const messageOf = (error: unknown, fallback: string) =>
  (error instanceof AiError || error instanceof DocumentError ? error.message : fallback);

// Replaced whenever newer work starts, so a slow, older result can't win.
let connection = new AbortController();
let generation = new AbortController();
let documentTicket = 0;

export const useMakerStore = create<MakerState>((set, get) => {
  const load = async (open: () => Promise<LoadedDocument>) => {
    const ticket = ++documentTicket;
    set({ ...noDocument, reading: true, failure: null });
    try {
      const document = await open();
      if (ticket !== documentTicket) return;
      set({ document });
      const count = document.parts?.labels.length ?? 0;
      if (document.parts && count > document.parts.max) {
        set({ reading: false, choosing: true });
        return;
      }
      await get().readSelection(Array.from({ length: count }, (_, index) => index));
    } catch (error) {
      if (ticket !== documentTicket) return;
      set({ ...noDocument, documentError: messageOf(error, 'That file couldn’t be read. It may be damaged.') });
    }
  };

  return {
    step: 'connect',
    providerId: 'claude',
    key: '',
    ...disconnected,
    allowTraining: false,
    ...noDocument,
    running: null,
    failure: null,
    draft: null,
    excluded: new Set(),
    opened: false,

    goTo: (step) => set({ step, failure: null }),

    setProvider: (providerId) => {
      if (providerId === get().providerId) return;
      connection.abort();
      set({ providerId, key: '', ...disconnected });
    },
    setKey: (key) => {
      connection.abort();
      set({ key, ...disconnected });
    },
    connect: async () => {
      const key = get().key.trim();
      if (!key) {
        set({ connectError: 'Paste an API key first.' });
        return;
      }
      connection.abort();
      connection = new AbortController();
      const { signal } = connection;
      set({ key, ...disconnected, connecting: true });
      const provider = providerById(get().providerId);
      try {
        const models = await listModels(provider, key, signal);
        if (signal.aborted) return;
        set({ connecting: false, models, modelId: defaultModel(provider, models).id });
      } catch (error) {
        if (signal.aborted) return;
        set({ ...disconnected, connectError: messageOf(error, `Couldn’t read the model list from ${provider.name}. Try again.`) });
      }
    },
    setModel: (modelId) => set({ modelId }),
    setAllowTraining: (allowTraining) => set({ allowTraining }),

    addFile: (file) => load(() => loadFile(file)),
    addText: (text) => load(async () => loadPastedText(text)),
    readSelection: async (selection) => {
      const { document } = get();
      if (!document) return;
      const ticket = ++documentTicket;
      set({ reading: true, documentError: null, text: '', notes: [] });
      try {
        const { text, notes } = await document.read(selection);
        if (ticket !== documentTicket) return;
        const choosing = get().choosing || (Boolean(document.parts) && text.length > LIMITS.characters);
        set({ reading: false, choosing, text, notes });
      } catch (error) {
        if (ticket !== documentTicket) return;
        set({ reading: false, documentError: messageOf(error, 'That document couldn’t be read. It may be damaged.') });
      }
    },
    removeDocument: () => {
      documentTicket += 1;
      set(noDocument);
    },

    run: async () => {
      const state = get();
      const model = selectedModel(state);
      if (!canCreate(state) || !model || !state.document || state.running) return;
      generation = new AbortController();
      const { signal } = generation;
      set({ running: { entities: [], retrying: false }, failure: null });
      try {
        const draft = await extractDraft({
          provider: providerById(state.providerId),
          request: { key: state.key, model, allowTraining: state.allowTraining },
          name: state.document.name,
          document: { text: state.text, tabular: state.document.tabular },
          onProgress: (running) => { if (!signal.aborted) set({ running }); },
          signal,
        });
        if (signal.aborted) return;
        set({ running: null, draft, excluded: new Set(), opened: false });
      } catch (error) {
        if (signal.aborted) return;
        set({
          running: null,
          failure: {
            message: messageOf(error, 'Something went wrong while reading the AI’s reply. Try again.'),
            kind: error instanceof AiError ? error.kind : undefined,
          },
        });
      }
    },
    cancel: () => {
      generation.abort();
      set({ running: null });
    },
    toggle: (key) => set(({ excluded }) => {
      const next = new Set(excluded);
      if (!next.delete(key)) next.add(key);
      return { excluded: next };
    }),
    markOpened: () => set({ opened: true }),
    discardDraft: () => set({ draft: null, excluded: new Set(), opened: false }),
  };
});

export const selectedModel = ({ models, modelId }: Pick<MakerState, 'models' | 'modelId'>) =>
  models.find(({ id }) => id === modelId);

export const documentReady = ({ text, reading }: Pick<MakerState, 'text' | 'reading'>) =>
  !reading && text.length > 0 && text.length <= LIMITS.characters;

/** Roughly what one request sends: the document and the fixed instructions. */
export const requestTokens = (text: string) => estimateTokens(text) + estimateOverheadTokens();

/** The document plus room for a reply would overflow this model. */
export function tooLongForModel(state: Pick<MakerState, 'models' | 'modelId' | 'text'>): boolean {
  const context = selectedModel(state)?.contextTokens;
  return context !== undefined && requestTokens(state.text) + 6000 > context;
}

export const canCreate = (state: MakerState) =>
  Boolean(selectedModel(state)) && documentReady(state) && !tooLongForModel(state);
