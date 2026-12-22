import type { ApprovalDecision, ApprovalRequest, TelegramBotStatus } from '../../shared/types';
import { AnddyStore } from '../storage/store';

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat: { id: number };
    text?: string;
  };
  callback_query?: {
    id: string;
    data?: string;
    message?: {
      chat: { id: number };
      message_id: number;
    };
  };
}

export interface TelegramBotDeps {
  store: AnddyStore;
  runPrompt: (prompt: string) => Promise<string>;
  getStatusSummary: () => Promise<string>;
  captureScreenshot: () => Promise<{ mimeType: string; dataUrl: string } | null>;
  resolveApproval: (approvalId: string, decision: ApprovalDecision) => void;
}

export class TelegramBotService {
  private deps: TelegramBotDeps;
  private running = false;
  private pollAbort: AbortController | null = null;
  private token = '';
  private allowedChatId = '';
  private botUsername = '';
  private offset = 0;
  private lastUpdateAt?: number;
  private lastError?: string;

  constructor(deps: TelegramBotDeps) {
    this.deps = deps;
  }

  private apiUrl(method: string): string {
    return `https://api.telegram.org/bot${this.token}/${method}`;
  }

  getStatus(): TelegramBotStatus {
    return {
      running: this.running,
      enabled: Boolean(this.token && this.running),
      botUsername: this.botUsername || undefined,
      allowedChatId: this.allowedChatId || undefined,
      lastUpdateAt: this.lastUpdateAt,
      lastError: this.lastError,
    };
  }

  async start(explicitToken?: string, explicitChatId?: string): Promise<TelegramBotStatus> {
    const s = await this.deps.store.getSettings();
    const token = (explicitToken ?? s.telegramBotToken ?? '').trim();
    const chatId = (explicitChatId ?? s.telegramChatId ?? '').trim();
    if (!token) {
      this.lastError = 'Missing Telegram Bot Token.';
      return this.getStatus();
    }

    this.stop();
    this.token = token;
    this.allowedChatId = chatId;
    this.lastError = undefined;

    try {
      const meRes = await fetch(this.apiUrl('getMe'), { signal: AbortSignal.timeout(8000) });
      const meJson = (await meRes.json()) as { ok: boolean; result?: { username?: string }; description?: string };
      if (!meJson.ok) {
        this.lastError = meJson.description || `Telegram HTTP ${meRes.status}`;
        return this.getStatus();
      }
      this.botUsername = meJson.result?.username || 'bot';
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      return this.getStatus();
    }

    this.running = true;
    this.pollAbort = new AbortController();
    void this.pollLoop(this.pollAbort.signal);
    return this.getStatus();
  }

  stop(): void {
    this.running = false;
    if (this.pollAbort) {
      this.pollAbort.abort();
      this.pollAbort = null;
    }
  }

  async sendMessage(
    text: string,
    chatIdOverride?: string,
    replyMarkup?: Record<string, unknown>,
  ): Promise<{ ok: boolean; error?: string }> {
    const chatId = (chatIdOverride || this.allowedChatId || '').trim();
    if (!this.token || !chatId) {
      return { ok: false, error: 'Telegram token or Chat ID is not configured.' };
    }
    const safeText = text.length > 3900 ? `${text.slice(0, 3900)}\n...` : text;
    try {
      const res = await fetch(this.apiUrl('sendMessage'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: safeText,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        }),
        signal: AbortSignal.timeout(10000),
      });
      const json = (await res.json()) as { ok: boolean; description?: string };
      if (!json.ok) return { ok: false, error: json.description || `HTTP ${res.status}` };
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async sendScreenshot(chatIdOverride?: string): Promise<{ ok: boolean; error?: string }> {
    const chatId = (chatIdOverride || this.allowedChatId || '').trim();
    if (!this.token || !chatId) return { ok: false, error: 'Missing token or chat ID.' };
    const shot = await this.deps.captureScreenshot();
    if (!shot) return { ok: false, error: 'Could not capture desktop screenshot.' };
    const commaIdx = shot.dataUrl.indexOf(',');
    const buf = Buffer.from(commaIdx !== -1 ? shot.dataUrl.slice(commaIdx + 1) : shot.dataUrl, 'base64');
    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', 'Desktop screenshot');
    form.append('photo', new Blob([buf], { type: shot.mimeType || 'image/png' }), 'screen.png');
    try {
      const res = await fetch(this.apiUrl('sendPhoto'), {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(20000),
      });
      const json = (await res.json()) as { ok: boolean; description?: string };
      return json.ok ? { ok: true } : { ok: false, error: json.description || `HTTP ${res.status}` };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async notifyApproval(req: ApprovalRequest): Promise<void> {
    if (!this.running || !this.allowedChatId) return;
    await this.sendMessage(
      `Approval required:\nTool: ${req.toolName}\n${req.summary}\nFolder: ${req.cwd}`,
      this.allowedChatId,
      {
        inline_keyboard: [
          [
            { text: 'Approve', callback_data: `appr:approve:${req.approvalId}` },
            { text: 'Always', callback_data: `appr:always:${req.approvalId}` },
            { text: 'Reject', callback_data: `appr:reject:${req.approvalId}` },
          ],
        ],
      },
    );
  }

  private async answerCallback(callbackId: string, text: string): Promise<void> {
    await fetch(this.apiUrl('answerCallbackQuery'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_query_id: callbackId, text }),
      signal: AbortSignal.timeout(5000),
    }).catch(() => {});
  }

