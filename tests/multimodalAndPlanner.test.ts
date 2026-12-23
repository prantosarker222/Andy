import AdmZip from 'adm-zip';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  extractDocumentText,
  extractPptxBuffer,
  extractXlsxBuffer,
  formatRowsAsMarkdownTable,
  parseDelimitedText,
} from '../electron/parsers/docReader';
import { ASSISTANT_TOOLS } from '../electron/assistant/assistantEngine';
import { McpManager } from '../electron/mcp/mcpManager';
import { isMediaExtension } from '../electron/parsers/mediaReader';
import { AnddyStore } from '../electron/storage/store';
import { BackgroundTaskManager } from '../electron/terminal/backgroundTaskManager';
import type { McpServerConfig } from '../shared/types';

function buildSampleXlsxBuffer(): Buffer {
  const zip = new AdmZip();
  zip.addFile(
    'xl/workbook.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
       <workbook><sheets><sheet name="Sales" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      'utf8',
    ),
  );
  zip.addFile(
    'xl/sharedStrings.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
       <sst>
         <si><t>Product</t></si>
         <si><t>Price</t></si>
         <si><t>Widget</t></si>
         <si><t>Note</t></si>
       </sst>`,
      'utf8',
    ),
  );
  zip.addFile(
    'xl/worksheets/sheet1.xml',
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
       <worksheet><sheetData>
         <row r="1">
           <c r="A1" t="s"><v>0</v></c>
           <c r="B1" t="s"><v>1</v></c>
           <c r="C1" t="s"><v>3</v></c>
         </row>
         <row r="2">
           <c r="A2" t="s"><v>2</v></c>
           <c r="B2"><v>42.5</v></c>
           <c r="C2" t="inlineStr"><is><t>In stock</t></is></c>
         </row>
       </sheetData></worksheet>`,
      'utf8',
    ),
  );
  return zip.toBuffer();
}

