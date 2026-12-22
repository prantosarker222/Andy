import type { ChatAttachment, ModelPoolEntry, ModelProfile } from '../../shared/types';
import { streamCompletion } from '../llm/client';
import { sanitizeApiKey } from '../storage/store';

export interface GraphicElementDetection {
  label: string;
  confidence: number;
  bbox?: { xMin: number; yMin: number; xMax: number; yMax: number };
}

export interface VisionPipelineResult {
  summaryReport: string;
  graphicElements: GraphicElementDetection[];
  vlmDescription: string;
  modelsUsed: string[];
}

const NEMOTRON_GRAPHIC_ELEMENTS_URL = 'https://ai.api.nvidia.com/v1/cv/nvidia/nemotron-graphic-elements-v1';
const NVIDIA_VLM_CANDIDATES = [
  'nvidia/nemotron-nano-12b-v2-vl',
  'meta/llama-3.2-90b-vision-instruct',
  'meta/llama-3.2-11b-vision-instruct',
];

/**
 * Determines whether the active model profile can natively accept raw image pixels
 * without needing a separate Vision-Language Model pre-pass.
 */
export function isNativelyMultimodalProfile(profile: ModelProfile): boolean {
  if (profile.protocol === 'gemini' || profile.protocol === 'anthropic') return true;
  const m = profile.model.toLowerCase();
  return (
    m.includes('-vl') ||
    m.includes('vision') ||
    m.includes('gpt-4o') ||
    m.includes('gpt-4.1') ||
    m.includes('gpt-5') ||
    m.includes('claude') ||
    m.includes('gemini') ||
    m.includes('pixtral') ||
    m.includes('qwen2-vl') ||
    m.includes('qwen2.5-vl') ||
    m.includes('llava') ||
    m.includes('neva')
  );
}

/**
 * Calls NVIDIA `nvidia/nemotron-graphic-elements-v1` object/chart-element detector
 * and parses detected bounding boxes + labels (`chart_title`, `x_title`, `y_title`,
 * `xlabel`, `ylabel`, `legend_label`, `value_label`, etc.).
 */
