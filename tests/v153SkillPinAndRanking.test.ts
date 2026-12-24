import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
import { searchSkillCatalogEntries } from '../electron/github/skillCatalog';
import { AnddyStore } from '../electron/storage/store';
import type { ChatStreamEvent, RemoteCatalogSkill } from '../shared/types';

const SAMPLE_CATALOG: RemoteCatalogSkill[] = [
  {
    slug: 'email-writer',
    name: 'Email Writer',
    description: 'Draft clear professional emails and follow-ups.',
    category: 'writing',
    relPath: 'skills/email-writer/SKILL.md',
    repoSlug: 'prantosarker222/Andy',
    branch: 'main',
    sourceUrl: 'https://github.com/prantosarker222/Andy/blob/main/skills/email-writer/SKILL.md',
  },
  {
    slug: 'tailwind-css',
    name: 'Tailwind CSS',
    description: 'Utility-first styling patterns and responsive layouts.',
    category: 'design',
    relPath: 'skills/tailwind-css/SKILL.md',
    repoSlug: 'prantosarker222/Andy',
    branch: 'main',
    sourceUrl: 'https://github.com/prantosarker222/Andy/blob/main/skills/tailwind-css/SKILL.md',
  },
  {
    slug: 'build-pipeline',
    name: 'Build Pipeline',
    description: 'CI/CD build scripts and release automation.',
    category: 'devops',
    relPath: 'skills/build-pipeline/SKILL.md',
    repoSlug: 'prantosarker222/Andy',
    branch: 'main',
    sourceUrl: 'https://github.com/prantosarker222/Andy/blob/main/skills/build-pipeline/SKILL.md',
  },
  {
    slug: 'ui-ux-pro-max',
    name: 'UI UX Pro Max',
    description: 'Modern landing page design, visual hierarchy, and frontend UX checklist.',
    category: 'design',
    priority: 2,
    tags: ['ui', 'ux', 'design', 'landing', 'frontend'],
    relPath: 'skills/ui-ux-pro-max/SKILL.md',
    repoSlug: 'prantosarker222/Andy',
    branch: 'main',
    sourceUrl: 'https://github.com/prantosarker222/Andy/blob/main/skills/ui-ux-pro-max/SKILL.md',
  },
  {
    slug: 'resume-builder',
    name: 'Resume Builder',
    description: 'Create ATS-friendly CV and career resumes for job interviews.',
    category: 'career',
    tags: ['cv', 'resume', 'job'],
    relPath: 'skills/resume-builder/SKILL.md',
    repoSlug: 'prantosarker222/Andy',
    branch: 'main',
    sourceUrl: 'https://github.com/prantosarker222/Andy/blob/main/skills/resume-builder/SKILL.md',
  },
  {
    slug: 'react-seo-guide',
    name: 'React SEO Guide',
    description: 'Technical SEO checklists for React apps.',
    category: 'marketing',
    tags: ['react', 'seo'],
    relPath: 'skills/react-seo-guide/SKILL.md',
    repoSlug: 'prantosarker222/Andy',
    branch: 'main',
    sourceUrl: 'https://github.com/prantosarker222/Andy/blob/main/skills/react-seo-guide/SKILL.md',
  },
  {
    slug: 'generic-helper',
    name: 'Generic Helper',
    description: 'Mentions react once in passing inside description.',
    category: 'general',
    relPath: 'skills/generic-helper/SKILL.md',
    repoSlug: 'prantosarker222/Andy',
    branch: 'main',
    sourceUrl: 'https://github.com/prantosarker222/Andy/blob/main/skills/generic-helper/SKILL.md',
  },
];

