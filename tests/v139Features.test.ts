import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { syncRemoteSkillCatalog } from '../electron/github/skillCatalog';
import { backupSkillsToGitHub, restoreSkillsFromGitHub } from '../electron/github/skillsBackup';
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

describe('v1.3.9 Audit Fixes — Vault Convergence, Tombstones & GitHub Backup Safety', () => {
  it('prevents deleted skills from resurrecting across projects and converges equal-length edits/toggles', async () => {
    const userData = await makeTempDir('andy-v139-ud-');
    const projA = await makeTempDir('andy-v139-projA-');
    const projB = await makeTempDir('andy-v139-projB-');

    const store = new AnddyStore(userData);
    const s = await store.getSettings();
    await store.saveSettings({ ...s, workingDirectory: projA });

    await store.saveSkill({
      slug: 'alpha',
      name: 'Alpha',
      description: 'First',
      content: 'v1',
      enabled: true,
    });
    await store.saveSkill({
      slug: 'beta',
      name: 'Beta',
      description: 'Second',
      content: 'v1',
      enabled: true,
    });

    // Switch to Project B so Project B caches both alpha & beta in .andy/skills.json
    await store.saveSettings({ ...(await store.getSettings()), workingDirectory: projB });
    expect((await store.listSkills()).map((x) => x.slug).sort()).toEqual(['alpha', 'beta']);

    // Switch back to Project A, delete alpha and toggle beta (enabled=false)
    await store.saveSettings({ ...(await store.getSettings()), workingDirectory: projA });
    const listA = await store.listSkills();
    const alpha = listA.find((x) => x.slug === 'alpha')!;
    const beta = listA.find((x) => x.slug === 'beta')!;
    await store.deleteSkill(alpha.id, true);
    await store.toggleSkill(beta.id);

    // Switch back to Project B: stale .andy/skills.json MUST NOT resurrect alpha, and beta MUST be disabled!
    await store.saveSettings({ ...(await store.getSettings()), workingDirectory: projB });
    const listB = await store.listSkills();
    expect(listB.map((x) => x.slug)).toEqual(['beta']);
    expect(listB[0].enabled).toBe(false);

    // Intentionally re-saving alpha clears tombstone and brings it back cleanly
    await store.saveSkill({
      slug: 'alpha',
      name: 'Alpha Reborn',
      description: 'Back again',
      content: 'v2',
      enabled: true,
    });
    expect((await store.listSkills()).some((x) => x.slug === 'alpha')).toBe(true);
  });

  it('merges backups additively so remote catalog skills are NEVER wiped out, and preserves locked/fromCatalog on restore', async () => {
    const userData = await makeTempDir('andy-v139-bk-');
    const store = new AnddyStore(userData);
    await store.saveSettings({
      ...(await store.getSettings()),
      githubRepo: 'alice/mega-skills',
      githubPat: 'ghp_testtoken_1234567890abcdefghijklmn',
    });

    // Only 1 local skill installed!
    await store.saveSkill({
      slug: 'local-new',
      name: 'Local New',
      description: 'Added locally',
      content: 'Local content',
      enabled: true,
      locked: true,
      fromCatalog: true,
    });

    const remoteSkills = [
      {
        id: 'r1',
        slug: 'remote-keep-1',
        name: 'Remote Keep 1',
        description: 'Existing remote #1',
        content: 'Remote content 1',
        enabled: true,
        locked: true,
        fromCatalog: true,
        updatedAt: Date.now() - 5000,
      },
      {
        id: 'r2',
        slug: 'remote-keep-2',
        name: 'Remote Keep 2',
        description: 'Existing remote #2',
        content: 'Remote content 2',
        enabled: true,
        locked: true,
        fromCatalog: true,
        updatedAt: Date.now() - 4000,
      },
    ];

    const uploadedBlobs: string[] = [];
    const uploadedTreePaths: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/repos/alice/mega-skills')) {
          return new Response(JSON.stringify({ default_branch: 'main' }), { status: 200 });
        }
        if (url.includes('/contents/andy-skills-backup/skills.json')) {
          // Return raw JSON (simulating Accept: application/vnd.github.raw >1MB support)
          return new Response(JSON.stringify(remoteSkills), {
            status: 200,
            headers: { 'content-type': 'text/plain; charset=utf-8' },
          });
        }
        if (url.includes('/contents/andy-skills-backup/catalog.json')) {
          return new Response(
            JSON.stringify([
              { slug: 'remote-keep-1', name: 'Remote Keep 1', description: 'Existing #1', relPath: 'andy-skills-backup/remote-keep-1/SKILL.md' },
              { slug: 'external-499', name: 'External 499', description: 'Must stay in catalog', relPath: 'skills/ext-499/SKILL.md' },
            ]),
            { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } },
          );
        }
        if (url.includes('/git/ref/heads/main')) {
          return new Response(JSON.stringify({ object: { sha: 'head-1' } }), { status: 200 });
        }
        if (url.includes('/git/commits/head-1')) {
          return new Response(JSON.stringify({ tree: { sha: 'tree-base-1' } }), { status: 200 });
        }
        if (url.endsWith('/git/blobs')) {
          const body = JSON.parse(String(init?.body || '{}')) as { content: string };
          uploadedBlobs.push(Buffer.from(body.content, 'base64').toString('utf8'));
          return new Response(JSON.stringify({ sha: `blob-${uploadedBlobs.length}` }), { status: 201 });
        }
        if (url.endsWith('/git/trees')) {
          const body = JSON.parse(String(init?.body || '{}')) as { tree: Array<{ path: string }> };
          for (const item of body.tree) uploadedTreePaths.push(item.path);
          return new Response(JSON.stringify({ sha: 'tree-new-1' }), { status: 201 });
        }
        if (url.endsWith('/git/commits')) {
          return new Response(JSON.stringify({ sha: 'commit-new-1' }), { status: 201 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );

    const bk = await backupSkillsToGitHub({ store });
    expect(bk.ok).toBe(true);
    // Only local-new SKILL.md + skills.json + catalog.json uploaded (unchanged remote SKILL.md skipped!)
    expect(uploadedTreePaths).toEqual([
      'andy-skills-backup/skills.json',
      'andy-skills-backup/catalog.json',
      'andy-skills-backup/local-new/SKILL.md',
    ]);
    // Merged skills.json MUST keep remote-keep-1, remote-keep-2, AND local-new
    const mergedSkills = JSON.parse(uploadedBlobs[0]) as Array<{ slug: string }>;
    expect(mergedSkills.map((x) => x.slug).sort()).toEqual(['local-new', 'remote-keep-1', 'remote-keep-2']);
    // Merged catalog.json MUST keep external-499 too!
    const mergedCatalog = JSON.parse(uploadedBlobs[1]) as Array<{ slug: string }>;
    expect(mergedCatalog.some((x) => x.slug === 'external-499')).toBe(true);

    // Restore from raw >1MB-capable response MUST preserve locked & fromCatalog flags
    const rs = await restoreSkillsFromGitHub({ store });
    expect(rs.ok).toBe(true);
    const r1 = rs.skills.find((x) => x.slug === 'remote-keep-1');
    expect(r1?.locked).toBe(true);
    expect(r1?.fromCatalog).toBe(true);

    // Catalog sync MUST read raw catalog.json cleanly without base64 truncation
    const cat = await syncRemoteSkillCatalog({ store, repoSlug: 'alice/mega-skills', force: true });
    expect(cat.totalCount).toBe(2);
    expect(cat.entries.some((e) => e.slug === 'external-499')).toBe(true);
  });
});
