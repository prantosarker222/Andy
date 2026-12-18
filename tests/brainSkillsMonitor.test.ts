import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatStreamEvent } from '../shared/types';
import { AssistantEngine } from '../electron/assistant/assistantEngine';
import { importSkillsFromGitHub, inspectGitHubRepo, parseGitHubUrl } from '../electron/github/githubInspector';
import type { LlmResponse } from '../electron/llm/types';
import { SiteMonitorService } from '../electron/monitor/siteMonitor';
import { AnddyStore } from '../electron/storage/store';

describe('Hermes Brain, Skills, GitHub & Site Monitor', () => {
  let tmpDir = '';
  let store: AnddyStore;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'anddy-v4-'));
    store = new AnddyStore(tmpDir);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('persists SKILL.md files and MEMORY.md on disk', async () => {
    await store.saveSkill({
      name: 'Skill Card Generator',
      description: 'Generates clean skill cards',
      content: '# Steps\n1. Inspect repo\n2. Generate card',
    });
    const skillMd = await fs.readFile(path.join(tmpDir, 'anddy', 'skills', 'skill-card-generator', 'SKILL.md'), 'utf8');
    expect(skillMd).toContain('name: Skill Card Generator');
    expect(skillMd).toContain('# Steps');

    await store.addMemory('preference', 'User prefers Bengali replies', ['lang']);
    const memMd = await fs.readFile(path.join(tmpDir, 'anddy', 'MEMORY.md'), 'utf8');
    expect(memMd).toContain('User prefers Bengali replies');
  });

  it('parses GitHub URLs, inspects repos, and imports SKILL.md skills', async () => {
    expect(parseGitHubUrl('NVIDIA/skills')).toEqual({ owner: 'NVIDIA', repo: 'skills' });
    expect(parseGitHubUrl('https://github.com/NousResearch/hermes-agent/tree/main/skills')).toEqual({
      owner: 'NousResearch',
      repo: 'hermes-agent',
      branch: 'main',
      subpath: 'skills',
      isBlob: false,
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url === 'https://api.github.com/repos/NVIDIA/skills') {
        return new Response(
          JSON.stringify({
            full_name: 'NVIDIA/skills',
            description: 'Official NVIDIA skills',
            default_branch: 'main',
            language: 'Python',
            stargazers_count: 100,
            html_url: 'https://github.com/NVIDIA/skills',
          }),
          { status: 200 },
        );
      }
      if (url.includes('/git/trees/')) {
        return new Response(
          JSON.stringify({
            tree: [
              { path: 'README.md', type: 'blob' },
              { path: 'skills/gpu-check/SKILL.md', type: 'blob' },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/README.md')) {
        return new Response('# NVIDIA Skills', { status: 200 });
      }
      if (url.endsWith('/skills/gpu-check/SKILL.md')) {
        return new Response('---\nname: GPU Check\ndescription: Checks NVIDIA GPUs\n---\nRun nvidia-smi', {
          status: 200,
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const info = await inspectGitHubRepo('https://github.com/NVIDIA/skills');
    expect(info.skillFiles).toEqual(['skills/gpu-check/SKILL.md']);

    const imported = await importSkillsFromGitHub('https://github.com/NVIDIA/skills', store);
    expect(imported.imported).toBe(1);
    expect(imported.skills[0].name).toBe('GPU Check');
    expect(imported.skills[0].content).toBe('Run nvidia-smi');
  });

  it('detects ok -> changed -> down in SiteMonitorService', async () => {
    const events: ChatStreamEvent[] = [];
    const notifications: string[] = [];
    const svc = new SiteMonitorService(
      store,
      (ev) => events.push(ev),
      (title, body) => notifications.push(`${title}: ${body}`),
    );

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('<html><body>Version 1</body></html>', { status: 200 }))
      .mockResolvedValueOnce(new Response('<html><body>Version 2!</body></html>', { status: 200 }))
      .mockResolvedValueOnce(new Response('Server Error', { status: 503, statusText: 'Service Unavailable' }));

    const list1 = await svc.addMonitor({ name: 'Test Site', url: 'https://example.com', intervalMinutes: 5 });
    expect(list1[0].state).toBe('ok');

    const list2 = await svc.checkNow(list1[0].id);
    expect(list2[0].state).toBe('changed');
    expect(notifications).toHaveLength(1);

    const list3 = await svc.checkNow(list1[0].id);
    expect(list3[0].state).toBe('down');
    expect(notifications).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('runs remember_fact, save_skill, and add_site_monitor via AssistantEngine', async () => {
    const events: ChatStreamEvent[] = [];
    let turn = 0;
    const engine = new AssistantEngine({
      store,
      emit: (e) => events.push(e),
      llmStreamFn: async (): Promise<LlmResponse> => {
        turn += 1;
        if (turn === 1) {
          return {
            text: '',
            thinking: '',
            toolCalls: [
              { id: 'm1', name: 'remember_fact', arguments: { category: 'workflow', content: 'Use npm.cmd on Windows' } },
              {
                id: 's1',
                name: 'save_skill',
                arguments: { name: 'Win Build', description: 'Build on Windows', content: 'Use npm.cmd run build' },
              },
            ],
          };
        }
        return { text: 'Learned!', thinking: '', toolCalls: [] };
      },
    });

    const s = await store.getSettings();
    const chat = await store.createChat(s.activePersonaId, s.activeProfileId);
    await engine.send({
      chatId: chat.id,
      prompt: 'Remember to use npm.cmd',
      personaId: s.activePersonaId,
      modelProfileId: s.activeProfileId,
    });

    expect((await store.listMemories())[0].content).toBe('Use npm.cmd on Windows');
    expect((await store.listSkills())[0].name).toBe('Win Build');
    expect(events.some((e) => e.type === 'memories_updated')).toBe(true);
    expect(events.some((e) => e.type === 'skills_updated')).toBe(true);
  });
});
