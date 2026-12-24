import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseSkillFrontmatter } from '../electron/github/githubInspector';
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

describe('v1.3.6 Global Skill Vault & Upgrade Persistence', () => {
  it('syncs skills saved in Project A into the global vault so they persist in Project B and across updates', async () => {
    const userData = await makeTempDir('andy-v136-ud-');
    const projA = await makeTempDir('andy-v136-projA-');
    const projB = await makeTempDir('andy-v136-projB-');

    const store = new AnddyStore(userData);
    const s = await store.getSettings();
    await store.saveSettings({ ...s, workingDirectory: projA });

    await store.saveSkill({
      slug: 'react-pro',
      name: 'React Pro',
      description: 'Best practices for React',
      content: 'Always use hooks safely.',
      sourceUrl: 'https://github.com/vercel/react-skills',
      enabled: true,
    });

    // Global vault MUST contain the skill and its SKILL.md
    const globalSkillMd = path.join(userData, 'andy', 'skills', 'react-pro', 'SKILL.md');
    expect(await fs.readFile(globalSkillMd, 'utf8')).toContain('React Pro');

    // Switch working directory to a brand-new Project B
    const sA = await store.getSettings();
    await store.saveSettings({ ...sA, workingDirectory: projB });
    const skillsInB = await store.listSkills();
    expect(skillsInB.some((sk) => sk.slug === 'react-pro')).toBe(true);

    // Explicit delete removes from both Project B and global vault
    const target = skillsInB.find((sk) => sk.slug === 'react-pro')!;
    await store.deleteSkill(target.id);
    const afterDelete = await store.listSkills();
    expect(afterDelete.some((sk) => sk.slug === 'react-pro')).toBe(false);
    expect(await fs.access(globalSkillMd).then(() => true).catch(() => false)).toBe(false);
  });

  it('creates an automatic pre-upgrade snapshot of settings, skills, and global chats on new app version', async () => {
    const userData = await makeTempDir('andy-v136-snap-');
    const store = new AnddyStore(userData);
    const s = await store.getSettings();
    await store.saveSettings({ ...s, lastAppVersion: '1.3.5' });
    await store.saveSkill({
      slug: 'keep-me',
      name: 'Keep Me',
      description: 'Must survive upgrade',
      content: 'Important instructions',
      enabled: true,
    });
    const chat = await store.createChat();
    await store.saveChat({
      ...chat,
      title: 'Old Precious Chat',
      messages: [{ id: 'm1', role: 'user', content: 'Do not lose this!', timestamp: Date.now() }],
    });

    const snap = await store.ensureUpgradeSafetySnapshot('1.3.6');
    expect(snap.snapshotCreated).toBe(true);
    expect(snap.snapshotDir).toBeTruthy();

    // Snapshot MUST contain skills.json and chats/<id>.json
    const snapSkillsRaw = await fs.readFile(path.join(snap.snapshotDir!, 'skills.json'), 'utf8');
    expect(snapSkillsRaw).toContain('keep-me');
    const snapChatRaw = await fs.readFile(path.join(snap.snapshotDir!, 'chats', `${chat.id}.json`), 'utf8');
    expect(snapChatRaw).toContain('Old Precious Chat');

    // Original chat and skill remain untouched
    expect((await store.getChat(chat.id))?.title).toBe('Old Precious Chat');
    expect((await store.listSkills()).some((sk) => sk.slug === 'keep-me')).toBe(true);

    // Calling again on same version is a no-op
    const snapAgain = await store.ensureUpgradeSafetySnapshot('1.3.6');
    expect(snapAgain.snapshotCreated).toBe(false);
  });

  it('parses YAML frontmatter and plain markdown skills cleanly', () => {
    const withFm = '---\nname: "Awesome Skill"\ndescription: Does cool things\n---\n\n# Body\nFollow steps.';
    const p1 = parseSkillFrontmatter(withFm, 'fallback');
    expect(p1.name).toBe('Awesome Skill');
    expect(p1.description).toBe('Does cool things');
    expect(p1.content).toContain('# Body');

    const plain = '# Just Markdown\nRules here.';
    const p2 = parseSkillFrontmatter(plain, 'my-rule');
    expect(p2.name).toBe('my-rule');
    expect(p2.content).toBe(plain);
  });
});

describe('v1.3.6 GitHub Skills Backup & Restore', () => {
  it('backs up safe skills to andy-skills-backup/ while refusing secret leaks and restores additively', async () => {
    const userData = await makeTempDir('andy-v136-gh-');
    const store = new AnddyStore(userData);
    const s = await store.getSettings();
    await store.saveSettings({
      ...s,
      githubRepo: 'alice/andy-skills',
      githubPat: 'ghp_testtoken_1234567890abcdefghijklmn',
    });

    await store.saveSkill({
      slug: 'safe-skill',
      name: 'Safe Skill',
      description: 'Clean instructions',
      content: 'Use clean TypeScript types.',
      enabled: true,
    });
    await store.saveSkill({
      slug: 'leaky-skill',
      name: 'Leaky Skill',
      description: 'Bad skill with token',
      content: 'token=github_pat_11ABCDEF123456789012345678901234567890',
      enabled: true,
    });

    const uploadedPaths: string[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/repos/alice/andy-skills')) {
        return new Response(JSON.stringify({ default_branch: 'main' }), { status: 200 });
      }
      if (url.includes('/git/ref/heads/main')) {
        return new Response(JSON.stringify({ object: { sha: 'head-sha-1' } }), { status: 200 });
      }
      if (url.includes('/git/commits/head-sha-1')) {
        return new Response(JSON.stringify({ tree: { sha: 'base-tree-1' } }), { status: 200 });
      }
      if (url.endsWith('/git/blobs')) {
        return new Response(JSON.stringify({ sha: `blob-${uploadedPaths.length}` }), { status: 201 });
      }
      if (url.endsWith('/git/trees')) {
        const body = JSON.parse(String(init?.body || '{}')) as { tree?: Array<{ path: string }> };
        for (const item of body.tree ?? []) uploadedPaths.push(item.path);
        return new Response(JSON.stringify({ sha: 'new-tree-1' }), { status: 201 });
      }
      if (url.endsWith('/git/commits')) {
        return new Response(JSON.stringify({ sha: 'new-commit-1' }), { status: 201 });
      }
      if (url.includes('/contents/andy-skills-backup/skills.json')) {
        const remote = [
          {
            id: 'r1',
            slug: 'cloud-skill',
            name: 'Cloud Skill',
            description: 'Restored from GitHub',
            content: 'Hello from cloud backup!',
            enabled: true,
            updatedAt: Date.now() + 10_000,
          },
        ];
        return new Response(
          JSON.stringify({
            encoding: 'base64',
            content: Buffer.from(JSON.stringify(remote)).toString('base64'),
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const bk = await backupSkillsToGitHub({ store });
    expect(bk.ok).toBe(true);
    expect(bk.committedFiles).toBe(1); // leaky-skill skipped by secret scanner!
    expect(uploadedPaths).toContain('andy-skills-backup/skills.json');
    expect(uploadedPaths).toContain('andy-skills-backup/safe-skill/SKILL.md');
    expect(uploadedPaths.some((p) => p.includes('leaky-skill'))).toBe(false);

    const rs = await restoreSkillsFromGitHub({ store });
    expect(rs.ok).toBe(true);
    expect(rs.restoredCount).toBe(1);
    expect(rs.skills.some((sk) => sk.slug === 'cloud-skill')).toBe(true);
    // Additive merge kept safe-skill too!
    expect(rs.skills.some((sk) => sk.slug === 'safe-skill')).toBe(true);
  });
});
