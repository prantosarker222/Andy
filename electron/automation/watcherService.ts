import fs, { type FSWatcher } from 'node:fs';
import path from 'node:path';
import type { ChatStreamEvent, EventTriggerRule, SiteMonitor } from '../../shared/types';
import type { AnddyStore } from '../storage/store';

const IGNORE_RE = /(node_modules|\.git|\.andy|dist|dist-electron|release|__pycache__|\.venv)/i;

export class EventWatcherService {
  private store: AnddyStore;
  private emit: (event: ChatStreamEvent) => void;
  private runPrompt: (rule: EventTriggerRule, context: string) => Promise<string>;
  private readClipboard?: () => string;
  private onFileChange?: (relPath: string) => void;
  private fsWatcher: FSWatcher | null = null;
  private debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private clipboardTimer: ReturnType<typeof setInterval> | null = null;
  private lastClipboard = '';
  private watchedDir = '';
  private inFlight = new Set<string>();

  constructor(params: {
    store: AnddyStore;
    emit: (event: ChatStreamEvent) => void;
    runPrompt: (rule: EventTriggerRule, context: string) => Promise<string>;
    readClipboard?: () => string;
    onFileChange?: (relPath: string) => void;
  }) {
    this.store = params.store;
    this.emit = params.emit;
    this.runPrompt = params.runPrompt;
    this.readClipboard = params.readClipboard;
    this.onFileChange = params.onFileChange;
  }

  private async fireRule(rule: EventTriggerRule, context: string) {
    if (this.inFlight.has(rule.id)) return;
    this.inFlight.add(rule.id);
    try {
      const summary = await this.runPrompt(rule, context);
      const list = await this.store.listTriggers();
      const updated = list.map((item) =>
        item.id === rule.id
          ? { ...item, lastTriggeredAt: Date.now(), lastResult: summary.slice(0, 180) }
          : item,
      );
      await this.store.saveTriggers(updated);
      this.emit({ type: 'triggers_updated', triggers: updated });
    } catch {
      // Ignore transient rule execution error
    } finally {
      this.inFlight.delete(rule.id);
    }
  }

  async onMonitorDown(monitor: SiteMonitor) {
    const triggers = await this.store.listTriggers();
    for (const rule of triggers) {
      if (!rule.enabled || rule.kind !== 'monitor_down') continue;
      if (rule.pattern && !monitor.name.toLowerCase().includes(rule.pattern.toLowerCase()) && !monitor.url.includes(rule.pattern)) {
        continue;
      }
      void this.fireRule(
        rule,
        `Monitor "${monitor.name}" (${monitor.url}) went DOWN: ${monitor.lastChangeSummary || `HTTP ${monitor.lastStatus}`}`,
      );
    }
  }

  async refreshWatchers() {
    const [settings, triggers, workflows] = await Promise.all([
      this.store.getSettings(),
      this.store.listTriggers(),
      this.store.listWorkflows().catch(() => []),
    ]);
    const hasFileTrigger =
      triggers.some((t) => t.enabled && t.kind === 'file_change') ||
      workflows.some((w) => w.enabled && w.trigger.kind === 'file_change');
    const hasClipboardTrigger = triggers.some((t) => t.enabled && t.kind === 'clipboard_error');

    const targetDir = path.resolve(settings.workingDirectory);
    if (!hasFileTrigger) {
      this.fsWatcher?.close();
      this.fsWatcher = null;
      this.watchedDir = '';
    } else if (this.watchedDir !== targetDir || !this.fsWatcher) {
      this.fsWatcher?.close();
      this.fsWatcher = null;
      this.watchedDir = targetDir;
      try {
        this.fsWatcher = fs.watch(targetDir, { recursive: true }, (_ev, filename) => {
          if (!filename || IGNORE_RE.test(filename)) return;
          const rel = String(filename).replace(/\\/g, '/');
          const key = rel;
          const prev = this.debounceTimers.get(key);
          if (prev) clearTimeout(prev);
          this.debounceTimers.set(
            key,
            setTimeout(() => {
              this.debounceTimers.delete(key);
              void this.handleFileChange(rel);
            }, 2000),
          );
        });
      } catch {
        // Recursive fs.watch may not be supported on some paths
      }
    }

    if (!hasClipboardTrigger) {
      if (this.clipboardTimer) {
        clearInterval(this.clipboardTimer);
        this.clipboardTimer = null;
      }
    } else if (!this.clipboardTimer && this.readClipboard) {
      this.clipboardTimer = setInterval(() => {
        void this.checkClipboard();
      }, 4000);
    }
  }

  private async handleFileChange(relativePath: string) {
    this.onFileChange?.(relativePath);
    const triggers = await this.store.listTriggers();
    for (const rule of triggers) {
      if (!rule.enabled || rule.kind !== 'file_change') continue;
      const pat = (rule.pattern || '').trim().toLowerCase();
      if (pat && !relativePath.toLowerCase().includes(pat)) continue;
      void this.fireRule(rule, `File changed: ${relativePath}`);
    }
  }

  private async checkClipboard() {
    if (!this.readClipboard) return;
    const text = this.readClipboard().trim();
    if (!text || text === this.lastClipboard) return;
    this.lastClipboard = text;
    if (!/(TypeError|ReferenceError|SyntaxError|Error:|Exception|Traceback|ENOENT|exit code [1-9])/i.test(text)) {
      return;
    }
    const triggers = await this.store.listTriggers();
    for (const rule of triggers) {
      if (!rule.enabled || rule.kind !== 'clipboard_error') continue;
      void this.fireRule(rule, `Error detected on clipboard:\n${text.slice(0, 1200)}`);
    }
  }

  stopAll() {
    this.fsWatcher?.close();
    this.fsWatcher = null;
    if (this.clipboardTimer) {
      clearInterval(this.clipboardTimer);
      this.clipboardTimer = null;
    }
    for (const t of this.debounceTimers.values()) clearTimeout(t);
    this.debounceTimers.clear();
  }
}
