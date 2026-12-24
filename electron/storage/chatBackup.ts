import AdmZip from 'adm-zip';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ChatSession } from '../../shared/types';
import type { AnddyStore } from './store';

export const BACKUP_FORMAT = 'andy-chat-backup';
export const BACKUP_VERSION = 1;
const MAX_SINGLE_FILE_BYTES = 50 * 1024 * 1024; // 50 MB per included file

export interface BackupFileEntry {
  originalPath: string;
  relativePath: string;
  sizeBytes: number;
}

export interface ChatBackupManifest {
  format: typeof BACKUP_FORMAT;
  version: number;
  appVersion: string;
  createdAt: number;
  chatId: string;
  chatTitle: string;
  originalWorkingDirectory: string;
  includedFiles: BackupFileEntry[];
  missingFiles: string[];
}

export interface ExportChatBackupResult {
  ok: boolean;
  filePath: string;
  includedCount: number;
  missingFiles: string[];
  error?: string;
}

export interface RestoreChatBackupResult {
  ok: boolean;
  chat?: ChatSession;
  restoredFiles: number;
  skippedFiles: number;
  targetDir?: string;
  error?: string;
}

function normalizePosixRel(rel: string): string {
  return rel.replace(/\\/g, '/').replace(/^\/+/, '');
}

function isSafeRelativeZipPath(rel: string): boolean {
  if (!rel || rel.includes('\0')) return false;
  const norm = normalizePosixRel(rel);
  if (/^[a-zA-Z]:/.test(norm)) return false;
  const parts = norm.split('/');
  if (parts.some((p) => p === '..' || p === '')) return false;
  return true;
}

function isInsideDir(baseDir: string, candidatePath: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const baseWithSep = resolvedBase.endsWith(path.sep) ? resolvedBase : `${resolvedBase}${path.sep}`;
  if (process.platform === 'win32') {
    return (
      resolvedCandidate.toLowerCase() === resolvedBase.toLowerCase() ||
      resolvedCandidate.toLowerCase().startsWith(baseWithSep.toLowerCase())
    );
  }
  return resolvedCandidate === resolvedBase || resolvedCandidate.startsWith(baseWithSep);
}

function collectCandidatePaths(chat: ChatSession): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (p?: string) => {
    const clean = typeof p === 'string' ? p.trim() : '';
    if (!clean) return;
    const key = process.platform === 'win32' ? clean.toLowerCase() : clean;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  for (const chg of chat.fileChanges ?? []) {
    if (!chg.reverted) add(chg.filePath);
  }
  for (const msg of [...(chat.archivedMessages ?? []), ...(chat.messages ?? [])]) {
    for (const act of msg.toolActivities ?? []) {
      if (act.mediaPath) add(act.mediaPath);
    }
  }
  return out;
}

function uniqueRelativePath(desired: string, used: Set<string>): string {
  const norm = normalizePosixRel(desired);
  const key = process.platform === 'win32' ? norm.toLowerCase() : norm;
  if (!used.has(key)) {
    used.add(key);
    return norm;
  }
  const ext = path.posix.extname(norm);
  const base = norm.slice(0, norm.length - ext.length);
  let i = 2;
  while (true) {
    const candidate = `${base}_${i}${ext}`;
    const cKey = process.platform === 'win32' ? candidate.toLowerCase() : candidate;
    if (!used.has(cKey)) {
      used.add(cKey);
      return candidate;
    }
    i++;
  }
}

