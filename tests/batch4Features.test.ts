import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { estimateCallCostUsd } from '../electron/llm/costEstimator';
import { AnddyStore } from '../electron/storage/store';

describe('Token Cost Estimator & Daily Budget Telemetry', () => {
  it('estimates USD cost accurately for major model tiers and $0 for local models', () => {
    expect(estimateCallCostUsd('ollama/llama3.2', 100_000, 50_000)).toBe(0);
    expect(estimateCallCostUsd('local-model', 100_000, 50_000)).toBe(0);
    expect(estimateCallCostUsd('gemini-2.5-flash', 1_000_000, 1_000_000)).toBeCloseTo(0.75, 5);
    expect(estimateCallCostUsd('claude-sonnet-4-20250514', 1_000_000, 0)).toBeCloseTo(3.0, 5);
    expect(estimateCallCostUsd('gpt-4.1', 0, 1_000_000)).toBeCloseTo(8.0, 5);
    expect(estimateCallCostUsd('deepseek-ai/deepseek-r1', 1_000_000, 1_000_000)).toBeCloseTo(2.74, 5);
  });

  it('persists theme/wallpaper/budget settings and aggregates estimated telemetry cost', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-b4-'));
    try {
      const store = new AnddyStore(tmpDir);
      const initial = await store.getSettings();
      await store.saveSettings({
        ...initial,
        accentColor: '#a855f7',
        fontSizePx: 15,
        chatWallpaper: 'aurora',
        dailyBudgetUsd: 2.5,
      });
      const reloaded = await store.getSettings();
      expect(reloaded.accentColor).toBe('#a855f7');
      expect(reloaded.fontSizePx).toBe(15);
      expect(reloaded.chatWallpaper).toBe('aurora');
      expect(reloaded.dailyBudgetUsd).toBe(2.5);

      await store.recordTelemetry({
        profileId: 'p-claude',
        profileName: 'Claude Sonnet',
        model: 'claude-sonnet-4',
        promptTokens: 500_000,
        completionTokens: 100_000,
        latencyMs: 900,
        success: true,
      });
      const summary = await store.getTelemetrySummary();
      expect(summary.length).toBe(1);
      expect(summary[0].estimatedCostUsd).toBeCloseTo(3.0, 4);
      expect(summary[0].todayCostUsd).toBeCloseTo(3.0, 4);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
