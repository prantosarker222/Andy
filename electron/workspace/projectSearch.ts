import fs from 'node:fs/promises';
import path from 'node:path';
import type { ProjectSearchMatch } from '../../shared/types';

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

export async function searchProjectText(
  rootDir: string,
  query: string,
  maxResults = 80,
): Promise<ProjectSearchMatch[]> {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const resolvedRoot = path.resolve(rootDir);
  const matches: ProjectSearchMatch[] = [];

  async function walk(dir: string) {
    if (matches.length >= maxResults) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (matches.length >= maxResults) return;
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        try {
          const stat = await fs.stat(full);
          if (stat.size > 512 * 1024) continue;
          const buf = await fs.readFile(full);
          let binary = false;
          for (let i = 0; i < Math.min(buf.length, 512); i++) {
            if (buf[i] === 0) {
              binary = true;
              break;
            }
          }
          if (binary) continue;
          const lines = buf.toString('utf8').split(/\r?\n/);
          const relPath = path.relative(resolvedRoot, full).replace(/\\/g, '/');
          for (let idx = 0; idx < lines.length; idx++) {
            if (lines[idx].toLowerCase().includes(needle)) {
              matches.push({
                filePath: full,
                relativePath: relPath,
                line: idx + 1,
                preview: lines[idx].trim().slice(0, 180),
              });
              if (matches.length >= maxResults) break;
            }
          }
        } catch {
          // Skip unreadable file
        }
      }
    }
  }

  await walk(resolvedRoot);
  return matches;
}
