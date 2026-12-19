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
  kind: 'pdf' | 'docx' | 'text';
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

export async function extractDocumentText(filePath: string): Promise<ExtractedDocumentResult> {
  const ext = path.extname(filePath).toLowerCase();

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
