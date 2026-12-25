import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { afterEach, describe, expect, it } from 'vitest';
import { getGitWorkspaceStatus } from '../electron/github/gitSync';
import { getOfflineWhisperStatus } from '../electron/llm/offlineWhisper';
import { McpManager } from '../electron/mcp/mcpManager';
import { extractDocumentText } from '../electron/parsers/docReader';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-v09-'));
  tempDirs.push(dir);
  return dir;
}

function buildMinimalPdf(text: string): Buffer {
  const stream = `BT /F1 14 Tf 72 720 Td (${text.replace(/[()\\]/g, '')}) Tj ET`;
  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n',
    `4 0 obj << /Length ${Buffer.byteLength(stream, 'utf8')} >> stream\n${stream}\nendstream endobj\n`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(body, 'utf8'));
    body += obj;
  }
  const xrefPos = Buffer.byteLength(body, 'utf8');
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    body += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return Buffer.from(body, 'utf8');
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    await fs.rm(d, { recursive: true, force: true }).catch(() => {});
  }
});

describe('DOCX/PDF Reader, MCP Manager, Offline Whisper & Git Sync', () => {
  it('extracts paragraphs and XML entities from DOCX archives', async () => {
    const dir = await makeTempDir();
    const docxPath = path.join(dir, 'sample.docx');
    const zip = new AdmZip();
    zip.addFile(
      'word/document.xml',
      Buffer.from(
        `<w:document><w:body><w:p><w:r><w:t>Hello &amp; Welcome</w:t></w:r></w:p><w:p><w:r><w:t>Second line &lt;test&gt;</w:t></w:r></w:p></w:body></w:document>`,
        'utf8',
      ),
    );
    zip.writeZip(docxPath);

    const res = await extractDocumentText(docxPath);
    expect(res.kind).toBe('docx');
    expect(res.text).toContain('Hello & Welcome');
    expect(res.text).toContain('Second line <test>');
  });

  it('extracts text and page count from PDF files using pdf-parse v2 worker', async () => {
    const dir = await makeTempDir();
    const pdfPath = path.join(dir, 'sample.pdf');
    await fs.writeFile(pdfPath, buildMinimalPdf('Andy PDF Reader Works'));

    const res = await extractDocumentText(pdfPath);
    expect(res.kind).toBe('pdf');
    expect(res.pages).toBe(1);
    expect(res.text).toContain('Andy PDF Reader Works');
  });

  it('discovers and executes tools on an HTTP JSON-RPC MCP server', async () => {
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = JSON.parse(raw) as { id?: number; method: string; params?: Record<string, unknown> };
        res.setHeader('Content-Type', 'application/json');
        if (body.method === 'tools/list') {
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id,
              result: {
                tools: [
                  {
                    name: 'echo_sum',
                    description: 'Adds a and b',
                    inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } } },
                  },
                ],
              },
            }),
          );
          return;
        }
        if (body.method === 'tools/call') {
          const args = (body.params?.arguments ?? {}) as { a?: number; b?: number };
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id,
              result: { content: [{ type: 'text', text: `sum=${Number(args.a || 0) + Number(args.b || 0)}` }] },
            }),
          );
          return;
        }
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }));
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      const mgr = new McpManager();
      const cfg = [
        {
          id: 'srv1',
          name: 'Calc',
          transport: 'http' as const,
          url: `http://127.0.0.1:${port}`,
          enabled: true,
        },
      ];
      const defs = await mgr.collectEnabledTools(cfg);
      expect(defs.length).toBe(1);
      expect(defs[0].name).toBe('mcp_srv1__echo_sum');
      expect(mgr.hasTool(defs[0].name)).toBe(true);

      const output = await mgr.callTool(defs[0].name, { a: 7, b: 5 }, cfg);
      expect(output).toBe('sum=12');
    } finally {
      server.close();
    }
  });

  it('reports offline whisper status cleanly when not installed and scans git workspace files', async () => {
    const dir = await makeTempDir();
    await fs.writeFile(path.join(dir, 'index.ts'), 'export const x = 1;');
    const prevBundled = process.env.ANDY_BUNDLED_VOICE_DIR;
    process.env.ANDY_BUNDLED_VOICE_DIR = path.join(dir, '__no_bundle__');
    try {
      const voiceStatus = await getOfflineWhisperStatus(dir);
      expect(voiceStatus.installed).toBe(false);
    } finally {
      if (prevBundled === undefined) delete process.env.ANDY_BUNDLED_VOICE_DIR;
      else process.env.ANDY_BUNDLED_VOICE_DIR = prevBundled;
    }

    const gitStatus = await getGitWorkspaceStatus({
      workingDirectory: dir,
      repoSlug: 'prantosarker222/Andy',
      hasPat: false,
    });
    expect(gitStatus.files.some((f) => f.path === 'index.ts')).toBe(true);
  });
});
