import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildPostEditHookCommand, checkCommandGuardrail } from '../electron/assistant/guardrails';
import { AnddyStore } from '../electron/storage/store';

describe('Safety Guardrails & Post-Edit Tool Hooks', () => {
  it('blocks destructive built-in commands while allowing safe commands', () => {
    expect(checkCommandGuardrail('rm -rf /').blocked).toBe(true);
    expect(checkCommandGuardrail('rm -rf ~').blocked).toBe(true);
    expect(checkCommandGuardrail('Format-Volume -DriveLetter C').blocked).toBe(true);
    expect(checkCommandGuardrail('rd /s /q C:\\').blocked).toBe(true);
    expect(checkCommandGuardrail('Remove-Item C:\\ -Recurse -Force').blocked).toBe(true);
    expect(checkCommandGuardrail('diskpart').blocked).toBe(true);
    expect(checkCommandGuardrail('shutdown /s /t 0').blocked).toBe(true);

    expect(checkCommandGuardrail('npm test').blocked).toBe(false);
    expect(checkCommandGuardrail('git status').blocked).toBe(false);
    expect(checkCommandGuardrail('Remove-Item ./dist -Recurse -Force').blocked).toBe(false);
    expect(checkCommandGuardrail('Write-Output "hello"').blocked).toBe(false);
  });

  it('supports custom regex rules, invalid regex tolerance, and disabling built-in checks', () => {
    const custom = { guardrailsEnabled: true, blockedCommandPatterns: ['npm\\s+publish', '[invalid-regex'] };
    expect(checkCommandGuardrail('npm publish --access public', custom).blocked).toBe(true);
    expect(checkCommandGuardrail('npm run build', custom).blocked).toBe(false);

    const disabled = { guardrailsEnabled: false, blockedCommandPatterns: [] };
    expect(checkCommandGuardrail('shutdown /r /t 0', disabled).blocked).toBe(false);
  });

  it('substitutes {{file}} cleanly in post-edit hook commands', () => {
    expect(buildPostEditHookCommand('npx eslint {{file}}', 'src/App.tsx')).toBe('npx eslint src/App.tsx');
    expect(buildPostEditHookCommand('npx eslint {{file}}', 'g:/My Drive/src/App.tsx')).toBe(
      'npx eslint "g:/My Drive/src/App.tsx"',
    );
    expect(buildPostEditHookCommand('', 'src/App.tsx')).toBe('');
  });

  it('persists guardrail and hook settings via AnddyStore', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'andy-guard-'));
    try {
      const store = new AnddyStore(tmpDir);
      const initial = await store.getSettings();
      await store.saveSettings({
        ...initial,
        guardrailsEnabled: false,
        blockedCommandPatterns: ['drop\\s+table', 'npm\\s+publish'],
        postEditHookCommand: 'npx tsc --noEmit',
      });
      const reloaded = await store.getSettings();
      expect(reloaded.guardrailsEnabled).toBe(false);
      expect(reloaded.blockedCommandPatterns).toEqual(['drop\\s+table', 'npm\\s+publish']);
      expect(reloaded.postEditHookCommand).toBe('npx tsc --noEmit');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
