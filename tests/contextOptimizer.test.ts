import { describe, expect, it } from 'vitest';
import {
  compressToolOutputForLlm,
  getAutoCompactCharLimit,
  pruneOldToolOutput,
  stripCommandHeartbeats,
} from '../electron/assistant/contextOptimizer';

describe('contextOptimizer', () => {
  it('strips 10s check heartbeat lines from command output', () => {
    const raw = 'Starting build...\n[10s check @ 10s: running...]\n[10s check @ 20s: running...]\nDone!';
    expect(stripCommandHeartbeats(raw)).toBe('Starting build...\nDone!');
  });

  it('compresses huge command output while preserving head, errors, and tail', () => {
    const middleLines = Array.from({ length: 180 }, (_, i) =>
      i === 90 ? 'ERROR: missing module foo-bar' : `progress line ${i} xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`,
    );
    const raw = ['HEADER START', ...middleLines, 'FINAL EXIT SUMMARY'].join('\n');
    const compressed = compressToolOutputForLlm('run_command', raw, 'completed');
    expect(compressed.length).toBeLessThan(raw.length);
    expect(compressed).toContain('HEADER START');
    expect(compressed).toContain('ERROR: missing module foo-bar');
    expect(compressed).toContain('FINAL EXIT SUMMARY');
    expect(compressed).toContain('omitted to save context');
  });

  it('prunes old tool outputs concisely while retaining error tail', () => {
    const bigOk = 'OK line\n' + 'x'.repeat(5000);
    const prunedOk = pruneOldToolOutput('run_command', bigOk, 'completed');
    expect(prunedOk.length).toBeLessThan(250);
    expect(prunedOk).toContain('pruned');

    const bigErr = 'noise\n'.repeat(200) + 'TypeError: cannot read property id of undefined';
    const prunedErr = pruneOldToolOutput('run_command', bigErr, 'error');
    expect(prunedErr).toContain('TypeError: cannot read property id of undefined');
  });

  it('scales auto-compact threshold dynamically with model context window', () => {
    expect(getAutoCompactCharLimit(128_000)).toBeGreaterThan(320_000);
    expect(getAutoCompactCharLimit(1_000_000)).toBeGreaterThan(getAutoCompactCharLimit(200_000));
    expect(getAutoCompactCharLimit(16_000)).toBe(240_000);
  });
});
