import { pluginRegistry } from "../registry";
import { LLMToolsPlugin } from "../types";
import { LLMTool, ToolReturnTag } from "../../type";
import { findApiMusic } from "../../cloud-api/music-api";
import { getLocalMusicPlayer } from "../../device/music-player";

export function registerApiMusicToolsPlugin(): void {
  pluginRegistry.register({
    name: "api-music-tools",
    displayName: "API Music Tools",
    version: "2.0.0",
    type: "llm-tools",
    description: "Search the LAN music API and defer playback until the spoken reply ends",
    activate: (ctx) => {
      if (!ctx.env.MUSIC_API_URL?.trim()) return { getTools: () => [] };
      const player = getLocalMusicPlayer(ctx.env);
      let searchController: AbortController | undefined;
      return {
        getTools: (): LLMTool[] => [
          {
            type: "function",
            function: {
              name: "playApiMusic",
              description: "Find a specific song by title and optional artist, then play it after your spoken confirmation. Ask for a title if the request is too vague. Music plays until the song ends or the user stops it.",
              parameters: {
                type: "object",
                properties: {
                  song_name: { type: "string", description: "The specific song title to find." },
                  artist_name: { type: "string", description: "Artist name if supplied by the user." },
                },
                required: ["song_name"],
              },
            },
            func: async (params: any) => {
              const title = String(params?.song_name || "").trim();
              if (!title) return `${ToolReturnTag.Error}Missing required parameter: song_name.`;
              searchController?.abort();
              const controller = new AbortController();
              searchController = controller;
              const generation = player.beginRemoteSearch();
              try {
                const track = await findApiMusic(ctx.env, title, String(params?.artist_name || "").trim(), controller.signal);
                if (controller.signal.aborted || !player.prepareRemoteTrack(track, generation)) {
                  return `${ToolReturnTag.Error}Music request was cancelled.`;
                }
                console.log(`[API Music] Queued: ${track.title}`);
                return `${ToolReturnTag.Success}Đang phát: ${track.title}`;
              } catch (error) {
                return `${ToolReturnTag.Error}${error instanceof Error ? error.message : "Failed to search music."}`;
              } finally {
                if (searchController === controller) searchController = undefined;
              }
            },
          },
          {
            type: "function",
            function: {
              name: "stopApiMusic",
              description: "Stop API music and cancel any pending music request.",
              parameters: { type: "object", properties: {} },
            },
            func: async () => {
              searchController?.abort();
              searchController = undefined;
              player.stop();
              return `${ToolReturnTag.Success}Music stopped.`;
            },
          },
        ],
      };
    },
  } as LLMToolsPlugin);
}
