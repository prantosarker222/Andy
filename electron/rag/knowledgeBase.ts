import fs from 'node:fs/promises';
import path from 'node:path';
import type { RagHit, RagIndexStats } from '../../shared/types';
import { extractDocumentText } from '../parsers/docReader';
import type { AnddyStore } from '../storage/store';

interface StoredRagChunk {
  sourcePath: string;
  relativePath: string;
  chunkIndex: number;
  text: string;
  vector?: number[];
}

interface StoredRagIndex {
  indexedAt: number;
  hasVectors: boolean;
  totalDocuments: number;
  chunks: StoredRagChunk[];
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  '.andy',
  'dist',
  'dist-electron',
  'release',
  '__pycache__',
  '.venv',
  'build',
]);

const INDEXABLE_EXTS = new Set([
  '.pdf',
  '.docx',
  '.md',
  '.txt',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.py',
  '.json',
  '.yml',
  '.yaml',
]);

function chunkText(text: string, size = 700, overlap = 100): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  const chunks: string[] = [];
  let pos = 0;
  while (pos < clean.length && chunks.length < 40) {
    chunks.push(clean.slice(pos, pos + size));
    if (pos + size >= clean.length) break;
    pos += Math.max(200, size - overlap);
  }
  return chunks;
}

function cosineSim(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

function lexicalScore(query: string, doc: string): number {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9_\u0980-\u09FF]+/i)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return 0;
  const hay = doc.toLowerCase();
  let hits = 0;
  for (const tok of tokens) {
    if (hay.includes(tok)) hits += 1;
  }
  return hits / tokens.length;
}

