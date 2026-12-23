import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { PDFParse } from 'pdf-parse';
import { getData as getPdfWorkerData } from 'pdf-parse/worker';

let pdfWorkerInitialized = false;
function ensurePdfWorker() {
  if (pdfWorkerInitialized) return;
  pdfWorkerInitialized = true;
  PDFParse.setWorker(getPdfWorkerData());
}

export interface ExtractedDocumentResult {
  text: string;
  pages?: number;
  kind: 'pdf' | 'docx' | 'pptx' | 'spreadsheet' | 'audio' | 'video' | 'text';
}

const MAX_SPREADSHEET_ROWS = 200;

function columnLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    const code = letters.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      idx = idx * 26 + (code - 64);
    } else if (code >= 97 && code <= 122) {
      idx = idx * 26 + (code - 96);
    }
  }
  return Math.max(0, idx - 1);
}

function escapeMarkdownCell(val: string): string {
  return val.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

export function formatRowsAsMarkdownTable(rows: string[][], maxRows = MAX_SPREADSHEET_ROWS): string {
  if (rows.length === 0) return '[Empty sheet]';
  const totalRows = rows.length;
  const limited = rows.slice(0, maxRows);
  const colCount = Math.max(1, ...limited.map((r) => r.length));
  const normalizeRow = (r: string[]) =>
    Array.from({ length: colCount }, (_, i) => escapeMarkdownCell(r[i] ?? ''));

  const header = normalizeRow(limited[0]);
  const sep = Array.from({ length: colCount }, () => '---');
  const lines = [`| ${header.join(' | ')} |`, `| ${sep.join(' | ')} |`];
  for (let i = 1; i < limited.length; i++) {
    lines.push(`| ${normalizeRow(limited[i]).join(' | ')} |`);
  }
  if (totalRows > maxRows) {
    lines.push(`\n_...truncated (${totalRows - maxRows} more row(s) not shown; total ${totalRows} rows)._`);
  }
  return lines.join('\n');
}

export function parseDelimitedText(raw: string, delimiter: ',' | '\t'): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && delimiter === ',') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (raw[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siMatches = xml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) ?? [];
  for (const si of siMatches) {
    const tMatches = si.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? [];
    const combined = tMatches
      .map((t) => decodeXmlEntities(t.replace(/<[^>]+>/g, '')))
      .join('');
    strings.push(combined);
  }
  return strings;
}

function parseWorkbookSheetNames(xml: string): string[] {
  const names: string[] = [];
  const sheetTags = xml.match(/<sheet\b[^>]*\/?>/g) ?? [];
  for (const tag of sheetTags) {
    const nameMatch = tag.match(/\bname="([^"]*)"/);
    if (nameMatch) names.push(decodeXmlEntities(nameMatch[1]));
  }
  return names;
}

function parseWorksheetRows(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  const rowMatches = xml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) ?? [];
  for (const rowXml of rowMatches) {
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let match: RegExpExecArray | null;
    while ((match = cellRegex.exec(rowXml)) !== null) {
      const attrs = match[1] || '';
      const body = match[2] || '';
      const refMatch = attrs.match(/\br="([A-Za-z]+)\d+"/);
      const colIdx = refMatch ? columnLettersToIndex(refMatch[1]) : cells.length;
      const typeMatch = attrs.match(/\bt="([^"]*)"/);
      const cellType = typeMatch ? typeMatch[1] : '';

      let value = '';
      if (cellType === 'inlineStr') {
        const tMatches = body.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? [];
        value = tMatches.map((t) => decodeXmlEntities(t.replace(/<[^>]+>/g, ''))).join('');
      } else {
        const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        const rawVal = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (cellType === 's') {
          const sIdx = Number.parseInt(rawVal, 10);
          value = Number.isFinite(sIdx) && sIdx >= 0 && sIdx < sharedStrings.length ? sharedStrings[sIdx] : '';
        } else if (cellType === 'b') {
          value = rawVal === '1' ? 'TRUE' : 'FALSE';
        } else {
          value = rawVal;
        }
      }
      while (cells.length < colIdx) cells.push('');
      cells[colIdx] = value;
    }
    if (cells.some((c) => c.trim().length > 0)) {
      rows.push(cells);
    }
  }
  return rows;
}

