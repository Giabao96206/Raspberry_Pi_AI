import { OpenAI } from "openai";
import dotenv from "dotenv";
import { TTSResult } from "../../type";

dotenv.config();

const saydiApiKey = process.env.SAYDI_API_KEY || "";
const saydiBaseURL = process.env.SAYDI_BASE_URL || "https://voice.saydi.ai/api/v1";
const saydiVoice = process.env.SAYDI_VOICE || "vi-adam";
const saydiModel = process.env.SAYDI_MODEL || "tts-1";
const saydiSpeed = parseFloat(process.env.SAYDI_SPEED || "1");

// Dùng OpenAI SDK với custom base URL trỏ đến API Saydi
const saydiClient = saydiApiKey
  ? new OpenAI({
      apiKey: saydiApiKey,
      baseURL: saydiBaseURL,
    })
  : null;

const saydiTTS = async (text: string): Promise<TTSResult> => {
  if (!saydiClient) {
    console.error("[Saydi TTS] SAYDI_API_KEY is not set.");
    return { duration: 0 };
  }

  try {
    const response = await saydiClient.audio.speech.create({
      model: saydiModel,
      voice: saydiVoice as any,
      input: text,
      response_format: "wav",
      speed: saydiSpeed,
    } as any);

    const buffer = Buffer.from(await response.arrayBuffer());

    // Tính duration từ WAV header (byte 24-27 = sample rate, 4-7 = data size)
    let duration = 3000; // fallback 3 giây
    try {
      if (buffer.length > 44) {
        const sampleRate = buffer.readUInt32LE(24);
        const dataSize = buffer.readUInt32LE(40);
        const numChannels = buffer.readUInt16LE(22);
        const bitsPerSample = buffer.readUInt16LE(34);
        const bytesPerSample = bitsPerSample / 8;
        if (sampleRate > 0 && bytesPerSample > 0 && numChannels > 0) {
          duration = (dataSize / (sampleRate * numChannels * bytesPerSample)) * 1000;
        }
      }
    } catch {
      // fallback duration đã set ở trên
    }

    return { buffer, duration };
  } catch (error: any) {
    console.error("[Saydi TTS] Request failed:", error?.message || error);
    return { duration: 0 };
  }
};

export default saydiTTS;