describe('v1.5.3 Smart Skill Ranking & Pin to Chat', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    delete process.env.ANDY_BUNDLED_SKILLS_DIR;
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('ignores English and Bangla greetings / stop-words when minScore > 0', () => {
    for (const q of ['hi', 'hello thanks', 'হ্যালো কেমন আছো', 'ok', 'ধন্যবাদ']) {
      const hits = searchSkillCatalogEntries(q, SAMPLE_CATALOG, new Set(), 5, {
        minScore: 8,
        allowSubstringFallback: false,
      });
      expect(hits, `Expected no hits for "${q}"`).toEqual([]);
    }
  });

  it('prevents false substring hits for short tokens like "ai" and "ui"', () => {
    const aiHits = searchSkillCatalogEntries('ai', SAMPLE_CATALOG, new Set(), 10, {
      minScore: 8,
      allowSubstringFallback: false,
    });
    expect(aiHits.map((h) => h.slug)).not.toContain('email-writer');
    expect(aiHits.map((h) => h.slug)).not.toContain('tailwind-css');

    const uiHits = searchSkillCatalogEntries('ui', SAMPLE_CATALOG, new Set(), 10, {
      minScore: 8,
      allowSubstringFallback: false,
    });
    expect(uiHits.map((h) => h.slug)).toContain('ui-ux-pro-max');
    expect(uiHits.map((h) => h.slug)).not.toContain('build-pipeline');
  });

  it('ranks Bangla domain queries accurately above noisy single-word hits', () => {
    const designHits = searchSkillCatalogEntries('ল্যান্ডিং পেজ ডিজাইন করো', SAMPLE_CATALOG, new Set(), 5, {
      minScore: 8,
      allowSubstringFallback: false,
    });
    expect(designHits[0]?.slug).toBe('ui-ux-pro-max');

    const cvHits = searchSkillCatalogEntries('সিভি বানাবো', SAMPLE_CATALOG, new Set(), 5, {
      minScore: 8,
      allowSubstringFallback: false,
    });
    expect(cvHits[0]?.slug).toBe('resume-builder');
  });

  it('injects pinned skills into system prompt, emits skills_activated (pinned + used), and preserves pins on fork', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-v153-'));
    tempDirs.push(dir);
    const store = new AnddyStore(dir);
    const settings = await store.getSettings();
    const prof = {
      ...settings.profiles[0],
      id: 'p1',
      name: 'Test',
      protocol: 'openai-compatible' as const,
      baseUrl: 'http://localhost:11434/v1',
      apiKey: 'test',
      model: 'test-model',
    };
    await store.saveSettings({
      ...settings,
      workingDirectory: dir,
      enableAssistantTools: true,
      autoInstallCatalogSkills: true,
      profiles: [prof],
      activeProfileId: 'p1',
    });

    await store.saveSkill({
      slug: 'my-pinned-skill',
      name: 'My Pinned Skill',
      description: 'Strict checklist skill',
      content: 'PINNED_RULE_XYZ: Always output 3 bullet points.',
      enabled: true,
    });
    await store.saveSkill({
      slug: 'extra-used-skill',
      name: 'Extra Used Skill',
      description: 'Loaded dynamically via read_skill',
      content: 'EXTRA_RULE_ABC',
      enabled: true,
    });

    const chat = await store.createChat(settings.activePersonaId, 'p1');
    chat.pinnedSkills = [{ slug: 'my-pinned-skill', name: 'My Pinned Skill' }];
    await store.saveChat(chat);

    // Fork must inherit pinnedSkills
    const forked = await store.forkChat(chat.id, 'missing');
    expect(forked?.pinnedSkills).toEqual([{ slug: 'my-pinned-skill', name: 'My Pinned Skill' }]);

    const events: ChatStreamEvent[] = [];
    const capturedPrompts: string[] = [];
    let callCount = 0;

    const engine = new AssistantEngine({
      store,
      emit: (ev) => events.push(ev),
      llmStreamFn: async (_profile, req) => {
        callCount += 1;
        capturedPrompts.push(req.messages[0]?.content || '');
        if (callCount === 1) {
          return {
            text: '',
            thinking: '',
            toolCalls: [{ id: 'tc_read', name: 'read_skill', arguments: { slug: 'extra-used-skill' } }],
          };
        }
        return { text: 'Done using both skills.', thinking: '', toolCalls: [] };
      },
    });

    await engine.send({
      chatId: chat.id,
      prompt: 'Please help me review this layout.',
      personaId: settings.activePersonaId,
      modelProfileId: 'p1',
      mode: 'agent',
    });

    // System prompt must contain full pinned skill content
    expect(capturedPrompts[0]).toContain('<pinned_skills count="1">');
    expect(capturedPrompts[0]).toContain('PINNED_RULE_XYZ: Always output 3 bullet points.');

    // Emitted skills_activated events must include both pinned and used badges
    const activatedEvents = events.filter((e) => e.type === 'skills_activated');
    expect(activatedEvents.length).toBeGreaterThanOrEqual(2);
    const lastActivated = activatedEvents[activatedEvents.length - 1];
    if (lastActivated.type === 'skills_activated') {
      expect(lastActivated.skills.some((s) => s.slug === 'my-pinned-skill' && s.source === 'pinned')).toBe(true);
      expect(lastActivated.skills.some((s) => s.slug === 'extra-used-skill' && s.source === 'used')).toBe(true);
    }

    // Persisted assistant message must retain activeSkills
    const reloaded = await store.getChat(chat.id);
    const lastAssistant = [...(reloaded?.messages ?? [])].reverse().find((m) => m.role === 'assistant');
    expect(lastAssistant?.activeSkills?.map((s) => s.slug)).toContain('my-pinned-skill');
    expect(lastAssistant?.activeSkills?.map((s) => s.slug)).toContain('extra-used-skill');
  });

  it('carries prior user context into smart skill ranking on short follow-up messages', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-v153-follow-'));
    tempDirs.push(dir);
    const store = new AnddyStore(dir);

    // Seed catalog cache with SAMPLE_CATALOG
    const cachePath = path.join(store.getGlobalDataDir(), 'skills-catalog-cache.json');
    await fs.mkdir(path.dirname(cachePath), { recursive: true });
    await fs.writeFile(
      cachePath,
      JSON.stringify({
        cacheVersion: 2,
        repoSlug: 'prantosarker222/Andy',
        branch: 'main',
        syncedAt: Date.now(),
        entries: SAMPLE_CATALOG,
      }),
      'utf8',
    );

    const settings = await store.getSettings();
    const prof = {
      ...settings.profiles[0],
      id: 'p1',
      name: 'Test',
      protocol: 'openai-compatible' as const,
      baseUrl: 'http://localhost:11434/v1',
      apiKey: 'test',
      model: 'test-model',
    };
    await store.saveSettings({
      ...settings,
      workingDirectory: dir,
      enableAssistantTools: true,
      autoInstallCatalogSkills: true,
      profiles: [prof],
      activeProfileId: 'p1',
    });

    const chat = await store.createChat(settings.activePersonaId, 'p1');
    chat.messages.push(
      {
        id: 'u1',
        role: 'user',
        content: 'Need help with React SEO guide checklist',
        timestamp: Date.now() - 1000,
      },
      {
        id: 'a1',
        role: 'assistant',
        content: 'Sure, tell me what to fix.',
        timestamp: Date.now() - 500,
      },
    );
    await store.saveChat(chat);

    let capturedSystem = '';
    const engine = new AssistantEngine({
      store,
      emit: () => {},
      llmStreamFn: async (_profile, req) => {
        capturedSystem = req.messages[0]?.content || '';
        return { text: 'Continuing with React SEO.', thinking: '', toolCalls: [] };
      },
    });

    await engine.send({
      chatId: chat.id,
      prompt: 'এটা ঠিক করো',
      personaId: settings.activePersonaId,
      modelProfileId: 'p1',
      mode: 'agent',
    });

    expect(capturedSystem).toContain('react-seo-guide');
  });
});
