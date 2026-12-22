import { getTtsTunnel } from "../../device/tts-tunnel";
import { TTSResult } from "../../type";
import { proxyFetch } from "../proxy-fetch";
import { normalizeVietnameseNumbers } from "../../utils/vietnamese-numbers";
import { purifyTextForTTS, stripSourceCitations } from "../../utils/tts-text";

// Read duration from the WAV itself, so playback/scroll timing needs no ffprobe
// subprocess or temporary file. PCM and IEEE float (including extensible) work.
function wavDurationMs(buffer: Buffer): number {
  if (buffer.length < 44 || buffer.toString("ascii", 0, 4) !== "RIFF" ||
      buffer.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("API did not return a valid WAV file");
  }
  let byteRate = 0;
  let audioBytes = 0;
  for (let offset = 12; offset + 8 <= buffer.length;) {
    const chunk = buffer.toString("ascii", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    const available = buffer.length - start;
    // Some streaming WAV writers use an unknown data length sentinel.
    const actual = chunk === "data" && size === 0xffffffff ? available : size;
    if (actual > available) throw new Error("API returned a truncated WAV file");
    if (chunk === "fmt ") {
      if (actual < 16) throw new Error("Invalid WAV format header");
      let format = buffer.readUInt16LE(start);
      if (format === 0xfffe && actual >= 40) format = buffer.readUInt16LE(start + 24);
      if (format !== 1 && format !== 3) throw new Error("WAV must use PCM or IEEE float audio");
      byteRate = buffer.readUInt32LE(start + 8);
    } else if (chunk === "data") {
      audioBytes += actual;
    }
    offset = start + actual + (actual % 2);
  }
  if (!byteRate || !audioBytes) throw new Error("WAV contains no playable audio");
  return audioBytes / byteRate * 1000;
}

export function createHttpTTS(env: Record<string, string | undefined>) {
  const endpoint = env.TTS_LINK?.trim();
  const parsedTimeout = Number(env.TTS_REQUEST_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(parsedTimeout) && parsedTimeout > 0
    ? Math.max(1000, parsedTimeout) : 30000;

  return async (text: string, signal?: AbortSignal): Promise<TTSResult> => {
    text = stripSourceCitations(text);
    const source = env.TTS_NORMALIZE_VI_NUMBERS === "false" ? text : normalizeVietnameseNumbers(
      text.replace(/[a-z0-9_+%.-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi, email =>
        email.replace(/@/g, " a còng ").replace(/\./g, " chấm ")
          .replace(/_/g, " gạch dưới ").replace(/-/g, " gạch ngang ").replace(/\+/g, " cộng ")),
    );
    const input = purifyTextForTTS(source);
    if (!input) return { duration: 0 };
    if (!endpoint) {
      console.error("[HTTP TTS] Set TTS_LINK to the full API URL (for example /api/tts) in .env.");
      return { duration: 0 };
    }
    try {
      if (!["http:", "https:"].includes(new URL(endpoint).protocol)) throw new Error();
    } catch {
      console.error("[HTTP TTS] TTS_LINK must be a valid HTTP or HTTPS URL.");
      return { duration: 0 };
    }
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) return { duration: 0 };
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = Date.now();
    try {
      await getTtsTunnel(env)?.ensureReady(controller.signal);
      const host = new URL(endpoint).hostname;
      const request = ["127.0.0.1", "localhost", "[::1]"].includes(host) ? fetch : proxyFetch;
      const response = await request(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "audio/wav" },
        body: JSON.stringify({ text: input }),
        signal: controller.signal,
      });
      if (!response.ok) {
        console.error(`[HTTP TTS] HTTP ${response.status}. Check the TTS server, tunnel and TTS_LINK path.`);
        await response.body?.cancel();
        return { duration: 0 };
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      const duration = wavDurationMs(buffer);
      console.log(`[HTTP TTS] Received ${Math.round(duration)}ms WAV in ${Date.now() - started}ms (${buffer.length} bytes).`);
      return { buffer, duration };
    } catch (error) {
      if (!signal?.aborted) console.error(controller.signal.aborted
        ? `[HTTP TTS] Request timed out after ${timeoutMs}ms.`
        : `[HTTP TTS] ${error instanceof Error ? error.message : "Request failed"}`);
      return { duration: 0 };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  };
}