export async function detectNemotronGraphicElements(
  imageDataUrl: string,
  nvidiaApiKey: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; elements: GraphicElementDetection[]; error?: string }> {
  const apiKey = sanitizeApiKey(nvidiaApiKey);
  if (!apiKey) {
    return { ok: false, elements: [], error: 'Missing NVIDIA API key' };
  }

  try {
    const res = await fetch(NEMOTRON_GRAPHIC_ELEMENTS_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ input: [imageDataUrl] }),
      signal: signal ?? AbortSignal.timeout(25000),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => res.statusText);
      return { ok: false, elements: [], error: `HTTP ${res.status}: ${errText.slice(0, 160)}` };
    }

    const json = (await res.json()) as {
      data?: Array<{
        bounding_boxes?: Record<
          string,
          Array<{
            x_min?: number;
            y_min?: number;
            x_max?: number;
            y_max?: number;
            confidence?: number;
          }>
        >;
      }>;
    };

    const elements: GraphicElementDetection[] = [];
    const boxesByLabel = json.data?.[0]?.bounding_boxes ?? {};
    for (const [label, boxes] of Object.entries(boxesByLabel)) {
      if (!Array.isArray(boxes)) continue;
      for (const b of boxes) {
        elements.push({
          label,
          confidence: typeof b.confidence === 'number' ? Number(b.confidence.toFixed(3)) : 1,
          bbox:
            typeof b.x_min === 'number' &&
            typeof b.y_min === 'number' &&
            typeof b.x_max === 'number' &&
            typeof b.y_max === 'number'
              ? {
                  xMin: Number(b.x_min.toFixed(3)),
                  yMin: Number(b.y_min.toFixed(3)),
                  xMax: Number(b.x_max.toFixed(3)),
                  yMax: Number(b.y_max.toFixed(3)),
                }
              : undefined,
        });
      }
    }

    elements.sort((a, b) => b.confidence - a.confidence);
    return { ok: true, elements };
  } catch (err) {
    return { ok: false, elements: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * Finds the best available vision-capable profile or constructs an NVIDIA NIM VLM
 * fallback using the user's NVIDIA API key.
 */
function resolveVisionProfile(activeProfile: ModelProfile, allProfiles: ModelProfile[]): ModelProfile | null {
  if (isNativelyMultimodalProfile(activeProfile) && (sanitizeApiKey(activeProfile.apiKey) || activeProfile.baseUrl.includes('localhost'))) {
    return activeProfile;
  }

  // Prefer another configured multimodal profile that already has a key (or local)
  const configuredMultimodal = allProfiles.find(
    (p) =>
      p.id !== activeProfile.id &&
      isNativelyMultimodalProfile(p) &&
      (Boolean(sanitizeApiKey(p.apiKey)) || p.baseUrl.includes('localhost')),
  );
  if (configuredMultimodal) return configuredMultimodal;

  // Fallback: if we have an NVIDIA NIM key, we can invoke NVIDIA's VLM on the same endpoint
  const nimProfile =
    activeProfile.baseUrl.toLowerCase().includes('nvidia.com')
      ? activeProfile
      : allProfiles.find((p) => p.baseUrl.toLowerCase().includes('nvidia.com') && Boolean(sanitizeApiKey(p.apiKey)));

  if (nimProfile && sanitizeApiKey(nimProfile.apiKey)) {
    return {
      ...nimProfile,
      id: `${nimProfile.id}-vision`,
      name: 'NVIDIA NIM Vision',
      model: NVIDIA_VLM_CANDIDATES[0],
      temperature: 0.2,
      topP: 0.9,
      maxTokens: 2048,
      extraBody: undefined,
    };
  }

  return null;
}

/**
 * Two-model image analysis pipeline:
 * 1) Runs NVIDIA `nemotron-graphic-elements-v1` (when an NVIDIA API key is present)
 *    to detect chart/diagram/graphic bounding boxes & classes.
 * 2) Runs a Vision-Language Model (e.g. `nvidia/nemotron-nano-12b-v2-vl`, Gemini, or GPT-4.1)
 *    to produce a detailed visual description & OCR of the image.
 * 3) Returns a structured report that the main reasoning agent (`nemotron-3-ultra-550b-a55b`
 *    or active model) uses to answer or execute actions.
 */
export async function analyzeImageWithNemotronPipeline(params: {
  attachment: ChatAttachment;
  userPrompt: string;
  activeProfile: ModelProfile;
  allProfiles: ModelProfile[];
  modelPool?: ModelPoolEntry[];
  signal?: AbortSignal;
}): Promise<VisionPipelineResult> {
  const { attachment, userPrompt, activeProfile, allProfiles, modelPool, signal } = params;
  const dataUrl = attachment.dataUrl || '';
  const mimeType = attachment.mimeType || 'image/png';
  const modelsUsed: string[] = [];

  if (!dataUrl) {
    return {
      summaryReport: `Image "${attachment.name}" had no image data.`,
      graphicElements: [],
      vlmDescription: '',
      modelsUsed,
    };
  }

  const nvidiaProfile = activeProfile.baseUrl.toLowerCase().includes('nvidia.com')
    ? activeProfile
    : allProfiles.find((p) => p.baseUrl.toLowerCase().includes('nvidia.com') && Boolean(sanitizeApiKey(p.apiKey)));
  const nvidiaKey = nvidiaProfile ? sanitizeApiKey(nvidiaProfile.apiKey) : '';

  // Run NVIDIA nemotron-graphic-elements-v1 in parallel with VLM description
  const graphicPromise = nvidiaKey
    ? detectNemotronGraphicElements(dataUrl, nvidiaKey, signal)
    : Promise.resolve({ ok: false, elements: [] as GraphicElementDetection[], error: 'No NVIDIA key' });

  const visionProfile = resolveVisionProfile(activeProfile, allProfiles);
  const vlmPromise = (async (): Promise<{ text: string; model?: string; error?: string }> => {
    if (!visionProfile) {
      return { text: '', error: 'No vision-capable model profile configured.' };
    }

    const pooledVision = (modelPool ?? [])
      .filter((e) => e.role === 'vision' && e.healthStatus !== 'no_access' && e.baseUrl.toLowerCase().includes('nvidia.com'))
      .sort((a, b) => (a.healthStatus === 'live' ? 0 : 1) - (b.healthStatus === 'live' ? 0 : 1))
      .map((e) => e.id);
    const candidates =
      visionProfile.id.endsWith('-vision') && visionProfile.baseUrl.toLowerCase().includes('nvidia.com')
        ? Array.from(new Set([...pooledVision, ...NVIDIA_VLM_CANDIDATES]))
        : [visionProfile.model];

    let lastErr = '';
    for (const candidateModel of candidates) {
      try {
        const res = await streamCompletion(
          { ...visionProfile, model: candidateModel },
          {
            messages: [
              {
                role: 'user',
                content:
                  `Analyze this image thoroughly for an autonomous assistant. ` +
                  `Describe all visible objects, UI elements, text/OCR verbatim, charts/data values, errors, and layout. ` +
                  `User's request context: "${userPrompt || 'Describe and analyze this image.'}"`,
                images: [{ mimeType, dataUrl }],
              },
            ],
            thinkingEffort: 'off',
          },
          {},
          signal ?? AbortSignal.timeout(35000),
        );
        if (res.text.trim()) {
          return { text: res.text.trim(), model: candidateModel };
        }
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }
    return { text: '', error: lastErr || 'Vision model returned empty output.' };
  })();

  const [graphicRes, vlmRes] = await Promise.all([graphicPromise, vlmPromise]);

  if (graphicRes.ok) {
    modelsUsed.push('nvidia/nemotron-graphic-elements-v1');
  }
  if (vlmRes.model) {
    modelsUsed.push(vlmRes.model);
  }

  const sections: string[] = [`### Visual Analysis Report for "${attachment.name}"`];

  if (vlmRes.text) {
    sections.push(`**Vision Model (${vlmRes.model}):**\n${vlmRes.text}`);
  } else if (vlmRes.error) {
    sections.push(`**Vision Model Note:** ${vlmRes.error}`);
  }

  if (graphicRes.ok && graphicRes.elements.length > 0) {
    const grouped = graphicRes.elements
      .slice(0, 25)
      .map(
        (el) =>
          `- \`${el.label}\` (conf: ${el.confidence}${
            el.bbox ? `, box: [${el.bbox.xMin}, ${el.bbox.yMin}, ${el.bbox.xMax}, ${el.bbox.yMax}]` : ''
          })`,
      )
      .join('\n');
    sections.push(
      `**NVIDIA Nemotron Graphic Elements v1 (\`nvidia/nemotron-graphic-elements-v1\`) Detected ${graphicRes.elements.length} Element(s):**\n${grouped}`,
    );
  } else if (graphicRes.ok) {
    sections.push(
      `**NVIDIA Nemotron Graphic Elements v1:** Ran successfully; 0 chart/diagram graphic elements detected.`,
    );
  }

  return {
    summaryReport: sections.join('\n\n'),
    graphicElements: graphicRes.elements,
    vlmDescription: vlmRes.text,
    modelsUsed,
  };
}
