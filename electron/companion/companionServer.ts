import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import type { ApprovalDecision, ChatStreamEvent } from '../../shared/types';
import type { AssistantEngine } from '../assistant/assistantEngine';
import type { AnddyStore } from '../storage/store';

export interface CompanionBridgeInfo {
  running: boolean;
  port: number;
  urls: string[];
  token: string;
  pairingPayload: string;
}

function getLanIpv4Addresses(): string[] {
  const ifaces = os.networkInterfaces();
  const out: string[] = [];
  for (const entries of Object.values(ifaces)) {
    for (const info of entries ?? []) {
      if (info.family === 'IPv4' && !info.internal) {
        out.push(info.address);
      }
    }
  }
  return out;
}

export class CompanionBridgeServer {
  private server: http.Server | null = null;
  private token: string;
  private port = 47910;
  private sseClients = new Set<http.ServerResponse>();
  private store: AnddyStore;
  private engine: AssistantEngine;
  private onRunCommand?: (cmd: string) => Promise<{ exitCode: number; output: string; cwd: string }>;

  constructor(params: {
    store: AnddyStore;
    engine: AssistantEngine;
    token?: string;
    onRunCommand?: (cmd: string) => Promise<{ exitCode: number; output: string; cwd: string }>;
  }) {
    this.store = params.store;
    this.engine = params.engine;
    this.token = params.token || crypto.randomBytes(12).toString('hex');
    this.onRunCommand = params.onRunCommand;
  }

  private isAuthorized(req: http.IncomingMessage, url: URL, allowQueryToken = false): boolean {
    const headerToken = typeof req.headers['x-andy-token'] === 'string' ? req.headers['x-andy-token'] : '';
    const provided = headerToken || (allowQueryToken ? url.searchParams.get('token') || '' : '');
    if (!provided || provided.length !== this.token.length) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(this.token));
    } catch {
      return false;
    }
  }

  private async readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 1024 * 1024) {
          reject(new Error('Body too large'));
          req.destroy();
        }
      });
      req.on('end', () => {
        try {
          resolve(body ? (JSON.parse(body) as Record<string, unknown>) : {});
        } catch (err) {
          reject(err);
        }
      });
      req.on('error', reject);
    });
  }

  private sendJson(res: http.ServerResponse, status: number, payload: unknown) {
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, x-andy-token',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    });
    res.end(JSON.stringify(payload));
  }

  broadcastEvent(event: ChatStreamEvent) {
    if (this.sseClients.size === 0) return;
    const frame = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(frame);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  async start(preferredPort = 47910): Promise<CompanionBridgeInfo> {
    if (this.server) return this.getInfo();
    this.port = preferredPort;

    this.server = http.createServer(async (req, res) => {
      if (req.method === 'OPTIONS') {
        this.sendJson(res, 200, { ok: true });
        return;
      }

      const url = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
      if (url.pathname === '/health') {
        const s = await this.store.getSettings().catch(() => null);
        const name = s?.assistantName?.trim() || 'Andy';
        this.sendJson(res, 200, { ok: true, name: `${name} Companion`, version: '1.6.10' });
        return;
      }

      const isSseEvents = req.method === 'GET' && url.pathname === '/api/events';
      if (!this.isAuthorized(req, url, isSseEvents)) {
        this.sendJson(res, 401, { ok: false, error: 'Invalid companion token' });
        return;
      }

      try {
        if (req.method === 'GET' && url.pathname === '/api/events') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            'Access-Control-Allow-Origin': '*',
          });
          res.write('event: connected\ndata: {"ok":true}\n\n');
          this.sseClients.add(res);
          req.on('close', () => {
            this.sseClients.delete(res);
          });
          return;
        }

        if (req.method === 'GET' && url.pathname === '/api/state') {
          const [settings, chats, tasks] = await Promise.all([
            this.store.getSettings(),
            this.store.listChats(),
            this.store.listTasks(),
          ]);
          this.sendJson(res, 200, {
            ok: true,
            workingDirectory: settings.workingDirectory,
            activeProfileId: settings.activeProfileId,
            activePersonaId: settings.activePersonaId,
            pendingApprovals: this.engine.listPendingApprovals(),
            chats,
            tasks,
          });
          return;
        }

        if (req.method === 'GET' && url.pathname.startsWith('/api/chats/')) {
          const id = decodeURIComponent(url.pathname.slice('/api/chats/'.length));
          const chat = await this.store.getChat(id);
          this.sendJson(res, chat ? 200 : 404, { ok: Boolean(chat), chat });
          return;
        }

        if (req.method === 'POST' && url.pathname === '/api/send') {
          const body = await this.readJsonBody(req);
          const settings = await this.store.getSettings();
          let chatId = typeof body.chatId === 'string' && body.chatId ? body.chatId : '';
          if (!chatId) {
            const existing = await this.store.listChats();
            chatId = existing[0]?.id || (await this.store.createChat()).id;
          }
          const prompt = String(body.prompt || '').trim();
          if (!prompt) {
            this.sendJson(res, 400, { ok: false, error: 'Prompt is required.' });
            return;
          }
          void this.engine.send({
            chatId,
            prompt,
            personaId: settings.activePersonaId,
            modelProfileId: settings.activeProfileId,
            mode: settings.agentMode,
          });
          this.sendJson(res, 200, { ok: true, chatId });
          return;
        }

        if (req.method === 'POST' && url.pathname === '/api/approve') {
          const body = await this.readJsonBody(req);
          this.engine.resolveApproval(
            String(body.approvalId || ''),
            (body.decision as ApprovalDecision) || 'approve',
          );
          this.sendJson(res, 200, { ok: true });
          return;
        }

        if (req.method === 'POST' && url.pathname === '/api/terminal' && this.onRunCommand) {
          const body = await this.readJsonBody(req);
          const result = await this.onRunCommand(String(body.command || ''));
          this.sendJson(res, 200, { ok: true, ...result });
          return;
        }

        this.sendJson(res, 404, { ok: false, error: 'Not found' });
      } catch (err) {
        this.sendJson(res, 500, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', (err) => {
        if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE' && preferredPort !== 0) {
          this.server!.listen(0, '0.0.0.0', () => resolve());
        } else {
          reject(err);
        }
      });
      this.server!.listen(preferredPort, '0.0.0.0', () => resolve());
    });

    const addr = this.server.address() as AddressInfo | null;
    if (addr?.port) this.port = addr.port;
    return this.getInfo();
  }

  stop() {
    for (const c of this.sseClients) {
      try {
        c.end();
      } catch {
        // Ignore close errors
      }
    }
    this.sseClients.clear();
    this.server?.close();
    this.server = null;
  }

  getInfo(): CompanionBridgeInfo {
    const ips = getLanIpv4Addresses();
    const urls = ips.map((ip) => `http://${ip}:${this.port}`);
    if (urls.length === 0) urls.push(`http://127.0.0.1:${this.port}`);
    const payload = JSON.stringify({ url: urls[0], urls, token: this.token });
    return {
      running: Boolean(this.server),
      port: this.port,
      urls,
      token: this.token,
      pairingPayload: payload,
    };
  }
}
