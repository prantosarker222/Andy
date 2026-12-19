import crypto from 'node:crypto';
import type { ChatStreamEvent, SiteMonitor } from '../../shared/types';
import { AnddyStore } from '../storage/store';

function stripHtmlToText(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export class SiteMonitorService {
  private store: AnddyStore;
  private emit: (event: ChatStreamEvent) => void;
  private notifyFn?: (title: string, body: string) => void;
  private onDownFn?: (monitor: SiteMonitor) => void;
  private timers = new Map<string, ReturnType<typeof setInterval>>();

  constructor(
    store: AnddyStore,
    emit: (event: ChatStreamEvent) => void,
    notifyFn?: (title: string, body: string) => void,
    onDownFn?: (monitor: SiteMonitor) => void,
  ) {
    this.store = store;
    this.emit = emit;
    this.notifyFn = notifyFn;
    this.onDownFn = onDownFn;
  }

  async startAll(): Promise<void> {
    await this.refreshTimers();
  }

  async refreshTimers(): Promise<void> {
    this.stopAll();
    const monitors = await this.store.listMonitors();
    for (const m of monitors) {
      if (!m.enabled) continue;
      const ms = Math.max(1, m.intervalMinutes) * 60 * 1000;
      const handle = setInterval(() => {
        void this.checkNow(m.id);
      }, ms);
      this.timers.set(m.id, handle);
    }
  }

  stopAll(): void {
    for (const handle of this.timers.values()) {
      clearInterval(handle);
    }
    this.timers.clear();
  }

  async addMonitor(input: {
    name: string;
    url: string;
    intervalMinutes: number;
    keyword?: string;
  }): Promise<SiteMonitor[]> {
    const monitors = await this.store.addMonitor(input);
    const created = monitors[0];
    await this.refreshTimers();
    if (created) {
      return this.checkNow(created.id);
    }
    this.emit({ type: 'monitors_updated', monitors });
    return monitors;
  }

  async toggleMonitor(id: string): Promise<SiteMonitor[]> {
    const monitors = await this.store.toggleMonitor(id);
    await this.refreshTimers();
    this.emit({ type: 'monitors_updated', monitors });
    return monitors;
  }

  async deleteMonitor(id: string): Promise<SiteMonitor[]> {
    const monitors = await this.store.deleteMonitor(id);
    await this.refreshTimers();
    this.emit({ type: 'monitors_updated', monitors });
    return monitors;
  }

  async checkNow(id: string): Promise<SiteMonitor[]> {
    const monitors = await this.store.listMonitors();
    const idx = monitors.findIndex((m) => m.id === id);
    if (idx === -1) return monitors;

    const mon = monitors[idx];
    const started = Date.now();
    let status = 0;
    let state: SiteMonitor['state'] = 'ok';
    let changed = false;
    let note = 'OK';
    let nextHash = mon.lastHash;

    try {
      const targetUrl = /^https?:\/\//i.test(mon.url) ? mon.url : `https://${mon.url}`;
      const res = await fetch(targetUrl, {
        headers: { 'User-Agent': 'Andy-SiteMonitor/0.5' },
        signal: AbortSignal.timeout(15000),
      });
      status = res.status;
      const body = await res.text();
      const normalized = stripHtmlToText(body);
      nextHash = crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 16);

      if (!res.ok) {
        state = 'down';
        note = `HTTP ${res.status} ${res.statusText}`;
      } else if (mon.keyword && !normalized.toLowerCase().includes(mon.keyword.toLowerCase())) {
        state = 'changed';
        changed = true;
        note = `Keyword "${mon.keyword}" missing`;
      } else if (mon.lastHash && mon.lastHash !== nextHash) {
        state = 'changed';
        changed = true;
        note = 'Page content changed';
      } else {
        state = 'ok';
        note = mon.lastHash ? 'Unchanged' : 'Baseline captured';
      }
    } catch (err) {
      state = 'down';
      note = err instanceof Error ? err.message : String(err);
    }

    const latencyMs = Date.now() - started;
    const updated: SiteMonitor = {
      ...mon,
      state,
      lastCheckedAt: Date.now(),
      lastStatus: status,
      lastLatencyMs: latencyMs,
      lastHash: nextHash,
      lastChangeSummary: note,
      history: [{ timestamp: Date.now(), status, latencyMs, changed, note }, ...mon.history].slice(0, 20),
    };

    const nextList = [...monitors];
    nextList[idx] = updated;
    await this.store.saveMonitors(nextList);
    this.emit({ type: 'monitors_updated', monitors: nextList });

    if (state === 'changed' || state === 'down') {
      this.notifyFn?.(`Andy Monitor: ${updated.name}`, `${note} (${updated.url})`);
    }
    if (state === 'down') {
      this.onDownFn?.(updated);
    }

    return nextList;
  }
}
