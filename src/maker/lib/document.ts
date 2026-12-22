/**
 * Reads an uploaded file into plain text, entirely in the browser.
 * The heavy readers are loaded only when a file of that type is opened.
 */
export const LIMITS = {
  bytes: 10 * 1024 * 1024,
  characters: 150_000,
  pages: 50,
  sheets: 10,
  rows: 50,
} as const;

export const ACCEPTED_EXTENSIONS = '.pdf,.docx,.xlsx,.csv,.txt,.md';

export class DocumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DocumentError';
  }
}

export interface DocumentText {
  text: string;
  /** Things the user should know about what was, or was not, read. */
  notes: string[];
}

export interface LoadedDocument {
  name: string;
  /** Rows and columns rather than sentences. */
  tabular: boolean;
  /** Present when the user can choose which parts to read. */
  parts?: { unit: 'page' | 'sheet'; labels: string[]; max: number };
  /** `selection` holds zero-based part indexes; ignored without `parts`. */
  read: (selection: number[]) => Promise<DocumentText>;
}

function wholeDocument(name: string, text: string, tabular = false, notes: string[] = []): LoadedDocument {
  if (!text.trim()) throw new DocumentError(`${name} has no text in it.`);
  return { name, tabular, read: async () => ({ text, notes }) };
}

export function loadPastedText(text: string): LoadedDocument {
  return wholeDocument('Pasted text', text);
}

export async function loadFile(file: File): Promise<LoadedDocument> {
  const extension = file.name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';
  if (extension === 'doc' || extension === 'xls') {
    throw new DocumentError(`Old .${extension} files can’t be read. Save it as .${extension}x and upload that.`);
  }
  if (!ACCEPTED_EXTENSIONS.split(',').includes(`.${extension}`)) {
    throw new DocumentError('This file type can’t be read. Use a PDF, Word (.docx), Excel (.xlsx), CSV or text file.');
  }
  if (file.size > LIMITS.bytes) {
    const megabytes = (file.size / 1024 / 1024).toFixed(1);
    throw new DocumentError(`${file.name} is ${megabytes} MB. The limit is 10 MB, so upload a smaller file.`);
  }
  const buffer = await file.arrayBuffer();
  switch (extension) {
    case 'pdf': return loadPdf(file.name, buffer);
    case 'docx': return loadWord(file.name, buffer);
    case 'xlsx': return loadExcel(file.name, buffer);
    case 'csv': {
      const { text, notes } = describeTable(file.name.replace(/\.csv$/i, ''), parseCsv(decodeText(buffer)));
      return wholeDocument(file.name, text, true, notes);
    }
    default: return wholeDocument(file.name, decodeText(buffer));
  }
}

/** UTF-8 or UTF-16 by byte order mark, then strict UTF-8, then Windows-1252. */
export function decodeText(buffer: ArrayBuffer): string {
  const [first, second] = new Uint8Array(buffer);
  if (first === 0xff && second === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  if (first === 0xfe && second === 0xff) return new TextDecoder('utf-16be').decode(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder('windows-1252').decode(buffer);
  }
}

// ─── PDF ─────────────────────────────────────────────────────────────────────

async function loadPdf(name: string, buffer: ArrayBuffer): Promise<LoadedDocument> {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;

  let pdf;
  try {
    pdf = await pdfjs.getDocument({
      data: buffer,
      // Many Chinese, Japanese and Korean PDFs name a standard character map
      // instead of including one. maker.vite.ts publishes them here.
      cMapUrl: new URL(`${import.meta.env.BASE_URL}maker/cmaps/`, document.baseURI).href,
      cMapPacked: true,
    }).promise;
  } catch (error) {
    if (error instanceof Error && error.name === 'PasswordException') {
      throw new DocumentError(`${name} is password-protected. Remove the password and upload it again.`);
    }
    throw new DocumentError(`${name} couldn’t be opened. The file may be damaged.`);
  }

  const cache = new Map<number, string>();
  const readPage = async (index: number): Promise<string> => {
    const cached = cache.get(index);
    if (cached !== undefined) return cached;
    const page = await pdf.getPage(index + 1);
    const content = await page.getTextContent();
    const text = content.items
      .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''))
      .join('')
      .trim();
    page.cleanup();
    cache.set(index, text);
    return text;
  };

  return {
    name,
    tabular: false,
    parts: {
      unit: 'page',
      labels: Array.from({ length: pdf.numPages }, (_, index) => `Page ${index + 1}`),
      max: LIMITS.pages,
    },
    read: async (selection) => {
      const pages: string[] = [];
      for (const index of selection) pages.push(await readPage(index));
      const blank = pages.filter((text) => !text).length;
      if (blank === pages.length) {
        throw new DocumentError(
          `No selectable text was found in ${name}. It looks like a scan. Upload a version with selectable text.`,
        );
      }
      return {
        text: pages.filter(Boolean).join('\n\n'),
        notes: blank
          ? [`${blank} of ${pages.length} pages had no selectable text, so nothing was read from ${blank === 1 ? 'it' : 'them'}.`]
          : [],
      };
    },
  };
}