export async function exportChatBackup(params: {
  chat: ChatSession;
  workingDirectory: string;
  outputPath: string;
  appVersion: string;
}): Promise<ExportChatBackupResult> {
  const { chat, workingDirectory, outputPath, appVersion } = params;
  try {
    const zip = new AdmZip();
    const resolvedWorkDir = path.resolve(workingDirectory || process.cwd());
    const candidates = collectCandidatePaths(chat);
    const usedRelPaths = new Set<string>();
    const includedFiles: BackupFileEntry[] = [];
    const missingFiles: string[] = [];

    for (const origPath of candidates) {
      const absPath = path.isAbsolute(origPath) ? path.resolve(origPath) : path.resolve(resolvedWorkDir, origPath);
      try {
        const st = await fs.stat(absPath);
        if (!st.isFile()) {
          missingFiles.push(`${origPath} (not a file)`);
          continue;
        }
        if (st.size > MAX_SINGLE_FILE_BYTES) {
          missingFiles.push(`${origPath} (exceeds 50 MB limit)`);
          continue;
        }
        let rawRel: string;
        if (isInsideDir(resolvedWorkDir, absPath)) {
          rawRel = normalizePosixRel(path.relative(resolvedWorkDir, absPath));
        } else {
          const safeBase = path.basename(absPath).replace(/[^a-zA-Z0-9._-]/g, '_') || 'file';
          rawRel = `_external/${safeBase}`;
        }
        if (!isSafeRelativeZipPath(rawRel)) {
          const safeBase = path.basename(absPath).replace(/[^a-zA-Z0-9._-]/g, '_') || 'file';
          rawRel = `_external/${safeBase}`;
        }
        const relPath = uniqueRelativePath(rawRel, usedRelPaths);
        const buf = await fs.readFile(absPath);
        zip.addFile(`files/${relPath}`, buf);
        includedFiles.push({
          originalPath: origPath,
          relativePath: relPath,
          sizeBytes: buf.byteLength,
        });
      } catch {
        missingFiles.push(origPath);
      }
    }

    const manifest: ChatBackupManifest = {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      appVersion,
      createdAt: Date.now(),
      chatId: chat.id,
      chatTitle: chat.title,
      originalWorkingDirectory: resolvedWorkDir,
      includedFiles,
      missingFiles,
    };

    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    zip.addFile('chat.json', Buffer.from(JSON.stringify(chat, null, 2), 'utf8'));

    await fs.mkdir(path.dirname(path.resolve(outputPath)), { recursive: true });
    zip.writeZip(outputPath);

    return {
      ok: true,
      filePath: outputPath,
      includedCount: includedFiles.length,
      missingFiles,
    };
  } catch (err) {
    return {
      ok: false,
      filePath: outputPath,
      includedCount: 0,
      missingFiles: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function restoreChatBackup(params: {
  zipPath: string;
  targetDir: string;
  store: AnddyStore;
}): Promise<RestoreChatBackupResult> {
  const { zipPath, targetDir, store } = params;
  try {
    const resolvedTargetDir = path.resolve(targetDir);
    const zip = new AdmZip(zipPath);

    const manifestEntry = zip.getEntry('manifest.json');
    const chatEntry = zip.getEntry('chat.json');
    if (!manifestEntry || !chatEntry) {
      return { ok: false, restoredFiles: 0, skippedFiles: 0, error: 'Invalid backup archive: missing manifest.json or chat.json.' };
    }

    const manifest = JSON.parse(manifestEntry.getData().toString('utf8')) as Partial<ChatBackupManifest>;
    if (manifest.format !== BACKUP_FORMAT) {
      return { ok: false, restoredFiles: 0, skippedFiles: 0, error: 'Unsupported backup format.' };
    }

    const rawChat = JSON.parse(chatEntry.getData().toString('utf8')) as ChatSession;
    if (!rawChat || typeof rawChat !== 'object' || !Array.isArray(rawChat.messages)) {
      return { ok: false, restoredFiles: 0, skippedFiles: 0, error: 'Corrupted chat.json inside backup.' };
    }

    await fs.mkdir(resolvedTargetDir, { recursive: true });

    const remap = new Map<string, string>();
    const relToOriginal = new Map<string, string>();
    for (const entry of manifest.includedFiles ?? []) {
      if (entry?.relativePath && entry?.originalPath) {
        const key = normalizePosixRel(entry.relativePath);
        relToOriginal.set(process.platform === 'win32' ? key.toLowerCase() : key, entry.originalPath);
      }
    }

    let restoredFiles = 0;
    let skippedFiles = 0;
    const baseWithSep = resolvedTargetDir.endsWith(path.sep) ? resolvedTargetDir : `${resolvedTargetDir}${path.sep}`;

    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const entryName = normalizePosixRel(entry.entryName);
      if (!entryName.startsWith('files/')) continue;
      const rel = entryName.slice('files/'.length);
      if (!isSafeRelativeZipPath(rel)) {
        skippedFiles++;
        continue;
      }
      const destPath = path.resolve(resolvedTargetDir, ...rel.split('/'));
      // Strict zip-slip guard: never allow extraction outside resolvedTargetDir
      const inside =
        process.platform === 'win32'
          ? destPath.toLowerCase().startsWith(baseWithSep.toLowerCase())
          : destPath.startsWith(baseWithSep);
      if (!inside) {
        skippedFiles++;
        continue;
      }
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      await fs.writeFile(destPath, entry.getData());
      restoredFiles++;

      const orig = relToOriginal.get(process.platform === 'win32' ? rel.toLowerCase() : rel);
      if (orig) {
        remap.set(orig, destPath);
        remap.set(orig.toLowerCase(), destPath);
        remap.set(path.resolve(orig).toLowerCase(), destPath);
      }
    }

    const resolveRemapped = (orig?: string): string | undefined => {
      if (!orig) return orig;
      return remap.get(orig) ?? remap.get(orig.toLowerCase()) ?? remap.get(path.resolve(orig).toLowerCase()) ?? orig;
    };

    const settings = await store.getSettings();
    const personaExists = settings.personas.some((p) => p.id === rawChat.personaId);
    const profileExists = settings.profiles.some((p) => p.id === rawChat.modelProfileId);

    const existingSameId = rawChat.id ? await store.getChat(rawChat.id) : null;
    const assignedId = !rawChat.id || existingSameId ? `chat_${crypto.randomUUID().slice(0, 8)}` : rawChat.id;

    const remapMessages = (msgs: ChatSession['messages'] | undefined) =>
      msgs?.map((m) => ({
        ...m,
        toolActivities: m.toolActivities?.map((a) =>
          a.mediaPath ? { ...a, mediaPath: resolveRemapped(a.mediaPath) } : a,
        ),
      }));

    const restoredChat: ChatSession = {
      ...rawChat,
      id: assignedId,
      personaId: personaExists ? rawChat.personaId : settings.activePersonaId,
      modelProfileId: profileExists ? rawChat.modelProfileId : settings.activeProfileId,
      messages: remapMessages(rawChat.messages) ?? [],
      archivedMessages: remapMessages(rawChat.archivedMessages),
      fileChanges: rawChat.fileChanges?.map((chg) => ({
        ...chg,
        filePath: resolveRemapped(chg.filePath) ?? chg.filePath,
      })),
    };

    const saved = await store.saveChat(restoredChat);
    return {
      ok: true,
      chat: saved,
      restoredFiles,
      skippedFiles,
      targetDir: resolvedTargetDir,
    };
  } catch (err) {
    return {
      ok: false,
      restoredFiles: 0,
      skippedFiles: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