describe('Multimodal Reader & Spreadsheet Parsing', () => {
  it('parses an in-memory .xlsx archive into a Markdown table', () => {
    const res = extractXlsxBuffer(buildSampleXlsxBuffer());
    expect(res.kind).toBe('spreadsheet');
    expect(res.pages).toBe(1);
    expect(res.text).toContain('### Sales (2 rows)');
    expect(res.text).toContain('| Product | Price | Note |');
    expect(res.text).toContain('| Widget | 42.5 | In stock |');
  });

  it('parses quoted CSV and TSV into clean Markdown tables', async () => {
    const csvRows = parseDelimitedText('Name,City,Quote\n"Alice, A.",Dhaka,"He said ""hi"""\nBob,CTG,Hello', ',');
    expect(csvRows.length).toBe(3);
    expect(csvRows[1]).toEqual(['Alice, A.', 'Dhaka', 'He said "hi"']);
    const table = formatRowsAsMarkdownTable(csvRows);
    expect(table).toContain('| Name | City | Quote |');
    expect(table).toContain('| Alice, A. | Dhaka | He said "hi" |');

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-tsv-'));
    try {
      const tsvPath = path.join(tmpDir, 'sample.tsv');
      await fs.writeFile(tsvPath, 'ColA\tColB\n1\t2\n', 'utf8');
      const extracted = await extractDocumentText(tsvPath);
      expect(extracted.kind).toBe('spreadsheet');
      expect(extracted.text).toContain('| ColA | ColB |');
      expect(extracted.text).toContain('| 1 | 2 |');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('recognizes supported audio and video extensions', () => {
    expect(isMediaExtension('.mp3')).toBe(true);
    expect(isMediaExtension('.wav')).toBe(true);
    expect(isMediaExtension('.mp4')).toBe(true);
    expect(isMediaExtension('.webm')).toBe(true);
    expect(isMediaExtension('.mkv')).toBe(true);
    expect(isMediaExtension('.avi')).toBe(true);
    expect(isMediaExtension('.txt')).toBe(false);
  });

  it('parses an in-memory .pptx archive slide by slide', () => {
    const zip = new AdmZip();
    zip.addFile(
      'ppt/slides/slide1.xml',
      Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?>
         <p:sld><p:cSld><p:spTree>
           <a:p><a:r><a:t>Hello </a:t></a:r><a:r><a:t>World</a:t></a:r></a:p>
           <a:p><a:r><a:t>Bullet one</a:t></a:r></a:p>
         </p:spTree></p:cSld></p:sld>`,
        'utf8',
      ),
    );
    zip.addFile(
      'ppt/slides/slide2.xml',
      Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?>
         <p:sld><p:cSld><p:spTree>
           <a:p><a:r><a:t>Second Slide Summary</a:t></a:r></a:p>
         </p:spTree></p:cSld></p:sld>`,
        'utf8',
      ),
    );
    const res = extractPptxBuffer(zip.toBuffer());
    expect(res.kind).toBe('pptx');
    expect(res.pages).toBe(2);
    expect(res.text).toContain('### Slide 1');
    expect(res.text).toContain('Hello World');
    expect(res.text).toContain('Bullet one');
    expect(res.text).toContain('### Slide 2');
    expect(res.text).toContain('Second Slide Summary');
  });
});

describe('MCP Env & Two-Model Plan/Execute Split Persistence', () => {
  it('persists encrypted MCP env vars and planner/executor profile IDs', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-store-'));
    try {
      const store = new AnddyStore(tmpDir, {
        isEncryptionAvailable: () => true,
        encryptString: (plain) => Buffer.from(`MOCK:${plain}`, 'utf8'),
        decryptString: (buf) => buf.toString('utf8').replace(/^MOCK:/, ''),
      });
      const initial = await store.getSettings();
      const mcp: McpServerConfig = {
        id: 'mcp_github_test',
        name: 'GitHub',
        category: 'Dev',
        description: 'GitHub MCP',
        accountLabel: 'work',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-github'],
        env: {
          GITHUB_PERSONAL_ACCESS_TOKEN: 'ghp_test_token_123',
          OPENAPI_MCP_HEADERS: '{"Authorization":"Bearer ntn_secret"}',
          AUTH_HEADER: 'Bearer custom_token_xyz',
        },
        enabled: true,
      };
      await store.saveSettings({
        ...initial,
        mcpServers: [mcp],
        plannerProfileId: 'profile-nvidia-research',
        executorProfileId: 'profile-nvidia-coder',
      });

      // Verify raw disk payload encrypts MCP env token
      const rawJson = await fs.readFile(path.join(tmpDir, 'andy', 'settings.json'), 'utf8');
      expect(rawJson).not.toContain('ghp_test_token_123');
      expect(rawJson).not.toContain('ntn_secret');
      expect(rawJson).not.toContain('custom_token_xyz');
      expect(rawJson).toContain('enc:');

      // Verify decrypted reload matches AND preserves Bearer / JSON quotes intact
      const reloaded = await store.getSettings();
      expect(reloaded.plannerProfileId).toBe('profile-nvidia-research');
      expect(reloaded.executorProfileId).toBe('profile-nvidia-coder');
      expect(reloaded.mcpServers?.[0]?.env?.GITHUB_PERSONAL_ACCESS_TOKEN).toBe('ghp_test_token_123');
      expect(reloaded.mcpServers?.[0]?.env?.OPENAPI_MCP_HEADERS).toBe('{"Authorization":"Bearer ntn_secret"}');
      expect(reloaded.mcpServers?.[0]?.env?.AUTH_HEADER).toBe('Bearer custom_token_xyz');
      expect(reloaded.mcpServers?.[0]?.category).toBe('Dev');
      expect(reloaded.mcpServers?.[0]?.accountLabel).toBe('work');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('clears finished background tasks cleanly', async () => {
    const mgr = new BackgroundTaskManager();
    const t = mgr.start('Write-Output "done"', os.tmpdir(), 'Quick');
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const cur = mgr.list().find((item) => item.id === t.id);
      if (cur && cur.status !== 'running') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    const afterDone = mgr.list().find((item) => item.id === t.id);
    expect(afterDone?.status).not.toBe('running');
    const remaining = mgr.clearFinished();
    expect(remaining.length).toBe(0);
    mgr.dispose();
  });

  it('forwards custom headers/tokens for HTTP MCP requests and registers new agent tools', async () => {
    const toolNames = ASSISTANT_TOOLS.map((t) => t.name);
    expect(toolNames).toContain('get_background_task_output');
    expect(toolNames).toContain('read_media_file');

    const origFetch = globalThis.fetch;
    let capturedAuth = '';
    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      capturedAuth = headers.Authorization || '';
      return new Response(JSON.stringify({ result: { tools: [{ name: 'ping', description: 'Ping' }] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const mcpMgr = new McpManager();
      const tools = await mcpMgr.listServerTools({
        id: 'mcp_http_auth',
        name: 'AuthHTTP',
        transport: 'http',
        url: 'https://example.com/mcp',
        env: { Authorization: 'Bearer secret_http_token' },
        enabled: true,
      });
      expect(capturedAuth).toBe('Bearer secret_http_token');
      expect(tools.length).toBe(1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
