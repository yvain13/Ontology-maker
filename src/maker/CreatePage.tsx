import { useEffect, useRef, type ReactNode } from 'react';
import { ConnectStep } from './ConnectStep';
import { CreateStep } from './CreateStep';
import { DocumentStep } from './DocumentStep';
import { PageShell } from './PageShell';
import { providerById } from './lib/providers';
import { documentReady, selectedModel, useMakerStore, type Step } from './store';

export function CreatePage() {
  const state = useMakerStore();
  const model = selectedModel(state);
  const ready = documentReady(state);
  const provider = providerById(state.providerId);

  return (
    <PageShell>
      <main className="maker-create">
        <section className="maker-intro">
          <h1>Turn a document into an ontology you can edit</h1>
          <p>Upload a policy, a spreadsheet or notes. Your own AI finds the things it describes and how they connect. You check the result, then edit it as a graph.</p>
          <SentenceFigure />
        </section>
        <ol className="maker-steps">
          <StepItem step="connect" number={1} title="Connect your AI" done={Boolean(model)} available summary={model && `${provider.name}, ${model.label}`}>
            <ConnectStep />
          </StepItem>
          <StepItem step="document" number={2} title="Add a document" done={ready} available={Boolean(model)} summary={ready && state.document?.name}>
            <DocumentStep />
          </StepItem>
          <StepItem step="create" number={3} title="Create the ontology" done={false} available={Boolean(model) && ready}>
            <CreateStep />
          </StepItem>
        </ol>
      </main>
    </PageShell>
  );
}

interface StepItemProps {
  step: Step;
  number: number;
  title: string;
  done: boolean;
  /** Everything before this step is finished. */
  available: boolean;
  summary?: string | false;
  children: ReactNode;
}

function StepItem({ step, number, title, done, available, summary, children }: StepItemProps) {
  const current = useMakerStore((state) => state.step);
  const busy = useMakerStore((state) => state.running !== null);
  const goTo = useMakerStore((state) => state.goTo);
  const open = current === step;
  const heading = useRef<HTMLHeadingElement>(null);
  const wasOpen = useRef(open);

  // Moving on hides the button that had focus, so focus follows to the new step.
  useEffect(() => {
    if (open && !wasOpen.current) heading.current?.focus();
    wasOpen.current = open;
  }, [open]);

  return (
    <li className="maker-step" data-open={open || undefined} data-done={done || undefined} aria-current={open ? 'step' : undefined}>
      <span className="maker-step-number" aria-hidden="true">{number}</span>
      <div className="maker-step-head">
        <h2 ref={heading} tabIndex={-1}>{title}</h2>
        {!open && summary && <span className="maker-step-summary">{summary}</span>}
      </div>
      {!open && available && !busy && (
        <button type="button" className="maker-link" onClick={() => goTo(step)} aria-label={`${done ? 'Change' : 'Open'}: ${title}`}>
          {done ? 'Change' : 'Open'}
        </button>
      )}
      {open && <div className="maker-step-body">{children}</div>}
    </li>
  );
}

/** What the app does, shown rather than told: marked words become a graph. */
function SentenceFigure() {
  return (
    <svg className="maker-figure" viewBox="0 0 520 232" role="img" aria-label="The sentence “A customer places an order for a product” becomes a graph: Customer places Order, Order contains Product.">
      <g className="maker-figure-marks">
        <rect x="21" y="16" width="98" height="30" rx="3" />
        <rect x="231" y="16" width="62" height="30" rx="3" />
        <rect x="352" y="16" width="87" height="30" rx="3" />
      </g>
      <text className="maker-figure-sentence" x="0" y="38">
        <tspan x="0">A</tspan>
        <tspan x="25">customer</tspan>
        <tspan x="127">places an</tspan>
        <tspan x="235">order</tspan>
        <tspan x="302">for a</tspan>
        <tspan x="356">product.</tspan>
      </text>
      <g className="maker-figure-threads">
        <path pathLength="1" d="M70 46 C70 100 66 96 66 150" />
        <path pathLength="1" d="M262 46 C262 100 256 96 256 150" />
        <path pathLength="1" d="M395 46 C395 100 446 96 446 150" />
      </g>
      <g className="maker-figure-graph">
        <path className="maker-figure-edge" d="M122 176H200M312 176H390" />
        <path className="maker-figure-arrow" d="M194 170l8 6-8 6M384 170l8 6-8 6" />
        <text x="161" y="166">places</text>
        <text x="351" y="166">contains</text>
        <rect x="10" y="152" width="112" height="48" rx="24" />
        <rect x="202" y="152" width="110" height="48" rx="24" />
        <rect x="392" y="152" width="112" height="48" rx="24" />
        <text className="maker-figure-node" x="66" y="182">Customer</text>
        <text className="maker-figure-node" x="257" y="182">Order</text>
        <text className="maker-figure-node" x="448" y="182">Product</text>
      </g>
    </svg>
  );
}