// ─── Word ────────────────────────────────────────────────────────────────────

/** Locked Office files, and old .doc/.xls files renamed, are OLE containers rather than zips. */
function assertZip(name: string, buffer: ArrayBuffer): void {
  const [a, b] = new Uint8Array(buffer);
  if (a === 0xd0 && b === 0xcf) {
    throw new DocumentError(`${name} is password-protected or in an old Office format. Save an unprotected copy and upload that.`);
  }
  if (a !== 0x50 || b !== 0x4b) {
    throw new DocumentError(`${name} couldn’t be opened. The file may be damaged.`);
  }
}

async function loadWord(name: string, buffer: ArrayBuffer): Promise<LoadedDocument> {
  assertZip(name, buffer);
  const { default: mammoth } = await import('mammoth');
  let html: string;
  try {
    const skipImages = mammoth.images.imgElement(async () => ({ src: '' }));
    html = (await mammoth.convertToHtml({ arrayBuffer: buffer }, { convertImage: skipImages })).value;
  } catch {
    throw new DocumentError(`${name} couldn’t be opened. The file may be damaged.`);
  }
  const text = htmlToText(html);
  if (!text) throw new DocumentError(`${name} has no text in it. Text inside images can’t be read.`);
  return wholeDocument(name, text);
}

/** Keeps the structure that carries meaning: headings, list items and table rows. */
export function htmlToText(html: string): string {
  const lines: string[] = [];
  const clean = (node: Element) => {
    const copy = node.cloneNode(true) as Element;
    // textContent would run the words on either side of these together.
    copy.querySelectorAll('br,p,li,td,th,h1,h2,h3,h4,h5,h6').forEach((block) => block.after(' '));
    return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
  };
  const visit = (parent: Element) => {
    for (const node of parent.children) {
      const tag = node.tagName;
      if (/^H[1-6]$/.test(tag)) lines.push('', `${'#'.repeat(Number(tag[1]))} ${clean(node)}`);
      else if (tag === 'UL' || tag === 'OL') {
        for (const item of node.children) {
          const nested = Array.from(item.children).filter((child) => /^[UO]L$/.test(child.tagName));
          const own = item.cloneNode(true) as Element;
          own.querySelectorAll('ul,ol').forEach((list) => list.remove());
          lines.push(`- ${clean(own)}`);
          nested.forEach((list) => {
            const wrapper = document.createElement('div');
            wrapper.append(list.cloneNode(true));
            visit(wrapper);
          });
        }
      } else if (tag === 'TABLE') {
        for (const row of node.querySelectorAll('tr')) {
          // A table inside a cell is read as part of that cell.
          if (row.closest('table') === node) lines.push(Array.from(row.children).map(clean).join(' | '));
        }
      } else lines.push(clean(node));
    }
  };
  visit(new DOMParser().parseFromString(html, 'text/html').body);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ─── Excel and CSV ───────────────────────────────────────────────────────────

type Cell = string | number | boolean | Date | null | undefined;

async function loadExcel(name: string, buffer: ArrayBuffer): Promise<LoadedDocument> {
  assertZip(name, buffer);
  const { default: readExcelFile } = await import('read-excel-file/browser');
  let sheets: { sheet: string; data: Cell[][] }[];
  try {
    sheets = await readExcelFile(buffer) as { sheet: string; data: Cell[][] }[];
  } catch {
    throw new DocumentError(`${name} couldn’t be opened. The file may be damaged.`);
  }
  if (sheets.every(({ data }) => data.length === 0)) {
    throw new DocumentError(`${name} has no filled cells.`);
  }
  return {
    name,
    tabular: true,
    parts: { unit: 'sheet', labels: sheets.map(({ sheet }) => sheet), max: LIMITS.sheets },
    read: async (selection) => {
      const tables = selection.map((index) => describeTable(sheets[index].sheet, sheets[index].data));
      const text = tables.map((table) => table.text).filter(Boolean).join('\n\n');
      if (!text) throw new DocumentError('The chosen sheets are empty. Choose a sheet with data in it.');
      return { text, notes: tables.flatMap((table) => table.notes) };
    },
  };
}

function cellText(cell: Cell): string {
  if (cell === null || cell === undefined) return '';
  if (cell instanceof Date) {
    if (Number.isNaN(cell.getTime())) return '';
    return cell.toISOString().replace(/T00:00:00\.000Z$/, '');
  }
  return String(cell).replace(/\s+/g, ' ').trim();
}

export function describeTable(title: string, rows: Cell[][]): DocumentText {
  const filled = rows.map((row) => row.map(cellText)).filter((row) => row.some(Boolean));
  if (filled.length === 0) return { text: '', notes: [`${title} is empty.`] };
  const [header, ...data] = filled;
  const sample = data.slice(0, LIMITS.rows);
  return {
    text: [`Sheet: ${title}`, `Columns: ${header.join(' | ')}`, ...sample.map((row) => row.join(' | '))].join('\n'),
    notes: data.length > sample.length
      ? [`${title}: read the column names and the first ${LIMITS.rows} of ${data.length.toLocaleString('en')} rows.`]
      : [],
  };
}

export function parseCsv(source: string): string[][] {
  const text = source.replace(/^\uFEFF/, '');
  const firstLine = text.slice(0, text.search(/[\r\n]|$/));
  const count = (delimiter: string) => firstLine.split(delimiter).length;
  const delimiter = [',', ';', '\t'].reduce((best, next) => (count(next) > count(best) ? next : best));

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    rows.push(row);
    row = [];
    cell = '';
  };
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (character !== '"') cell += character;
      else if (text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else quoted = false;
    } else if (character === '"' && cell === '') quoted = true;
    else if (character === delimiter) {
      row.push(cell);
      cell = '';
    } else if (character === '\n') endRow();
    else if (character !== '\r') cell += character;
  }
  if (cell || row.length) endRow();
  return rows;
}

// ─── Selection and size ──────────────────────────────────────────────────────

/** Turns "1-20, 35" into zero-based indexes, or null when it makes no sense. */
export function parsePageRange(input: string, pageCount: number): number[] | null {
  const pages = new Set<number>();
  for (const part of input.split(',')) {
    const match = part.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!match) return null;
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (start < 1 || end < start || end > pageCount) return null;
    for (let page = start; page <= end; page += 1) pages.add(page - 1);
  }
  return [...pages].sort((a, b) => a - b);
}

/** About four characters a token, or one for Chinese, Japanese and Korean. */
export function estimateTokens(text: string): number {
  const dense = text.match(/[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/g)?.length ?? 0;
  return Math.ceil(dense + (text.length - dense) / 4);
}
