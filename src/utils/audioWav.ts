/**
 * Encodes a recorded browser MediaRecorder Blob (webm/ogg/etc.) into a
 * 16kHz mono 16-bit PCM WAV base64 string for maximum compatibility with
 * NVIDIA NIM Whisper, OpenAI Whisper, Groq, and Gemini audio endpoints.
 */
export async function blobToWavBase64(blob: Blob): Promise<{ base64: string; mimeType: string }> {
  try {
    const arrayBuf = await blob.arrayBuffer();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    await ctx.close();

    const targetRate = 16000;
    const ratio = decoded.sampleRate / targetRate;
    const outLength = Math.max(1, Math.floor(decoded.length / ratio));
    const channelData = decoded.getChannelData(0);

    const pcm = new Int16Array(outLength);
    for (let i = 0; i < outLength; i++) {
      const sample = channelData[Math.min(channelData.length - 1, Math.floor(i * ratio))];
      const clamped = Math.max(-1, Math.min(1, sample));
      pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }

    const wavBuffer = new ArrayBuffer(44 + pcm.byteLength);
    const view = new DataView(wavBuffer);
    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };

    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + pcm.byteLength, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // PCM format
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, targetRate, true);
    view.setUint32(28, targetRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, pcm.byteLength, true);

    new Uint8Array(wavBuffer, 44).set(new Uint8Array(pcm.buffer));

    const bytes = new Uint8Array(wavBuffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return { base64: btoa(binary), mimeType: 'audio/wav' };
  } catch {
    // Fallback to raw blob base64 if AudioContext decoding fails
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    const idx = dataUrl.indexOf(',');
    return {
      base64: idx !== -1 ? dataUrl.slice(idx + 1) : dataUrl,
      mimeType: blob.type || 'audio/webm',
    };
  }
}
