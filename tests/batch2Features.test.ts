import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { matchesCronAt, validateCronExpression } from '../electron/automation/cronMatcher';
import { AutomationSchedulerService } from '../electron/automation/schedulerService';
import { AnddyStore } from '../electron/storage/store';

describe('Cron Matcher & Scheduler One-Shot Timers', () => {
  it('validates and matches 5-field cron expressions accurately', () => {
    expect(validateCronExpression('0 9 * * *').ok).toBe(true);
    expect(validateCronExpression('*/15 9-17 * * 1-5').ok).toBe(true);
    expect(validateCronExpression('30 8,20 1 * 7').ok).toBe(true);
    expect(validateCronExpression('0 9 * *').ok).toBe(false);
    expect(validateCronExpression('65 9 * * *').ok).toBe(false);
    expect(validateCronExpression('0 25 * * *').ok).toBe(false);

    // 2026-12-28 is a Monday (day=1)
    const mon9 = new Date(2026, 11, 28, 9, 0, 0);
    const mon915 = new Date(2026, 11, 28, 9, 15, 0);
    const sun830 = new Date(2026, 11, 27, 8, 30, 0);

    expect(matchesCronAt('0 9 * * 1-5', mon9)).toBe(true);
    expect(matchesCronAt('*/15 9-17 * * 1-5', mon915)).toBe(true);
    expect(matchesCronAt('0 9 * * 1-5', mon915)).toBe(false);
    expect(matchesCronAt('30 8 * * 7', sun830)).toBe(true);
  });

  it('runs due one-shot timers once and auto-disables them', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-cron-'));
    try {
      const store = new AnddyStore(tmpDir);
      const ran: string[] = [];
      const svc = new AutomationSchedulerService(
        store,
        async (job) => {
          ran.push(job.name);
          return 'ok';
        },
        () => {},
      );
      await svc.addAutomation({
        name: 'Reminder',
        prompt: 'Check build',
        intervalMinutes: 1,
        scheduleKind: 'once',
        runAt: Date.now() - 1000,
      });
      await svc.checkDueJobs(new Date());
      await svc.checkDueJobs(new Date());
      svc.stopAll();

      expect(ran).toEqual(['Reminder']);
      const jobs = await store.listAutomations();
      expect(jobs[0].enabled).toBe(false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('prevents overlapping double-runs of slow due jobs via runningJobIds guard', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-cron-race-'));
    try {
      const store = new AnddyStore(tmpDir);
      let calls = 0;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const svc = new AutomationSchedulerService(
        store,
        async () => {
          calls += 1;
          await gate;
          return 'done';
        },
        () => {},
      );
      await svc.addAutomation({
        name: 'Slow Once',
        prompt: 'Long job',
        intervalMinutes: 1,
        scheduleKind: 'once',
        runAt: Date.now() - 1000,
      });

      const first = svc.checkDueJobs(new Date());
      await new Promise((r) => setTimeout(r, 30));
      const second = svc.checkDueJobs(new Date());
      release();
      await Promise.all([first, second]);
      svc.stopAll();

      expect(calls).toBe(1);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('Chat Forking & Full-Text Search Across Chats', () => {
  it('forks a chat up to the chosen message without mutating original', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-fork-'));
    try {
      const store = new AnddyStore(tmpDir);
      const chat = await store.createChat();
      chat.title = 'Architecture Plan';
      chat.messages = [
        { id: 'm1', role: 'user', content: 'Hello alpha keyword', timestamp: 1 },
        { id: 'm2', role: 'assistant', content: 'Reply one', timestamp: 2 },
        { id: 'm3', role: 'user', content: 'Follow up beta', timestamp: 3 },
      ];
      await store.saveChat(chat);

      const forked = await store.forkChat(chat.id, 'm2');
      expect(forked).not.toBeNull();
      expect(forked!.id).not.toBe(chat.id);
      expect(forked!.title).toBe('Architecture Plan (Branch)');
      expect(forked!.messages.map((m) => m.id)).toEqual(['m1', 'm2']);

      const originalReloaded = await store.getChat(chat.id);
      expect(originalReloaded!.messages.length).toBe(3);

      const hits = await store.searchPastChats('alpha keyword');
      expect(hits.length).toBeGreaterThanOrEqual(2);
      expect(hits.some((h) => h.chatId === chat.id)).toBe(true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
