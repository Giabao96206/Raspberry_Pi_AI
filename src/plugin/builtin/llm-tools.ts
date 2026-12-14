import { pluginRegistry } from "../registry";
import { LLMToolsPlugin } from "../types";
import { LLMTool } from "../../type";

export function registerLLMToolsPlugins(): void {
  pluginRegistry.register({
    name: "volume-control",
    displayName: "Volume Control Tools",
    version: "1.0.0",
    type: "llm-tools",
    description: "Built-in volume control tools (set / increase / decrease)",
    activate: (ctx) => {
      const {
        setVolumeByAmixer,
        getCurrentLogPercent,
        getSinkVolume, setSinkVolume,
      } = require("../../utils/volume");
      const read = () => ctx.env.VOLUME_BACKEND === "amixer" ? getCurrentLogPercent("amixer") : getSinkVolume();
      const set = (percent: number) => { if (ctx.env.VOLUME_BACKEND === "amixer") { setVolumeByAmixer(percent, "amixer"); return read(); } return setSinkVolume(percent); };
      return {
        getTools: (): LLMTool[] => [
          {
            type: "function",
            function: {
              name: "setVolume",
              description: "Set an exact ABSOLUTE output volume on the default sink. For ‘lên 14%’, ‘âm lượng 14%’, ‘set to 14%’ use this tool with 14, not increaseVolume. Changing volume does not stop the current song.",
              parameters: {
                type: "object",
                properties: {
                  percent: {
                    type: "number",
                    description: "the volume level to set (0-100)",
                  },
                },
                required: ["percent"],
              },
            },
            func: async (params: any) => {
              const { percent } = params;
              if (typeof percent === "number" && Number.isFinite(percent) && percent >= 0 && percent <= 100) {
                const actual = set(percent);
                return `Volume set to ${Math.round(actual)}%`;
              }
              console.error("Volume range error");
              return "Volume range error, please set between 0 and 100";
            },
          },
          {
            type: "function",
            function: {
              name: "increaseVolume",
              description: "Increase by a RELATIVE amount in percentage points (default 10). Use setVolume for an absolute target such as lên 14%.",
              parameters: {
                type: "object",
                properties: { amount: { type: "number", description: "Relative change in percentage points, 0–100; default 10." } },
              },
            },
            func: async (params: any) => {
              const amount = params?.amount ?? 10;
              if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || amount > 100) throw new Error("Volume change must be 0–100 percentage points.");
              const currentLogPercent = read();
              if (currentLogPercent >= 100) {
                return "Volume is already at maximum";
              }
              const newAmixerValue = Math.min(currentLogPercent + amount, 100);
              const actual = set(newAmixerValue);
              console.log(
                `Current volume: ${currentLogPercent}%, New volume: ${newAmixerValue}%`,
              );
              return `Volume increased, now at ${Math.round(actual)}%`;
            },
          },
          {
            type: "function",
            function: {
              name: "decreaseVolume",
              description: "Decrease by a RELATIVE amount in percentage points (default 10). Use setVolume for an absolute target.",
              parameters: {
                type: "object",
                properties: { amount: { type: "number", description: "Relative change in percentage points, 0–100; default 10." } },
              },
            },
            func: async (params: any) => {
              const amount = params?.amount ?? 10;
              if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || amount > 100) throw new Error("Volume change must be 0–100 percentage points.");
              const currentLogPercent = read();
              if (currentLogPercent <= 0) {
                return "Volume is already at minimum";
              }
              const newAmixerValue = Math.min(100, Math.max(currentLogPercent - amount, 0));
              const actual = set(newAmixerValue);
              console.log(
                `Current volume: ${currentLogPercent}%, New volume: ${newAmixerValue}%`,
              );
              return `Volume decreased, now at ${Math.round(actual)}%`;
            },
          },
        ],
      };
    },
  } as LLMToolsPlugin);
}
