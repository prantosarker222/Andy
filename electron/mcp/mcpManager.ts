import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { LlmToolDefinition } from '../llm/types';

import type { McpServerConfig } from '../../shared/types';
export type { McpServerConfig };

export interface DiscoveredMcpTool {
  serverId: string;
  serverName: string;
  originalName: string;
  qualifiedName: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

class StdioMcpSession {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private buffer = '';
  private nextId = 1;
  private pending = new Map<number, PendingRpc>();
  private initialized = false;
  readonly config: McpServerConfig;

  constructor(config: McpServerConfig) {
    this.config = config;
  }

  private ensureStarted() {
    if (this.proc && !this.proc.killed) return;
    if (!this.config.command?.trim()) {
      throw new Error(`MCP server "${this.config.name}" is missing a command.`);
    }
    const safeArgs =
      process.platform === 'win32'
        ? (this.config.args ?? []).map((a) => (/\s/.test(a) && !a.startsWith('"') ? `"${a}"` : a))
        : (this.config.args ?? []);
    const envEntries = Object.entries(this.config.env ?? {}).filter(([k]) => k.trim().length > 0);
    const mergedEnv: NodeJS.ProcessEnv = { ...process.env };
    for (const [k, v] of envEntries) {
      mergedEnv[k.trim()] = String(v ?? '');
    }
    this.proc = spawn(this.config.command.trim(), safeArgs, {
      windowsHide: true,
      shell: process.platform === 'win32',
      env: mergedEnv,
    });

    this.proc.stderr.on('data', () => {
      // Drain stderr so verbose MCP servers never deadlock on a full pipe buffer
    });

    this.proc.stdout.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      let nlIdx = this.buffer.indexOf('\n');
      while (nlIdx !== -1) {
        const line = this.buffer.slice(0, nlIdx).trim();
        this.buffer = this.buffer.slice(nlIdx + 1);
        if (line) this.handleLine(line);
        nlIdx = this.buffer.indexOf('\n');
      }
    });

    this.proc.on('exit', () => {
      this.initialized = false;
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error(`MCP server "${this.config.name}" exited.`));
      }
      this.pending.clear();
      this.proc = null;
    });
  }

  private handleLine(line: string) {
    try {
      const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: { message?: string } };
      if (typeof msg.id !== 'number') return;
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message || 'MCP error'));
      else p.resolve(msg.result);
    } catch {
      // Ignore non-JSON stdout noise
    }
  }

  async request(method: string, params: Record<string, unknown> = {}, timeoutMs = 20000): Promise<unknown> {
    this.ensureStarted();
    const proc = this.proc!;
    if (!this.initialized && method !== 'initialize') {
      await this.request('initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'Andy', version: '1.6.10' },
      });
      this.initialized = true;
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n');
    }

    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request "${method}" timed out.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      proc.stdin.write(payload);
    });
  }

  dispose() {
    const proc = this.proc;
    this.proc = null;
    this.initialized = false;
    if (proc && !proc.killed) {
      if (process.platform === 'win32' && proc.pid) {
        spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true });
      } else {
        proc.kill();
      }
    }
  }
}

async function httpMcpRequest(
  url: string,
  method: string,
  params: Record<string, unknown> = {},
  customHeaders?: Record<string, string>,
): Promise<unknown> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  for (const [k, v] of Object.entries(customHeaders ?? {})) {
    const key = k.trim();
    const val = String(v ?? '').trim();
    if (key && val) headers[key] = val;
  }
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: Date.now(), method, params }),
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`MCP HTTP ${res.status}: ${await res.text().catch(() => res.statusText)}`);
  const json = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (json.error) throw new Error(json.error.message || 'MCP HTTP error');
  return json.result;
}

export class McpManager {
  private sessions = new Map<string, StdioMcpSession>();
  private discoveredTools = new Map<string, DiscoveredMcpTool>();

  private getSession(cfg: McpServerConfig): StdioMcpSession {
    const existing = this.sessions.get(cfg.id);
    if (
      existing &&
      existing.config.command === cfg.command &&
      JSON.stringify(existing.config.args ?? []) === JSON.stringify(cfg.args ?? []) &&
      JSON.stringify(existing.config.env ?? {}) === JSON.stringify(cfg.env ?? {})
    ) {
      return existing;
    }
    existing?.dispose();
    const created = new StdioMcpSession(cfg);
    this.sessions.set(cfg.id, created);
    return created;
  }

  async listServerTools(cfg: McpServerConfig): Promise<DiscoveredMcpTool[]> {
    const result = (
      cfg.transport === 'http'
        ? await httpMcpRequest(cfg.url || '', 'tools/list', {}, cfg.env)
        : await this.getSession(cfg).request('tools/list', {})
    ) as {
      tools?: Array<{ name?: string; description?: string; inputSchema?: Record<string, unknown> }>;
    };

    const safePrefix = cfg.id.replace(/[^a-zA-Z0-9_]/g, '_');
    const tools: DiscoveredMcpTool[] = [];
    for (const t of result?.tools ?? []) {
      if (!t.name) continue;
      const qualifiedName = `mcp_${safePrefix}__${t.name}`;
      const item: DiscoveredMcpTool = {
        serverId: cfg.id,
        serverName: cfg.name,
        originalName: t.name,
        qualifiedName,
        description: `[MCP:${cfg.name}] ${t.description || t.name}`,
        inputSchema: t.inputSchema && typeof t.inputSchema === 'object' ? t.inputSchema : { type: 'object', properties: {} },
      };
      tools.push(item);
      this.discoveredTools.set(qualifiedName, item);
    }
    return tools;
  }

  async collectEnabledTools(servers: McpServerConfig[]): Promise<LlmToolDefinition[]> {
    const defs: LlmToolDefinition[] = [];
    for (const srv of servers) {
      if (!srv.enabled) continue;
      try {
        const list = await this.listServerTools(srv);
        for (const t of list) {
          defs.push({
            name: t.qualifiedName,
            description: t.description,
            parameters: {
              type: 'object',
              properties: ((t.inputSchema as { properties?: Record<string, unknown> }).properties ?? {}) as Record<
                string,
                unknown
              >,
              required: (t.inputSchema as { required?: string[] }).required,
            },
          });
        }
      } catch {
        // Ignore temporarily unreachable MCP server so main agent still runs
      }
    }
    return defs;
  }

  hasTool(qualifiedName: string): boolean {
    return this.discoveredTools.has(qualifiedName);
  }

  async callTool(qualifiedName: string, args: Record<string, unknown>, servers: McpServerConfig[]): Promise<string> {
    const meta = this.discoveredTools.get(qualifiedName);
    if (!meta) throw new Error(`MCP tool not found: ${qualifiedName}`);
    const srv = servers.find((s) => s.id === meta.serverId);
    if (!srv) throw new Error(`MCP server not found: ${meta.serverName}`);

    const res = (
      srv.transport === 'http'
        ? await httpMcpRequest(srv.url || '', 'tools/call', { name: meta.originalName, arguments: args }, srv.env)
        : await this.getSession(srv).request('tools/call', { name: meta.originalName, arguments: args }, 35000)
    ) as { content?: Array<{ type?: string; text?: string }>; isError?: boolean };

    const text = (res?.content ?? [])
      .map((c) => c.text || JSON.stringify(c))
      .join('\n')
      .trim();
    if (res?.isError) throw new Error(text || `MCP tool ${meta.originalName} returned an error.`);
    return text || JSON.stringify(res);
  }

  disposeAll() {
    for (const s of this.sessions.values()) s.dispose();
    this.sessions.clear();
  }
}
