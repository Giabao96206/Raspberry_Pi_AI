import { registerASRPlugins } from "./asr";
import { registerLLMPlugins } from "./llm";
import { registerTTSPlugins } from "./tts";
import { registerImageGenerationPlugins } from "./image-generation";
import { registerVisionPlugins } from "./vision";
import { registerLLMToolsPlugins } from "./llm-tools";
import { registerMusicToolsPlugins } from "./music-tools";
import { registerApiMusicToolsPlugin } from "./api-music-tools";
import { registerRpsToolsPlugin } from "./rps-tools";
import { registerObjectDetectionToolsPlugin } from "./object-detection-tools";
import { registerRobotNavigationToolsPlugin } from "./robot-navigation-tools";

export function registerBuiltinPlugins(): void {
  registerASRPlugins();
  registerLLMPlugins();
  registerTTSPlugins();
  registerImageGenerationPlugins();
  registerVisionPlugins();
  registerLLMToolsPlugins();
  registerMusicToolsPlugins();
  registerApiMusicToolsPlugin();
  registerRpsToolsPlugin();
  registerObjectDetectionToolsPlugin();
  registerRobotNavigationToolsPlugin();
}
