import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
import { getBuiltInSkillBySlug, listBuiltInSkillsPage } from '../electron/github/skillCatalog';
import { AnddyStore } from '../electron/storage/store';
import type { ModelProfile } from '../shared/types';

const tempDirs: string[] = [];
const originalBundledEnv = process.env.ANDY_BUNDLED_SKILLS_DIR;

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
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

describe('v1.5.2 First-Class Pre-Installed Built-in Skills (Curated Pack Ready Offline)', () => {
  it('browses, filters by category & Bangla query, and paginates curated built-in skills cleanly', async () => {
    process.env.ANDY_BUNDLED_SKILLS_DIR = path.resolve(process.cwd(), 'andy-skills-backup');

    const page1 = await listBuiltInSkillsPage({ offset: 0, limit: 25 });
    expect(page1.total).toBeGreaterThanOrEqual(400);
    expect(page1.total).toBeLessThanOrEqual(620);
    expect(page1.filteredTotal).toBe(page1.total);
    expect(page1.items.length).toBe(25);
    expect(page1.categories.length).toBeGreaterThan(5);

    const page2 = await listBuiltInSkillsPage({ offset: 25, limit: 25 });
    expect(page2.items.length).toBe(25);
    expect(page2.items[0].slug).not.toBe(page1.items[0].slug);

    const designCat = await listBuiltInSkillsPage({ category: 'design-ui', limit: 20 });
    expect(designCat.filteredTotal).toBeGreaterThanOrEqual(40);
    expect(designCat.items.every((i) => i.category === 'design-ui')).toBe(true);

    const bnSearch = await listBuiltInSkillsPage({ query: 'ডিজাইন', limit: 10 });
    expect(bnSearch.filteredTotal).toBeGreaterThan(0);
    expect(bnSearch.items.length).toBeGreaterThan(0);
  });

  it('reads built-in SKILL.md directly via getBuiltInSkillBySlug and AssistantEngine read_skill without manual install', async () => {
    process.env.ANDY_BUNDLED_SKILLS_DIR = path.resolve(process.cwd(), 'andy-skills-backup');

    const first = await listBuiltInSkillsPage({ limit: 1 });
    const slug = first.items[0].slug;
    const direct = await getBuiltInSkillBySlug(slug);
    expect(direct).not.toBeNull();
    expect(direct!.content.length).toBeGreaterThan(20);

    const ud = await makeTempDir('andy-v152-ud-');
    const store = new AnddyStore(ud);
    const s = await store.getSettings();
    const prof: ModelProfile = {
      ...s.profiles[0],
      apiKey: 'test-key',
    };
    await store.saveSettings({ ...s, workingDirectory: ud, profiles: [prof], activeProfileId: prof.id });

    // Custom skills list is completely EMPTY!
    expect((await store.listSkills()).length).toBe(0);

    let calledRead = false;
    const engine = new AssistantEngine({
      store,
      emit: () => {},
      llmStreamFn: async () => {
        if (!calledRead) {
          calledRead = true;
          return {
            text: '',
            thinking: '',
            toolCalls: [{ id: 'tc_r1', name: 'read_skill', arguments: { slug } }],
          };
        }
        return { text: 'Applied built-in skill!', thinking: '', toolCalls: [] };
      },
    });

    const chat = await store.createChat(s.activePersonaId, prof.id);
    await engine.send({
      chatId: chat.id,
      prompt: `Use skill ${slug}`,
      personaId: s.activePersonaId,
      modelProfileId: prof.id,
      mode: 'agent',
    });

    const finalChat = await store.getChat(chat.id);
    const toolRes = finalChat?.messages
      .flatMap((m) => m.toolActivities ?? [])
      .find((t) => t.name === 'read_skill');
    expect(toolRes?.status).toBe('completed');
    expect(toolRes?.result).toContain('[Built-in');
  }, 15000);
});