  private isAllowed(chatId: string): boolean {
    if (!this.allowedChatId) return false;
    const allowedList = this.allowedChatId
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return allowedList.includes(chatId);
  }

  private async handleUpdate(u: TelegramUpdate): Promise<void> {
    this.lastUpdateAt = Date.now();
    if (u.callback_query?.data) {
      const chatId = String(u.callback_query.message?.chat.id ?? '');
      if (!this.isAllowed(chatId)) return;
      const parts = u.callback_query.data.split(':');
      if (parts[0] === 'appr' && parts.length === 3) {
        const decision = parts[1] as ApprovalDecision;
        const approvalId = parts[2];
        if (decision === 'approve' || decision === 'always' || decision === 'reject') {
          this.deps.resolveApproval(approvalId, decision);
          await this.answerCallback(u.callback_query.id, `Action ${decision}d.`);
          await this.sendMessage(`Approval decision applied: ${decision}`, chatId);
        }
      }
      return;
    }

    const msg = u.message;
    if (!msg?.text) return;
    const chatId = String(msg.chat.id);
    const text = msg.text.trim();

    if (text === '/myid') {
      await this.sendMessage(`Your Telegram Chat ID: ${chatId}`, chatId);
      return;
    }

    if (!this.isAllowed(chatId)) {
      const s = await this.deps.store.getSettings().catch(() => null);
      const label = s?.assistantName?.trim() || 'Andy';
      await this.sendMessage(`Unauthorized chat (${chatId}). Add this Chat ID in ${label} Settings -> Voice & Remote.`, chatId);
      return;
    }

    if (text === '/start' || text === '/help') {
      await this.sendMessage(
        'Commands:\n/status — App & task status\n/screen — Send desktop screenshot\n/myid — Show your Chat ID\nOr send any message as a prompt.',
        chatId,
      );
      return;
    }
    if (text === '/status') {
      const summary = await this.deps.getStatusSummary();
      await this.sendMessage(summary, chatId);
      return;
    }
    if (text === '/screen') {
      const res = await this.sendScreenshot(chatId);
      if (!res.ok) await this.sendMessage(`Screenshot failed: ${res.error}`, chatId);
      return;
    }

    await this.sendMessage('Working on it...', chatId);
    try {
      const reply = await this.deps.runPrompt(text);
      await this.sendMessage(reply || '(No text output)', chatId);
    } catch (err) {
      await this.sendMessage(`Error: ${err instanceof Error ? err.message : String(err)}`, chatId);
    }
  }

  private async pollLoop(signal: AbortSignal): Promise<void> {
    while (this.running && !signal.aborted) {
      try {
        const url = `${this.apiUrl('getUpdates')}?timeout=20&offset=${this.offset}`;
        const res = await fetch(url, { signal });
        if (!res.ok) {
          this.lastError = `Polling HTTP ${res.status}`;
          await new Promise((r) => setTimeout(r, 4000));
          continue;
        }
        const json = (await res.json()) as { ok: boolean; result?: TelegramUpdate[]; description?: string };
        if (!json.ok) {
          this.lastError = json.description || 'Polling error';
          await new Promise((r) => setTimeout(r, 4000));
          continue;
        }
        this.lastError = undefined;
        for (const u of json.result ?? []) {
          this.offset = Math.max(this.offset, u.update_id + 1);
          void this.handleUpdate(u);
        }
      } catch (err) {
        if (signal.aborted) break;
        this.lastError = err instanceof Error ? err.message : String(err);
        await new Promise((r) => setTimeout(r, 3500));
      }
    }
  }
}
