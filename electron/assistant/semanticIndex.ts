import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { ModelProfile } from '../../shared/types';
import { sanitizeApiKey } from '../storage/store';

const IGNORED_DIRS = new Set(['node_modules', '.git', '.andy', 'dist', 'dist-electron', 'release', '__pycache__', '.venv']);
const TEXT_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.md', '.txt', '.json', '.yaml', '.yml',
  '.html', '.css', '.scss', '.sql', '.sh', '.ps1', '.java', '.kt', '.go', '.rs', '.cpp', '.c', '.h',
]);

export interface VectorEntry {
  file: string;
  chunkIdx: number;
  hash: string;
  text: string;
  embedding?: number[];
}

export interface SemanticHit {
  file: string;
  score: number;
  snippet: string;
}

function cosineSim(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? dot / denom : 0;
}

function lexicalScore(query: string, text: string): number {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9_\u0980-\u09ff]+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return 0;
  const lower = text.toLowerCase();
  let hits = 0;
  for (const tok of tokens) {
    if (lower.includes(tok)) hits += 1;
  }
  return hits / tokens.length;
}

async function fetchEmbeddings(
  texts: string[],
  inputType: 'passage' | 'query',
  profiles: ModelProfile[],
): Promise<number[][] | null> {
  const nimProf = profiles.find((p) => p.baseUrl.toLowerCase().includes('nvidia.com') && Boolean(sanitizeApiKey(p.apiKey)));
  const oaiProf = profiles.find((p) => p.baseUrl.toLowerCase().includes('api.openai.com') && Boolean(sanitizeApiKey(p.apiKey)));
  const target = nimProf ?? oaiProf;
  if (!target) return null;

  const apiKey = sanitizeApiKey(target.apiKey);
  const baseUrl = target.baseUrl.replace(/\/+$/, '');
  const isNvidia = baseUrl.includes('nvidia.com');

  try {
    const body: Record<string, unknown> = {
      model: isNvidia ? 'nvidia/nv-embedqa-e5-v5' : 'text-embedding-3-small',
      input: texts,
      ...(isNvidia ? { input_type: inputType, encoding_format: 'float', truncate: 'END' } : {}),
    };
    const res = await fetch(`${baseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(25000),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: Array<{ index?: number; embedding?: number[] }> };
    const sorted = [...(json.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    const vectors = sorted.map((d) => d.embedding ?? []);
    return vectors.length === texts.length ? vectors : null;
  } catch {
    return null;
  }
}

async function collectProjectChunks(workingDir: string): Promise<Array<{ file: string; chunkIdx: number; hash: string; text: string }>> {
  const chunks: Array<{ file: string; chunkIdx: number; hash: string; text: string }> = [];

  async function walk(dir: string) {
    if (chunks.length >= 120) return;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (chunks.length >= 120) return;
      if (IGNORED_DIRS.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(full);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (!TEXT_EXTS.has(ext)) continue;
        const stat = await fs.stat(full).catch(() => null);
        if (!stat || stat.size > 256 * 1024) continue;
        const content = await fs.readFile(full, 'utf8').catch(() => '');
        if (!content.trim()) continue;
        const rel = path.relative(workingDir, full);
        const step = 1200;
        for (let pos = 0, idx = 0; pos < content.length && chunks.length < 120; pos += step, idx++) {
          const slice = content.slice(pos, pos + 1400);
          const hash = crypto.createHash('sha1').update(slice).digest('hex').slice(0, 12);
          chunks.push({ file: rel, chunkIdx: idx, hash, text: `File: ${rel}\n${slice}` });
        }
      }
    }
  }

  await walk(workingDir);
  return chunks;
}

/**
 * Performs semantic vector search over the Project Folder using NVIDIA NIM
 * `nvidia/nv-embedqa-e5-v5` (cached in `<activeDataDir>/index/vectors.json`)
 * with instant lexical fallback if offline.
 */
export async function semanticSearchProject(params: {
  query: string;
  workingDir: string;
  activeDataDir: string;
  profiles: ModelProfile[];
  topK?: number;
}): Promise<{ mode: 'embeddings' | 'lexical'; hits: SemanticHit[] }> {
  const { query, workingDir, activeDataDir, profiles, topK = 6 } = params;
  const rawChunks = await collectProjectChunks(workingDir);
  if (rawChunks.length === 0) {
    return { mode: 'lexical', hits: [] };
  }

  const indexDir = path.join(activeDataDir, 'index');
  const indexPath = path.join(indexDir, 'vectors.json');
  let cached: VectorEntry[] = [];
  try {
    cached = JSON.parse(await fs.readFile(indexPath, 'utf8')) as VectorEntry[];
  } catch {
    cached = [];
  }
  const cacheMap = new Map(cached.map((c) => [`${c.file}:${c.chunkIdx}:${c.hash}`, c]));

  const merged: VectorEntry[] = rawChunks.map((c) => {
    const hit = cacheMap.get(`${c.file}:${c.chunkIdx}:${c.hash}`);
    return hit ?? { ...c };
  });

  const missing = merged.filter((m) => !m.embedding || m.embedding.length === 0);
  if (missing.length > 0) {
    // Batch up to 32 chunks per request
    for (let i = 0; i < missing.length; i += 32) {
      const batch = missing.slice(i, i + 32);
      const vecs = await fetchEmbeddings(
        batch.map((b) => b.text),
        'passage',
        profiles,
      );
      if (!vecs) break;
      for (let j = 0; j < batch.length; j++) {
        batch[j].embedding = vecs[j];
      }
    }
    await fs.mkdir(indexDir, { recursive: true }).catch(() => {});
    await fs.writeFile(indexPath, JSON.stringify(merged), 'utf8').catch(() => {});
  }

  const queryVecs = await fetchEmbeddings([query], 'query', profiles);
  if (queryVecs && queryVecs[0] && merged.some((m) => m.embedding && m.embedding.length > 0)) {
    const qv = queryVecs[0];
    const scored = merged
      .filter((m) => m.embedding && m.embedding.length > 0)
      .map((m) => ({
        file: m.file,
        score: Number(cosineSim(qv, m.embedding!).toFixed(4)),
        snippet: m.text.slice(0, 600),
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK);
    return { mode: 'embeddings', hits: scored };
  }

  const lexHits = merged
    .map((m) => ({
      file: m.file,
      score: Number(lexicalScore(query, m.text).toFixed(4)),
      snippet: m.text.slice(0, 600),
    }))
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);

  return { mode: 'lexical', hits: lexHits };
}
