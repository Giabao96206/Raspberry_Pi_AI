import { randomUUID } from "crypto";
import * as fs from "fs";
import * as path from "path";
import dotenv from "dotenv";
import { TTSResult } from "../../type";
import { ttsDir } from "../../utils/dir";
import { getRecordFileDurationMs } from "../../utils";
import { proxyFetch } from "../proxy-fetch";

dotenv.config();

const DEFAULT_TTS_URL =
  "https://magistratically-syndromic-jim.ngrok-free.dev/api/tts";

type AudioExtension = "wav" | "mp3" | "ogg" | "flac" | "m4a";

function detectAudioExtension(
  buffer: Buffer,
  contentType: string,
): AudioExtension | null {
  const normalizedType = contentType.toLowerCase().split(";", 1)[0].trim();

  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WAVE"
  ) {
    return "wav";
  }
  if (
    buffer.length >= 3 &&
    (buffer.subarray(0, 3).toString("ascii") === "ID3" ||
      (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0))
  ) {
    return "mp3";
  }
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString("ascii") === "OggS") {
    return "ogg";
  }
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString("ascii") === "fLaC") {
    return "flac";
  }
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    return "m4a";
  }

  const contentTypeFormats: Record<string, AudioExtension> = {
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/ogg": "ogg",
    "audio/flac": "flac",
    "audio/x-flac": "flac",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
  };
  return contentTypeFormats[normalizedType] || null;
}

function compactErrorBody(body: string): string {
  return body.replace(/\s+/g, " ").trim().slice(0, 300);
}

const saydiTTS = async (text: string): Promise<TTSResult> => {
  const normalizedText = text.trim();
  if (!normalizedText) {
    return { duration: 0 };
  }

  const endpoint = process.env.SAYDI_TTS_URL || DEFAULT_TTS_URL;
  const apiKey = process.env.SAYDI_API_KEY?.trim();
  const timeoutMs = Math.max(
    1000,
    parseInt(process.env.SAYDI_REQUEST_TIMEOUT_MS || "30000", 10) || 30000,
  );
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = {
      Accept: "audio/*, application/octet-stream",
      "Content-Type": "application/json",
      "ngrok-skip-browser-warning": "true",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    console.log(`[Saydi TTS] Synthesizing ${normalizedText.length} characters...`);
    const response = await proxyFetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ text: normalizedText }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorBody = compactErrorBody(await response.text());
      console.error(
        `[Saydi TTS] HTTP ${response.status}${errorBody ? `: ${errorBody}` : ""}`,
      );
      return { duration: 0 };
    }

    const contentType = response.headers.get("content-type") || "";
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length < 16) {
      console.error("[Saydi TTS] API returned an empty or invalid audio response.");
      return { duration: 0 };
    }

    const extension = detectAudioExtension(buffer, contentType);
    if (!extension) {
      console.error(
        `[Saydi TTS] Unsupported binary audio format (Content-Type: ${contentType || "missing"}).`,
      );
      return { duration: 0 };
    }

    const filePath = path.join(
      ttsDir,
      `saydi_${Date.now()}_${randomUUID()}.${extension}`,
    );
    fs.writeFileSync(filePath, buffer);

    let duration = await getRecordFileDurationMs(filePath);
    if (!Number.isFinite(duration) || duration <= 0) {
      duration = Math.max(1000, normalizedText.length * 70);
      console.warn(
        `[Saydi TTS] Could not read audio duration; using ${duration}ms fallback.`,
      );
    }

    console.log(
      `[Saydi TTS] Received ${extension.toUpperCase()} audio (${buffer.length} bytes, ${Math.round(duration)}ms).`,
    );
    return { filePath, duration };
  } catch (error: any) {
    if (error?.name === "AbortError") {
      console.error(`[Saydi TTS] Request timed out after ${timeoutMs}ms.`);
    } else {
      console.error("[Saydi TTS] Request failed:", error?.message || error);
    }
    return { duration: 0 };
  } finally {
    clearTimeout(timeout);
  }
};

export default saydiTTS;
