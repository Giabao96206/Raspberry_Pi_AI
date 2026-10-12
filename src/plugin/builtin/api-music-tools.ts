import { pluginRegistry } from "../registry";
import { LLMToolsPlugin } from "../types";
import { LLMTool, ToolReturnTag } from "../../type";
import { spawn, ChildProcessWithoutNullStreams } from "child_process";
import fetch from "node-fetch";

let currentProcess: ChildProcessWithoutNullStreams | null = null;
let isPlaying = false;

// Lazy imports for display/audio management
const lazyAudio = () => require("../../device/audio") as { releaseAudioPlayer: () => Promise<void>; restoreAudioPlayer: () => void };
const lazyDisplay = () => require("../../device/display") as { display: (s: Record<string, any>) => void };

function stopCurrentProcess(): void {
  if (currentProcess) {
    try {
      currentProcess.kill("SIGKILL");
    } catch (e) {}
    currentProcess = null;
  }
  isPlaying = false;
  lazyDisplay().display({ music_progress: -1, music_duration_ms: 0 });
}

export function registerApiMusicToolsPlugin(): void {
  const musicApiUrl = process.env.MUSIC_API_URL;
  if (!musicApiUrl) {
    console.log("[LLM-Tools] Skip api-music-tools plugin: MUSIC_API_URL is not configured.");
    return;
  }

  pluginRegistry.register({
    name: "api-music-tools",
    displayName: "API Music Tools",
    version: "1.0.0",
    type: "llm-tools",
    description: "Stream music from an external API using a specific song name",
    activate: (ctx) => {
      const apiUrl = ctx.env.MUSIC_API_URL as string;
      // Extract domain from API URL to build full link for audio_url if it's relative
      const baseUrl = apiUrl.endsWith('/') ? apiUrl.slice(0, -1) : apiUrl;

      return {
        getTools: (): LLMTool[] => [
          {
            type: "function",
            function: {
              name: "playApiMusic",
              description:
                "Play a specific song by its exact name or title by searching an external API. IMPORTANT: The user MUST specify a clear song name. If the user asks for generic music like '2025', '2024', or 'lofi' WITHOUT a specific title, you MUST ask the user for a specific song name FIRST before calling this tool.",
              parameters: {
                type: "object",
                properties: {
                  song_name: {
                    type: "string",
                    description: "The specific name of the song to search for and play.",
                  },
                },
                required: ["song_name"],
              },
            },
            func: async (params: any) => {
              const songName = String(params?.song_name || "").trim();
              if (!songName) {
                return `${ToolReturnTag.Error}Missing required parameter: song_name.`;
              }

              // Call search API
              const searchUrl = `${baseUrl}/stream_pcm?song=${encodeURIComponent(songName)}`;
              console.log(`[API Music] Searching for: ${songName} at ${searchUrl}`);
              
              try {
                const response = await fetch(searchUrl);
                if (!response.ok) {
                  return `${ToolReturnTag.Error}Failed to fetch from API: HTTP ${response.status}`;
                }
                
                const data = await response.json();
                if (!data || !data.audio_url) {
                  return `${ToolReturnTag.Error}Song not found or invalid API response.`;
                }
                
                const title = data.title || songName;
                const audioUrl = data.audio_url.startsWith('http') 
                  ? data.audio_url 
                  : `${baseUrl}${data.audio_url.startsWith('/') ? '' : '/'}${data.audio_url}`;
                  
                console.log(`[API Music] Found song: ${title}, URL: ${audioUrl}`);

                // Stop old process
                stopCurrentProcess();
                
                // Release ALSA device from TTS
                await lazyAudio().releaseAudioPlayer();
                
                isPlaying = true;

                // Use ffplay or curl+sox to stream audio. We'll use ffplay here as it handles streams very well.
                // If the user's system doesn't have ffplay, they might need to install ffmpeg.
                currentProcess = spawn("ffplay", [
                  "-nodisp", 
                  "-autoexit", 
                  "-loglevel", "quiet",
                  audioUrl
                ]);
                
                // Update UI (Web Display)
                lazyDisplay().display({ text: `Playing: ${title}` });

                currentProcess.on("exit", () => {
                  stopCurrentProcess();
                  lazyAudio().restoreAudioPlayer();
                });

                return `${ToolReturnTag.Success}Started playing: ${title}`;
              } catch (e: any) {
                console.error(`[API Music] Error:`, e);
                return `${ToolReturnTag.Error}Failed to play music: ${e.message}`;
              }
            },
          },
          {
            type: "function",
            function: {
              name: "stopApiMusic",
              description: "Stop currently playing API music.",
              parameters: { type: "object", properties: {} },
            },
            func: async () => {
              if (isPlaying) {
                stopCurrentProcess();
                lazyAudio().restoreAudioPlayer();
                return `${ToolReturnTag.Success}Music stopped.`;
              }
              return `${ToolReturnTag.Success}No music was playing.`;
            },
          },
        ],
      };
    },
  } as LLMToolsPlugin);
}
