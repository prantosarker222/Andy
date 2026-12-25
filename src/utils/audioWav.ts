/**
 * Encodes a recorded browser MediaRecorder Blob (webm/ogg/etc.) into a
 * 16kHz mono 16-bit PCM WAV base64 string using OfflineAudioContext anti-aliased
 * resampling (with linear fallback) and gentle auto-gain for quiet microphones.
 */
export async function blobToWavBase64(
  blob: Blob,
): Promise<{ base64: string; mimeType: string; peakLevel?: number; durationSec?: number }> {
  try {
    const arrayBuf = await blob.arrayBuffer();
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    await ctx.close();

    const targetRate = 16000;
    const durationSec = decoded.duration;
    const outLength = Math.max(1, Math.round(durationSec * targetRate));
    let samples: Float32Array;

    const OfflineCtx =
      typeof OfflineAudioContext !== 'undefined'
        ? OfflineAudioContext
        : (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
            .webkitOfflineAudioContext;

    if (OfflineCtx && decoded.sampleRate !== targetRate) {
      try {
        const offline = new OfflineCtx(1, outLength, targetRate);
        const src = offline.createBufferSource();
        src.buffer = decoded;
        src.connect(offline.destination);
        src.start(0);
        const rendered = await offline.startRendering();
        samples = rendered.getChannelData(0);
      } catch {
        const ratio = decoded.sampleRate / targetRate;
        const ch = decoded.getChannelData(0);
        samples = new Float32Array(outLength);
        for (let i = 0; i < outLength; i++) {
          samples[i] = ch[Math.min(ch.length - 1, Math.floor(i * ratio))];
        }
      }
    } else if (decoded.sampleRate !== targetRate) {
      const ratio = decoded.sampleRate / targetRate;
      const ch = decoded.getChannelData(0);
      samples = new Float32Array(outLength);
      for (let i = 0; i < outLength; i++) {
        samples[i] = ch[Math.min(ch.length - 1, Math.floor(i * ratio))];
      }
    } else {
      samples = decoded.getChannelData(0);
    }

    let peakLevel = 0;
    for (let i = 0; i < samples.length; i++) {
      const abs = Math.abs(samples[i]);
      if (abs > peakLevel) peakLevel = abs;
    }

    // Gentle auto-gain for quiet microphones so Whisper hears speech cleanly
    const gain = peakLevel > 0.004 && peakLevel < 0.25 ? Math.min(4, 0.5 / peakLevel) : 1;

    const pcm = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const clamped = Math.max(-1, Math.min(1, samples[i] * gain));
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
    return { base64: btoa(binary), mimeType: 'audio/wav', peakLevel, durationSec };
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
