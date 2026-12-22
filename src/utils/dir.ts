import fs from "fs";
import path from "path";
import dotenv from "dotenv";

dotenv.config();

const cleanDataFolderOnStart =
  process.env.CLEAN_DATA_FOLDER_ON_START === "true";

function ensureDirExists(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export const dataDir = path.join(__dirname, "../..", "data");
export const memoryDir = path.resolve(process.env.MEMORY_DIR || path.join(dataDir, "memory"));
const preservedDirectories = [memoryDir, path.resolve(process.env.GENERATED_FEATURES_DIR || path.join(dataDir, "features")), path.resolve(process.env.DOCUMENTS_DIR || path.join(dataDir, "documents"))];
function cleanupDataDir(): void {
  function cleanExceptMemory(directory: string): void {
    if (preservedDirectories.includes(directory)) return;
    if (!preservedDirectories.some(saved => saved.startsWith(directory + path.sep))) {
      fs.rmSync(directory, { recursive: true, force: true });
      return;
    }
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory() || preservedDirectories.includes(target)) cleanExceptMemory(target);
      else fs.rmSync(target, { force: true });
    }
  }
  cleanExceptMemory(dataDir);
  console.log(`cleaned up directory: ${dataDir}`);
}

if (cleanDataFolderOnStart) {
  cleanupDataDir();
}

ensureDirExists(dataDir);

export const asrDir = path.join(dataDir, "asr");
ensureDirExists(asrDir);

export const ttsDir = path.join(dataDir, "tts");
ensureDirExists(ttsDir);

export const recordingsDir = path.join(dataDir, "recordings");
ensureDirExists(recordingsDir);

export const chatHistoryDir = path.join(dataDir, "chat_history");
ensureDirExists(chatHistoryDir);

export const imageDir = path.join(dataDir, "images");
ensureDirExists(imageDir);

export const cameraDir = path.join(dataDir, "camera");
ensureDirExists(cameraDir);

export const cameraFeedDir = path.join(dataDir, "camera_feed");
ensureDirExists(cameraFeedDir);

export const robotDir = path.join(dataDir, "robot");
ensureDirExists(robotDir);

export const robotKeyframesDir = path.join(robotDir, "keyframes");
ensureDirExists(robotKeyframesDir);


export const knowledgeDir = path.join(__dirname, "../..", "knowledge");
ensureDirExists(knowledgeDir);
