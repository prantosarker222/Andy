import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelProfile } from '../shared/types';
import {
  analyzeImageWithNemotronPipeline,
  detectNemotronGraphicElements,
  isNativelyMultimodalProfile,
} from '../electron/vision/visionAnalyzer';

function makeSse(text: string): Response {
  const enc = new TextEncoder();
  const payload = JSON.stringify({ choices: [{ delta: { content: text } }] });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(enc.encode(`data: ${payload}\n\n`));
      controller.enqueue(enc.encode('data: [DONE]\n\n'));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
}

describe('NVIDIA Nemotron Graphic Elements + VLM Vision Pipeline', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const nimTextProfile: ModelProfile = {
    id: 'profile-nvidia-nim',
    name: 'NVIDIA NIM',
    protocol: 'openai-compatible',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKey: 'nvapi-test-key',
    model: 'nvidia/nemotron-3-ultra-550b-a55b',
  };

  it('distinguishes text-only Nemotron Ultra from multimodal models', () => {
    expect(isNativelyMultimodalProfile(nimTextProfile)).toBe(false);
    expect(isNativelyMultimodalProfile({ ...nimTextProfile, model: 'nvidia/nemotron-nano-12b-v2-vl' })).toBe(true);
    expect(
      isNativelyMultimodalProfile({
        ...nimTextProfile,
        protocol: 'gemini',
        model: 'gemini-2.5-flash',
      }),
    ).toBe(true);
  });

  it('parses nvidia/nemotron-graphic-elements-v1 detections and combines them with VLM analysis', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('nemotron-graphic-elements-v1')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                bounding_boxes: {
                  chart_title: [{ x_min: 0.1, y_min: 0.05, x_max: 0.9, y_max: 0.15, confidence: 0.96 }],
                  value_label: [{ x_min: 0.2, y_min: 0.3, x_max: 0.35, y_max: 0.4, confidence: 0.89 }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return makeSse('Bar chart showing Q1 revenue of $42M.');
    });

    const elementsRes = await detectNemotronGraphicElements('data:image/png;base64,AAAA', 'nvapi-test-key');
    expect(elementsRes.ok).toBe(true);
    expect(elementsRes.elements).toHaveLength(2);
    expect(elementsRes.elements[0].label).toBe('chart_title');

    const pipelineRes = await analyzeImageWithNemotronPipeline({
      attachment: {
        name: 'chart.png',
        content: '[Image attached]',
        kind: 'image',
        mimeType: 'image/png',
        dataUrl: 'data:image/png;base64,AAAA',
      },
      userPrompt: 'Summarize this chart',
      activeProfile: nimTextProfile,
      allProfiles: [nimTextProfile],
    });

    expect(pipelineRes.modelsUsed).toContain('nvidia/nemotron-graphic-elements-v1');
    expect(pipelineRes.modelsUsed).toContain('nvidia/nemotron-nano-12b-v2-vl');
    expect(pipelineRes.summaryReport).toContain('Bar chart showing Q1 revenue of $42M.');
    expect(pipelineRes.summaryReport).toContain('chart_title');
    expect(fetchSpy).toHaveBeenCalled();
  });
});
