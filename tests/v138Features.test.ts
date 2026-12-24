import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installSkillFromCatalog,
  searchSkillCatalogEntries,
  syncRemoteSkillCatalog,
} from '../electron/github/skillCatalog';
import { AnddyStore } from '../electron/storage/store';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('v1.3.8 On-Demand GitHub Skill Catalog (200-500+ skills) & Permanent Lock', () => {
  it('indexes 300 remote catalog skills in one request, searches fast, installs on-demand permanently, and blocks accidental delete', async () => {
    const ud = await makeTempDir('andy-v138-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    await store.saveSettings({ ...s, skillsCatalogRepo: 'alice/mega-skills' });

    const catalog300 = Array.from({ length: 300 }, (_, i) => ({
      slug: i === 123 ? 'seo-audit-pro' : `skill-${i}`,
      name: i === 123 ? 'SEO Audit Pro' : `Skill Number ${i}`,
      description: i === 123 ? 'Complete technical SEO audit checklist' : `General workflow #${i}`,
      relPath: i === 123 ? 'skills/seo-audit-pro/SKILL.md' : `skills/skill-${i}/SKILL.md`,
    }));

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.endsWith('/repos/alice/mega-skills')) {
          return new Response(JSON.stringify({ default_branch: 'main' }), { status: 200 });
        }
        if (url.includes('/contents/andy-skills-backup/catalog.json')) {
          return new Response(
            JSON.stringify({
              encoding: 'base64',
              content: Buffer.from(JSON.stringify(catalog300)).toString('base64'),
            }),
            { status: 200 },
          );
        }
        if (url.includes('raw.githubusercontent.com/alice/mega-skills/main/skills/seo-audit-pro/SKILL.md')) {
          return new Response(
            '---\nname: SEO Audit Pro\ndescription: Technical SEO checklist\n---\n\nCheck robots.txt and sitemap.xml.',
            { status: 200 },
          );
        }
        return new Response('not found', { status: 404 });
      }),
    );

    const synced = await syncRemoteSkillCatalog({ store, force: true });
    expect(synced.totalCount).toBe(300);
    expect(synced.fromCache).toBe(false);

    // Search hits exact relevant skill out of 300
    const hits = searchSkillCatalogEntries('need technical seo audit', synced.entries, new Set(), 5);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].slug).toBe('seo-audit-pro');
    expect(hits[0].alreadyInstalled).toBe(false);

    // Install on-demand: saved permanently with locked=true & fromCatalog=true
    const inst = await installSkillFromCatalog({ store, slugOrPath: 'seo-audit-pro' });
    expect(inst.ok).toBe(true);
    expect(inst.skill?.locked).toBe(true);
    expect(inst.skill?.fromCatalog).toBe(true);
    expect(inst.skill?.content).toContain('robots.txt');

    // Re-running search marks it alreadyInstalled
    const hitsAfter = searchSkillCatalogEntries('seo audit', synced.entries, new Set(['seo-audit-pro']), 5);
    expect(hitsAfter[0].alreadyInstalled).toBe(true);

    // Re-installing returns alreadyExisted without re-fetching
    const again = await installSkillFromCatalog({ store, slugOrPath: 'seo-audit-pro' });
    expect(again.ok).toBe(true);
    expect(again.alreadyExisted).toBe(true);

    // Normal delete (force=false) MUST NOT delete a locked permanent skill!
    const afterNormalDelete = await store.deleteSkill(inst.skill!.id, false);
    expect(afterNormalDelete.some((sk) => sk.slug === 'seo-audit-pro')).toBe(true);

    // Explicit force=true DOES remove it when user confirms
    const afterForceDelete = await store.deleteSkill(inst.skill!.id, true);
    expect(afterForceDelete.some((sk) => sk.slug === 'seo-audit-pro')).toBe(false);

    // Second sync uses local cache cleanly
    const cached = await syncRemoteSkillCatalog({ store, force: false });
    expect(cached.fromCache).toBe(true);
    expect(cached.totalCount).toBe(300);
  });
});