export function extractXlsxBuffer(buffer: Buffer): ExtractedDocumentResult {
  const zip = new AdmZip(buffer);
  const sharedStringsEntry = zip.getEntry('xl/sharedStrings.xml');
  const sharedStrings = sharedStringsEntry
    ? parseSharedStrings(sharedStringsEntry.getData().toString('utf8'))
    : [];

  const workbookEntry = zip.getEntry('xl/workbook.xml');
  const sheetNames = workbookEntry
    ? parseWorkbookSheetNames(workbookEntry.getData().toString('utf8'))
    : [];

  const sheetEntries = zip
    .getEntries()
    .filter((e) => !e.isDirectory && /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.entryName))
    .sort((a, b) => {
      const na = Number.parseInt(a.entryName.match(/(\d+)\.xml$/i)?.[1] ?? '0', 10);
      const nb = Number.parseInt(b.entryName.match(/(\d+)\.xml$/i)?.[1] ?? '0', 10);
      return na - nb;
    });

  if (sheetEntries.length === 0) {
    throw new Error('Invalid XLSX archive: no worksheets found.');
  }

  const sections: string[] = [];
  for (let i = 0; i < sheetEntries.length; i++) {
    const title = sheetNames[i] || `Sheet ${i + 1}`;
    const xml = sheetEntries[i].getData().toString('utf8');
    const rows = parseWorksheetRows(xml, sharedStrings);
    sections.push(`### ${title} (${rows.length} row${rows.length === 1 ? '' : 's'})\n\n${formatRowsAsMarkdownTable(rows)}`);
  }

  return {
    text: sections.join('\n\n').trim(),
    pages: sheetEntries.length,
    kind: 'spreadsheet',
  };
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function extractWordXmlText(xml: string): string {
  // Preserve paragraph and line breaks from WordprocessingML tags
  const withBreaks = xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<w:tab[^>]*\/>/g, '\t')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<\/w:tr>/g, '\n');

  const stripped = withBreaks.replace(/<[^>]+>/g, '');
  return decodeXmlEntities(stripped)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function extractPptxBuffer(buffer: Buffer): ExtractedDocumentResult {
  const zip = new AdmZip(buffer);
  const slideEntries = zip
    .getEntries()
    .filter((e) => !e.isDirectory && /^ppt\/slides\/slide\d+\.xml$/i.test(e.entryName))
    .sort((a, b) => {
      const na = Number.parseInt(a.entryName.match(/slide(\d+)\.xml$/i)?.[1] ?? '0', 10);
      const nb = Number.parseInt(b.entryName.match(/slide(\d+)\.xml$/i)?.[1] ?? '0', 10);
      return na - nb;
    });

  if (slideEntries.length === 0) {
    throw new Error('Invalid PPTX archive: no slides found.');
  }

  const sections: string[] = [];
  for (let i = 0; i < slideEntries.length; i++) {
    const xml = slideEntries[i].getData().toString('utf8');
    const paragraphs = xml.match(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/g) ?? [];
    const lines: string[] = [];
    for (const p of paragraphs) {
      const runs = p.match(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g) ?? [];
      const text = runs
        .map((r) => decodeXmlEntities(r.replace(/<[^>]+>/g, '')))
        .join('')
        .trim();
      if (text) lines.push(text);
    }
    const body = lines.length > 0 ? lines.join('\n') : '[No text on slide]';
    sections.push(`### Slide ${i + 1}\n\n${body}`);
  }

  return {
    text: sections.join('\n\n').trim(),
    pages: slideEntries.length,
    kind: 'pptx',
  };
}

export async function extractDocumentText(filePath: string): Promise<ExtractedDocumentResult> {
  const ext = path.extname(filePath).toLowerCase();

  if (ext === '.pptx') {
    const buffer = await fs.readFile(filePath);
    return extractPptxBuffer(buffer);
  }

  if (ext === '.xlsx') {
    const buffer = await fs.readFile(filePath);
    return extractXlsxBuffer(buffer);
  }

  if (ext === '.csv' || ext === '.tsv') {
    const raw = await fs.readFile(filePath, 'utf8');
    const rows = parseDelimitedText(raw, ext === '.tsv' ? '\t' : ',');
    return {
      text: `### ${path.basename(filePath)} (${rows.length} row${rows.length === 1 ? '' : 's'})\n\n${formatRowsAsMarkdownTable(rows)}`,
      pages: 1,
      kind: 'spreadsheet',
    };
  }

  if (ext === '.docx') {
    const buffer = await fs.readFile(filePath);
    const zip = new AdmZip(buffer);
    const parts: string[] = [];

    const mainEntry = zip.getEntry('word/document.xml');
    if (!mainEntry) {
      throw new Error('Invalid DOCX archive: missing word/document.xml');
    }
    const mainText = extractWordXmlText(mainEntry.getData().toString('utf8'));
    if (mainText) parts.push(mainText);

    // Also include headers, footers, footnotes if present
    for (const entry of zip.getEntries()) {
      if (
        /^word\/(header\d+|footer\d+|footnotes|endnotes)\.xml$/i.test(entry.entryName) &&
        !entry.isDirectory
      ) {
        const extra = extractWordXmlText(entry.getData().toString('utf8'));
        if (extra) parts.push(extra);
      }
    }

    return {
      text: parts.join('\n\n').trim(),
      kind: 'docx',
    };
  }

  if (ext === '.pdf') {
    ensurePdfWorker();
    const buffer = await fs.readFile(filePath);
    const parser = new PDFParse({ data: buffer });
    try {
      const parsed = await parser.getText();
      return {
        text: (parsed?.text || '').replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(),
        pages: typeof parsed?.total === 'number' ? parsed.total : undefined,
        kind: 'pdf',
      };
    } finally {
      await parser.destroy().catch(() => {});
    }
  }

  const raw = await fs.readFile(filePath, 'utf8');
  return {
    text: raw,
    kind: 'text',
  };
}
