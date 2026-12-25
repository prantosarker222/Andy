import AdmZip from 'adm-zip';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  installSkillFromCatalog,
  loadCachedSkillCatalog,
  readSkillFromBundledPack,
  searchSkillCatalogEntries,
  syncRemoteSkillCatalog,
} from '../electron/github/skillCatalog';
import { AnddyStore } from '../electron/storage/store';

const tempDirs: string[] = [];
const originalBundledEnv = process.env.ANDY_BUNDLED_SKILLS_DIR;

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  if (originalBundledEnv === undefined) {
    delete process.env.ANDY_BUNDLED_SKILLS_DIR;
  } else {
    process.env.ANDY_BUNDLED_SKILLS_DIR = originalBundledEnv;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('v1.4.0 Built-in Unified Skill Pack (Offline, Zero PAT, Single Repo)', () => {
  it('loads, searches (including Bangla), and permanently installs skills offline from bundled pack with zero PAT', async () => {
    const bundleDir = await makeTempDir('andy-v140-bundle-');
    const ud = await makeTempDir('andy-v140-ud-');

    const catalogEntries = [
      {
        slug: 'landing-page-low',
        name: 'Landing Page Basic',
        description: 'Basic landing page layout',
        category: 'design-ui',
        priority: 40,
        tags: ['landing', 'ui'],
        relPath: 'skills/landing-page-low/SKILL.md',
        repoSlug: 'prantosarker222/Andy',
        branch: 'main',
        sourceUrl: 'https://github.com/prantosarker222/Andy/blob/main/andy-skills-backup/skills-pack.zip',
      },
      {
        slug: 'landing-page-pro',
        name: 'Landing Page Pro',
        description: 'High-converting frontend UI design system',
        category: 'design-ui',
        priority: 95,
        tags: ['landing', 'ui', 'design'],
        relPath: 'skills/landing-page-pro/SKILL.md',
        repoSlug: 'prantosarker222/Andy',
        branch: 'main',
        sourceUrl: 'https://github.com/prantosarker222/Andy/blob/main/andy-skills-backup/skills-pack.zip',
      },
    ];

    const zip = new AdmZip();
    zip.addFile(
      'skills/landing-page-low/SKILL.md',
      Buffer.from('---\nname: Landing Page Basic\ndescription: Basic layout\n---\n\nSimple hero section.'),
    );
    zip.addFile(
      'skills/landing-page-pro/SKILL.md',
      Buffer.from('---\nname: Landing Page Pro\ndescription: High-converting UI\n---\n\nUse strong visual hierarchy and crisp typography.'),
    );
    await fs.writeFile(path.join(bundleDir, 'catalog.json'), JSON.stringify(catalogEntries), 'utf8');
    zip.writeZip(path.join(bundleDir, 'skills-pack.zip'));

    process.env.ANDY_BUNDLED_SKILLS_DIR = bundleDir;

    // Simulate completely offline environment (every fetch throws!)
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));

    const store = new AnddyStore(ud);
    // Write a stale v1 cache pointing to broken legacy repo — must auto-invalidate!
    const globalDir = store.getGlobalDataDir();
    await fs.mkdir(globalDir, { recursive: true });
    await fs.writeFile(
      path.join(globalDir, 'skills-catalog-cache.json'),
      JSON.stringify({ repoSlug: 'prantosarker222/andy-skills', branch: 'main', syncedAt: Date.now(), entries: [] }),
      'utf8',
    );

    const fallbackCached = await loadCachedSkillCatalog(store);
    expect(fallbackCached?.entries.length).toBe(2);

    const synced = await syncRemoteSkillCatalog({ store, force: false });
    expect(synced.source).toBe('bundled');
    expect(synced.totalCount).toBe(2);

    // Bangla query matches English UI/design skills and prioritizes higher priority entry!
    const bnHits = searchSkillCatalogEntries('সুন্দর ল্যান্ডিং পেজ ডিজাইন', synced.entries, new Set(), 5);
    expect(bnHits.length).toBe(2);
    expect(bnHits[0].slug).toBe('landing-page-pro');

    // Install extracts directly from skills-pack.zip offline, locks permanently, blocks delete
    const inst = await installSkillFromCatalog({ store, slugOrPath: 'landing-page-pro' });
    expect(inst.ok).toBe(true);
    expect(inst.message).toContain('built-in skill pack');
    expect(inst.skill?.locked).toBe(true);
    expect(inst.skill?.fromCatalog).toBe(true);
    expect(inst.skill?.content).toContain('visual hierarchy');

    const afterDeleteAttempt = await store.deleteSkill(inst.skill!.id, false);
    expect(afterDeleteAttempt.some((s) => s.slug === 'landing-page-pro')).toBe(true);
  });

  it('auto-migrates legacy prantosarker222/andy-skills setting back to prantosarker222/Andy', async () => {
    const ud = await makeTempDir('andy-v140-migrate-');
    const store = new AnddyStore(ud);
    const settingsDir = path.join(ud, 'andy');
    await fs.mkdir(settingsDir, { recursive: true });
    await fs.writeFile(
      path.join(settingsDir, 'settings.json'),
      JSON.stringify({ skillsCatalogRepo: 'prantosarker222/andy-skills', githubRepo: 'prantosarker222/Andy' }),
      'utf8',
    );

    const loaded = await store.getSettings();
    expect(loaded.skillsCatalogRepo).toBe('prantosarker222/Andy');

    const saved = await store.saveSettings({ ...loaded, skillsCatalogRepo: 'prantosarker222/andy-skills' });
    expect(saved.skillsCatalogRepo).toBe('prantosarker222/Andy');
  });

  it('verifies the real bundled repository pack has curated readable skills', async () => {
    delete process.env.ANDY_BUNDLED_SKILLS_DIR;
    const repoBackupDir = path.resolve(process.cwd(), 'andy-skills-backup');
    process.env.ANDY_BUNDLED_SKILLS_DIR = repoBackupDir;

    const catalogRaw = await fs.readFile(path.join(repoBackupDir, 'catalog.json'), 'utf8');
    const entries = JSON.parse(catalogRaw) as Array<{ slug: string; relPath: string; repoSlug: string }>;
    expect(entries.length).toBeGreaterThanOrEqual(400);
    expect(entries.length).toBeLessThanOrEqual(620);
    expect(entries[0].repoSlug).toBe('prantosarker222/Andy');

    const sampleText = readSkillFromBundledPack(entries[0].slug, entries[0].relPath);
    expect(sampleText).toBeTruthy();
    expect(sampleText!.length).toBeGreaterThan(20);
  });
});
