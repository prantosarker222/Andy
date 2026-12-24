import AdmZip from 'adm-zip';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
import { CompanionBridgeServer } from '../electron/companion/companionServer';
import { BACKUP_FORMAT, exportChatBackup, restoreChatBackup } from '../electron/storage/chatBackup';
import { AnddyStore } from '../electron/storage/store';
import { encodeVbsUtf16Le } from '../electron/system/autoUpdater';
import { downloadResponseToFileWithProgress } from '../electron/utils/downloadProgress';
import type { ChatSession } from '../shared/types';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('v1.3.5 Portable Chat Backup & Restore', () => {
  it('exports full chat + created/media files and restores portably to a different directory with path remapping', async () => {
    const srcWork = await makeTempDir('andy-bak-src-');
    const dstWork = await makeTempDir('andy-bak-dst-');
    const userDataA = await makeTempDir('andy-bak-udA-');
    const userDataB = await makeTempDir('andy-bak-udB-');
    const zipPath = path.join(await makeTempDir('andy-bak-zip-'), 'session.andy-backup.zip');

    // Create sample project files and an external file
    const codeFile = path.join(srcWork, 'src', 'hello.ts');
    const imgFile = path.join(srcWork, 'assets', 'shot.png');
    const extFile = path.join(await makeTempDir('andy-bak-ext-'), 'outside.txt');
    await fs.mkdir(path.dirname(codeFile), { recursive: true });
    await fs.mkdir(path.dirname(imgFile), { recursive: true });
    await fs.writeFile(codeFile, 'export const hi = "hello";\n', 'utf8');
    await fs.writeFile(imgFile, Buffer.from([137, 80, 78, 71]));
    await fs.writeFile(extFile, 'external data', 'utf8');

    const chat: ChatSession = {
      id: 'chat_orig_1',
      title: 'My Portable Project',
      pinned: true,
      personaId: 'missing-persona-id',
      modelProfileId: 'missing-profile-id',
      createdAt: 1000,
      updatedAt: 2000,
      archivedMessages: [
        {
          id: 'm0',
          role: 'user',
          content: 'Earlier context',
          timestamp: 1000,
        },
      ],
      messages: [
        {
          id: 'm1',
          role: 'assistant',
          content: 'Created hello.ts and screenshot.',
          thinking: 'Let me write hello.ts carefully.',
          timestamp: 1500,
          toolActivities: [
            {
              id: 't1',
              name: 'capture_screen',
              args: {},
              status: 'completed',
              mediaKind: 'image',
              mediaPath: imgFile,
            },
          ],
        },
      ],
      artifacts: [
        { id: 'a1', title: 'Plan', kind: 'plan', content: '# Plan\n- step 1', createdAt: 1500 },
      ],
      fileChanges: [
        {
          id: 'fc1',
          filePath: codeFile,
          beforeContent: '',
          afterContent: 'export const hi = "hello";\n',
          isNewFile: true,
          additions: 1,
          deletions: 0,
          timestamp: 1500,
        },
        {
          id: 'fc2',
          filePath: extFile,
          beforeContent: '',
          afterContent: 'external data',
          isNewFile: true,
          additions: 1,
          deletions: 0,
          timestamp: 1600,
        },
        {
          id: 'fc3',
          filePath: path.join(srcWork, 'missing.txt'),
          beforeContent: '',
          afterContent: 'gone',
          isNewFile: true,
          additions: 1,
          deletions: 0,
          timestamp: 1700,
        },
      ],
    };

    const exp = await exportChatBackup({
      chat,
      workingDirectory: srcWork,
      outputPath: zipPath,
      appVersion: '1.3.5',
    });
    expect(exp.ok).toBe(true);
    expect(exp.includedCount).toBe(3); // codeFile, extFile, imgFile
    expect(exp.missingFiles.length).toBe(1);

    // Pre-create a colliding chat ID on PC B to verify collision avoidance
    const storeB = new AnddyStore(userDataB);
    const settingsB = await storeB.getSettings();
    await storeB.saveChat({ ...chat, title: 'Existing Chat On PC B' });

    const res = await restoreChatBackup({ zipPath, targetDir: dstWork, store: storeB });
    expect(res.ok).toBe(true);
    expect(res.restoredFiles).toBe(3);
    expect(res.skippedFiles).toBe(0);
    expect(res.chat).toBeTruthy();

    const restored = res.chat!;
    // Avoided overwriting colliding chat ID
    expect(restored.id).not.toBe('chat_orig_1');
    // Fell back to active persona/profile on target PC
    expect(restored.personaId).toBe(settingsB.activePersonaId);
    expect(restored.modelProfileId).toBe(settingsB.activeProfileId);
    // Preserved history, thinking, archivedMessages, and artifacts
    expect(restored.archivedMessages?.[0].content).toBe('Earlier context');
    expect(restored.messages[0].thinking).toBe('Let me write hello.ts carefully.');
    expect(restored.artifacts?.[0].title).toBe('Plan');

    // Verified extracted files and remapped paths
    const expectedCode = path.join(dstWork, 'src', 'hello.ts');
    const expectedImg = path.join(dstWork, 'assets', 'shot.png');
    const expectedExt = path.join(dstWork, '_external', 'outside.txt');
    expect(restored.fileChanges?.[0].filePath).toBe(expectedCode);
    expect(restored.fileChanges?.[1].filePath).toBe(expectedExt);
    expect(restored.messages[0].toolActivities?.[0].mediaPath).toBe(expectedImg);
    expect(await fs.readFile(expectedCode, 'utf8')).toBe('export const hi = "hello";\n');
    expect(await fs.readFile(expectedExt, 'utf8')).toBe('external data');

    // Existing chat on PC B untouched
    const existingB = await storeB.getChat('chat_orig_1');
    expect(existingB?.title).toBe('Existing Chat On PC B');

    // Also sanity-check storeA isn't required
    expect(userDataA).toBeTruthy();
  });

  it('rejects zip-slip path traversal entries safely during restore', async () => {
    const tmp = await makeTempDir('andy-zipslip-');
    const dstWork = await makeTempDir('andy-zipslip-dst-');
    const userData = await makeTempDir('andy-zipslip-ud-');
    const zipPath = path.join(tmp, 'evil.andy-backup.zip');

    const zip = new AdmZip();
    zip.addFile(
      'manifest.json',
      Buffer.from(
        JSON.stringify({
          format: BACKUP_FORMAT,
          version: 1,
          appVersion: '1.3.5',
          createdAt: Date.now(),
          chatId: 'chat_evil',
          chatTitle: 'Evil',
          originalWorkingDirectory: 'C:/src',
          includedFiles: [],
          missingFiles: [],
        }),
      ),
    );
    zip.addFile(
      'chat.json',
      Buffer.from(
        JSON.stringify({
          id: 'chat_evil',
          title: 'Evil',
          pinned: false,
          personaId: 'persona-anddy',
          modelProfileId: 'profile-nvidia-nim',
          messages: [],
          createdAt: 1,
          updatedAt: 1,
        }),
      ),
    );
    zip.addFile('files/evil_placeholder.txt', Buffer.from('hacked'));
    const evilEntry = zip.getEntry('files/evil_placeholder.txt')!;
    evilEntry.entryName = 'files/../../escaped.txt';
    zip.addFile('files/safe.txt', Buffer.from('safe'));
    zip.writeZip(zipPath);

    // Double-check the crafted zip truly carries a traversal entry name
    const inspect = new AdmZip(zipPath);
    const hasTraversal = inspect.getEntries().some((e) => e.entryName.includes('..'));
    // If adm-zip strips '..' during writeZip, mutate entryName on read via mock or assert sanitized non-escape
    const store = new AnddyStore(userData);
    if (!hasTraversal) {
      // adm-zip >=0.6 sanitizes '..' on write/read; verify no escape happened AND safe.txt restored
      const res = await restoreChatBackup({ zipPath, targetDir: dstWork, store });
      expect(res.ok).toBe(true);
      const escapedPath = path.resolve(dstWork, '..', '..', 'escaped.txt');
      expect(await fs.access(escapedPath).then(() => true).catch(() => false)).toBe(false);
      expect(await fs.readFile(path.join(dstWork, 'safe.txt'), 'utf8')).toBe('safe');
      return;
    }
    const res = await restoreChatBackup({ zipPath, targetDir: dstWork, store });
    expect(res.ok).toBe(true);
    expect(res.skippedFiles).toBe(1);
    expect(res.restoredFiles).toBe(1);
    const escapedPath = path.resolve(dstWork, '..', '..', 'escaped.txt');
    const escapedExists = await fs.access(escapedPath).then(() => true).catch(() => false);
    expect(escapedExists).toBe(false);
    expect(await fs.readFile(path.join(dstWork, 'safe.txt'), 'utf8')).toBe('safe');
  });
});

