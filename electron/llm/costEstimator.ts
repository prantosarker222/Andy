/**
 * Rough USD pricing estimates per 1M input / output tokens for common LLM tiers.
 * Used purely for local client-side cost visibility & daily budget alerts.
 */
export function estimateCallCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
): number {
  const m = String(model || '').toLowerCase();
  const inTok = Math.max(0, Number(promptTokens) || 0);
  const outTok = Math.max(0, Number(completionTokens) || 0);
  if (inTok === 0 && outTok === 0) return 0;

  let inputPerMillion = 0.3;
  let outputPerMillion = 0.9;

  if (/(ollama|localhost|lmstudio|local-model|gguf)/.test(m)) {
    inputPerMillion = 0;
    outputPerMillion = 0;
  } else if (/gemini.*flash/.test(m)) {
    inputPerMillion = 0.15;
    outputPerMillion = 0.6;
  } else if (/gemini.*pro/.test(m)) {
    inputPerMillion = 1.25;
    outputPerMillion = 10.0;
  } else if (/claude.*opus/.test(m)) {
    inputPerMillion = 15.0;
    outputPerMillion = 75.0;
  } else if (/claude.*sonnet/.test(m)) {
    inputPerMillion = 3.0;
    outputPerMillion = 15.0;
  } else if (/claude.*haiku/.test(m)) {
    inputPerMillion = 0.8;
    outputPerMillion = 4.0;
  } else if (/(?:gpt-4\.1|gpt-4o|o3|o4)(?!.*(?:mini|nano))/.test(m)) {
    inputPerMillion = 2.0;
    outputPerMillion = 8.0;
  } else if (/(?:mini|nano)/.test(m)) {
    inputPerMillion = 0.4;
    outputPerMillion = 1.6;
  } else if (/deepseek.*(?:r1|reasoner)/.test(m)) {
    inputPerMillion = 0.55;
    outputPerMillion = 2.19;
  } else if (/deepseek.*chat/.test(m)) {
    inputPerMillion = 0.27;
    outputPerMillion = 1.1;
  }

  return (inTok * inputPerMillion + outTok * outputPerMillion) / 1_000_000;
}
