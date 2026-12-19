export interface DiscoveredLocalModel {
  provider: 'ollama' | 'lmstudio';
  model: string;
  baseUrl: string;
  name: string;
}

export async function discoverLocalModels(): Promise<DiscoveredLocalModel[]> {
  const discovered: DiscoveredLocalModel[] = [];

  // Probe Ollama (default port 11434)
  try {
    const res = await fetch('http://127.0.0.1:11434/api/tags', {
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok) {
      const json = (await res.json()) as { models?: Array<{ name?: string; model?: string }> };
      for (const m of json.models ?? []) {
        const id = (m.name || m.model || '').trim();
        if (!id) continue;
        discovered.push({
          provider: 'ollama',
          model: id,
          baseUrl: 'http://127.0.0.1:11434/v1',
          name: `Ollama (${id})`,
        });
      }
    }
  } catch {
    // Ollama not running locally
  }

  // Probe LM Studio (default port 1234)
  try {
    const res = await fetch('http://127.0.0.1:1234/v1/models', {
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: Array<{ id?: string }> };
      for (const m of json.data ?? []) {
        const id = (m.id || '').trim();
        if (!id) continue;
        discovered.push({
          provider: 'lmstudio',
          model: id,
          baseUrl: 'http://127.0.0.1:1234/v1',
          name: `LM Studio (${id})`,
        });
      }
    }
  } catch {
    // LM Studio not running locally
  }

  return discovered;
}