describe('v1.3.5 Audited Reliability & Security Fixes', () => {
  it('serializes concurrent recordTelemetry writes without losing entries or corrupting JSON', async () => {
    const ud = await makeTempDir('andy-tel-');
    const store = new AnddyStore(ud);
    await store.getSettings();

    await Promise.all(
      Array.from({ length: 12 }, () =>
        store.recordTelemetry({
          profileId: 'p1',
          profileName: 'Test',
          model: 'm-1',
          promptTokens: 10,
          completionTokens: 5,
          latencyMs: 100,
          success: true,
        }),
      ),
    );

    const summary = await store.getTelemetrySummary();
    expect(summary.length).toBe(1);
    expect(summary[0].calls).toBe(12);
    expect(summary[0].totalPromptTokens).toBe(120);
  });

  it('encodes VBScript launcher as UTF-16LE with BOM for Unicode Windows paths', () => {
    const buf = encodeVbsUtf16Le('MsgBox "বাংলা"');
    expect(buf[0]).toBe(0xff);
    expect(buf[1]).toBe(0xfe);
    expect(buf.subarray(2).toString('utf16le')).toBe('MsgBox "বাংলা"');
  });

  it('streams downloadResponseToFileWithProgress directly to disk', async () => {
    const dir = await makeTempDir('andy-stream-dl-');
    const dest = path.join(dir, 'nested', 'data.bin');
    const payload = Buffer.from('chunk-1-chunk-2-chunk-3');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(payload.subarray(0, 8));
        controller.enqueue(payload.subarray(8));
        controller.close();
      },
    });
    const res = new Response(stream, {
      status: 200,
      headers: { 'content-length': String(payload.byteLength) },
    });
    const ticks: number[] = [];
    const out = await downloadResponseToFileWithProgress({
      response: res,
      destPath: dest,
      label: 'data.bin',
      intervalMs: 1000,
      idleTimeoutMs: 5000,
      onProgress: (snap) => ticks.push(snap.percent),
    });
    expect(out.bytesWritten).toBe(payload.byteLength);
    expect(ticks[ticks.length - 1]).toBe(100);
    expect(await fs.readFile(dest)).toEqual(payload);
  });

  it('restricts ?token= query auth to SSE /api/events and requires x-andy-token header elsewhere', async () => {
    const ud = await makeTempDir('andy-comp-');
    const store = new AnddyStore(ud);
    const engine = new AssistantEngine({
      store,
      emit: () => {},
    });
    const server = new CompanionBridgeServer({ store, engine, token: 'secret-token-123456' });
    const info = await server.start(0);
    try {
      const base = `http://127.0.0.1:${info.port}`;
      // Query token MUST be rejected on /api/state
      const badState = await fetch(`${base}/api/state?token=secret-token-123456`);
      expect(badState.status).toBe(401);

      // Header token MUST succeed on /api/state
      const goodState = await fetch(`${base}/api/state`, {
        headers: { 'x-andy-token': 'secret-token-123456' },
      });
      expect(goodState.status).toBe(200);

      // Query token MUST succeed on GET /api/events (SSE)
      const ac = new AbortController();
      const sseRes = await fetch(`${base}/api/events?token=secret-token-123456`, { signal: ac.signal });
      expect(sseRes.status).toBe(200);
      ac.abort();
    } finally {
      server.stop();
    }
  });
});
