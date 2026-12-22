import { describe, expect, it } from 'vitest';
import { decodeText, describeTable, htmlToText, loadFile, parseCsv, parsePageRange } from './document';

const bytes = (...values: number[]) => new Uint8Array(values).buffer;

describe('reading files', () => {
  it('reads CSV with quotes, line breaks, other delimiters and a byte order mark', () => {
    expect(parseCsv('\uFEFFid,name\r\n1,"Smith, ""Jo"""\n2,"two\nlines"')).toEqual([['id', 'name'], ['1', 'Smith, "Jo"'], ['2', 'two\nlines']]);
    expect(parseCsv('id;name\n1;Ann, B\n')).toEqual([['id', 'name'], ['1', 'Ann, B']]);
  });

  it('samples 50 rows and says so', () => {
    const { text, notes } = describeTable('Orders', [[null, null], ['id', 'date'], ...Array.from({ length: 60 }, (_, index) => [index, new Date('2026-01-02')])]);
    expect(text.split('\n')).toHaveLength(52);
    expect(text).toContain('Columns: id | date\n0 | 2026-01-02');
    expect(notes).toEqual(['Orders: read the column names and the first 50 of 60 rows.']);
  });

  it('keeps headings, nested lists and tables from Word', () => {
    expect(htmlToText('<h2>Returns</h2><p>Within  30 days.</p><ul><li>One<ul><li>Two</li></ul></li></ul><table><tr><td><p>Item</p></td><td>Fee</td></tr></table>'))
      .toBe('## Returns\nWithin 30 days.\n- One\n- Two\nItem | Fee');
  });

  it('keeps words apart across Word paragraphs, line breaks and nested tables', () => {
    expect(htmlToText('<p>line one<br />line two</p><ul><li><p>a</p><p>b</p></li></ul>')).toBe('line one line two\n- a b');
    expect(htmlToText('<table><tr><td><p>Refunds</p><p>14 days</p></td><td><table><tr><td>x</td><td>y</td></tr></table></td></tr></table>'))
      .toBe('Refunds 14 days | x y');
  });

  it('decodes UTF-8, UTF-16 and older Windows text', () => {
    expect(decodeText(bytes(0xc3, 0xa9))).toBe('é');
    expect(decodeText(bytes(0xff, 0xfe, 0xe9, 0x00))).toBe('é');
    expect(decodeText(bytes(0xe9))).toBe('é');
  });

  it.each([
    ['notes.doc', 'x', /Save it as \.docx/],
    ['deck.pptx', 'x', /can’t be read/],
    ['empty.txt', '  ', /no text/],
    ['big.txt', 'x'.repeat(10 * 1024 * 1024 + 1), /limit is 10 MB/],
    ['locked.docx', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), /password-protected/],
    ['broken.xlsx', 'hello', /damaged/],
  ])('explains why %s can’t be used', async (name, content, message) => {
    const file = new File([content], name);
    // jsdom's File has no arrayBuffer().
    file.arrayBuffer = async () => (typeof content === 'string' ? new TextEncoder().encode(content) : content).slice().buffer;
    await expect(loadFile(file)).rejects.toThrow(message);
  });
});

it('reads page ranges', () => {
  expect(parsePageRange('1-3, 5', 60)).toEqual([0, 1, 2, 4]);
  for (const bad of ['', '0', '5-2', '1-61', 'a', '1,,2']) expect(parsePageRange(bad, 60)).toBeNull();
});