async function fetchNvidiaEmbeddings(
  texts: string[],
  apiKey: string,
  inputType: 'passage' | 'query' = 'passage',
  embedModel = 'nvidia/nv-embedqa-e5-v5',
): Promise<number[][] | null> {
  if (!apiKey.trim() || texts.length === 0) return null;
  try {
    const res = await fetch('https://integrate.api.nvidia.com/v1/embeddings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: embedModel,
        input: texts,
        input_type: inputType,
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
    const vecs = (json.data ?? []).map((d) => d.embedding ?? []);
    return vecs.length === texts.length ? vecs : null;
  } catch {
    return null;
  }
}

export class RagKnowledgeBase {
  private getIndexPath(store: AnddyStore): string {
    return path.join(store.getActiveDataDir(), 'rag-index.json');
  }

  private async loadIndex(store: AnddyStore): Promise<StoredRagIndex | null> {
    try {
      const raw = await fs.readFile(this.getIndexPath(store), 'utf8');
      return JSON.parse(raw) as StoredRagIndex;
    } catch {
      return null;
    }
  }

  async getStats(store: AnddyStore): Promise<RagIndexStats> {
    const idx = await this.loadIndex(store);
    if (!idx) return { totalDocuments: 0, totalChunks: 0, hasVectors: false };
    return {
      totalDocuments: idx.totalDocuments,
      totalChunks: idx.chunks.length,
      hasVectors: idx.hasVectors,
      indexedAt: idx.indexedAt,
    };
  }

  async rebuild(store: AnddyStore): Promise<RagIndexStats> {
    const [settings, notes] = await Promise.all([store.getSettings(), store.listNotes()]);
    const rootDir = path.resolve(settings.workingDirectory);
    const chunks: StoredRagChunk[] = [];
    let totalDocuments = 0;

    for (const note of notes.slice(0, 60)) {
      const noteChunks = chunkText(`${note.title}\n\n${note.content}`);
      if (noteChunks.length > 0) totalDocuments += 1;
      noteChunks.forEach((c, i) =>
        chunks.push({
          sourcePath: `note:${note.id}`,
          relativePath: `Notes/${note.title}`,
          chunkIndex: i,
          text: c,
        }),
      );
    }

    const walk = async (dir: string) => {
      if (totalDocuments >= 120 || chunks.length >= 400) return;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (totalDocuments >= 120 || chunks.length >= 400) break;
        if (SKIP_DIRS.has(e.name)) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          await walk(full);
        } else if (e.isFile()) {
          const ext = path.extname(e.name).toLowerCase();
          if (!INDEXABLE_EXTS.has(ext)) continue;
          try {
            const st = await fs.stat(full);
            if (st.size > 3 * 1024 * 1024) continue;
            const extracted = await extractDocumentText(full);
            const docChunks = chunkText(extracted.text);
            if (docChunks.length > 0) {
              totalDocuments += 1;
              const rel = path.relative(rootDir, full).replace(/\\/g, '/');
              docChunks.forEach((c, i) =>
                chunks.push({
                  sourcePath: full,
                  relativePath: rel,
                  chunkIndex: i,
                  text: c,
                }),
              );
            }
          } catch {
            // Skip unreadable file
          }
        }
      }
    };

    await walk(rootDir);

    const nvidiaKey =
      settings.profiles.find((p) => p.baseUrl.includes('nvidia.com') && p.apiKey.trim())?.apiKey.trim() || '';
    const embedModel =
      settings.ragEmbeddingModel?.trim() ||
      settings.modelPool?.find((e) => e.role === 'embed' && e.baseUrl.includes('nvidia.com'))?.id ||
      'nvidia/nv-embedqa-e5-v5';
    let hasVectors = false;
    if (nvidiaKey && chunks.length > 0) {
      for (let i = 0; i < Math.min(chunks.length, 150); i += 25) {
        const batch = chunks.slice(i, i + 25);
        const vecs = await fetchNvidiaEmbeddings(
          batch.map((b) => b.text),
          nvidiaKey,
          'passage',
          embedModel,
        );
        if (vecs) {
          hasVectors = true;
          vecs.forEach((v, j) => {
            chunks[i + j].vector = v;
          });
        }
      }
    }

    const stored: StoredRagIndex = {
      indexedAt: Date.now(),
      hasVectors,
      totalDocuments,
      chunks,
    };
    await fs.mkdir(path.dirname(this.getIndexPath(store)), { recursive: true });
    await fs.writeFile(this.getIndexPath(store), JSON.stringify(stored), 'utf8');

    return {
      totalDocuments,
      totalChunks: chunks.length,
      hasVectors,
      indexedAt: stored.indexedAt,
    };
  }

  async query(store: AnddyStore, queryText: string, topK = 6): Promise<RagHit[]> {
    let idx = await this.loadIndex(store);
    if (!idx) {
      await this.rebuild(store);
      idx = await this.loadIndex(store);
    }
    if (!idx || idx.chunks.length === 0) return [];

    const settings = await store.getSettings();
    const nvidiaKey =
      settings.profiles.find((p) => p.baseUrl.includes('nvidia.com') && p.apiKey.trim())?.apiKey.trim() || '';
    const embedModel =
      settings.ragEmbeddingModel?.trim() ||
      settings.modelPool?.find((e) => e.role === 'embed' && e.baseUrl.includes('nvidia.com'))?.id ||
      'nvidia/nv-embedqa-e5-v5';
    let qVec: number[] | null = null;
    if (idx.hasVectors && nvidiaKey) {
      const res = await fetchNvidiaEmbeddings([queryText], nvidiaKey, 'query', embedModel);
      qVec = res?.[0] ?? null;
    }

    return idx.chunks
      .map((c) => {
        const lex = lexicalScore(queryText, `${c.relativePath} ${c.text}`);
        const vec = qVec && c.vector ? Math.max(0, cosineSim(qVec, c.vector)) : 0;
        const score = qVec && c.vector ? vec * 0.7 + lex * 0.3 : lex;
        return {
          sourcePath: c.sourcePath,
          relativePath: c.relativePath,
          chunkIndex: c.chunkIndex,
          score: Number(score.toFixed(4)),
          snippet: c.text.slice(0, 420),
        };
      })
      .filter((h) => h.score > 0.05)
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
  }
}
