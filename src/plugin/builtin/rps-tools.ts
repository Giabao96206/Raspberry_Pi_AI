import { execFile } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { display } from "../../device/display";
import { LLMTool, ToolReturnTag } from "../../type";
import { cameraDir, cameraFeedDir } from "../../utils/dir";
import { setLatestCapturedImg, setPendingCapturedImgForChat } from "../../utils/image";
import { pluginRegistry } from "../registry";

const VALID_CHOICES = ["kéo", "búa", "bao"] as const;
type RpsChoice = (typeof VALID_CHOICES)[number];

interface RpsProcessResult {
  stdout: string;
  stderr: string;
  errorMessage?: string;
}

function isRpsChoice(value: string): value is RpsChoice {
  return VALID_CHOICES.includes(value as RpsChoice);
}

function runDetector(
  scriptPath: string,
  frameInputPath: string,
  liveOutputPath: string,
  snapshotPath: string,
): Promise<RpsProcessResult> {
  const matplotlibCacheDir = path.join(cameraFeedDir, ".matplotlib-cache");
  fs.mkdirSync(matplotlibCacheDir, { recursive: true });
  return new Promise((resolve) => {
    execFile(
      "python3",
      [
        scriptPath,
        "--frame_in",
        frameInputPath,
        "--live_out",
        liveOutputPath,
        "--snapshot_out",
        snapshotPath,
        "--timeout",
        "30",
      ],
      {
        timeout: 60000,
        maxBuffer: 1024 * 1024,
        env: {
          ...process.env,
          MPLCONFIGDIR: process.env.MPLCONFIGDIR || matplotlibCacheDir,
        },
      },
      (error, stdout, stderr) => {
        resolve({
          stdout: stdout || "",
          stderr: stderr || "",
          errorMessage: error?.message,
        });
      },
    );
  });
}

function parseDetectorResult(result: RpsProcessResult):
  | { type: "choice"; choice: RpsChoice }
  | { type: "timeout" }
  | { type: "error"; detail: string } {
  const lines = result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const resultLine = lines.find((line) => line.startsWith("RPS_RESULT:"));
  if (resultLine) {
    const value = resultLine.slice("RPS_RESULT:".length).trim().toLowerCase();
    if (value === "timeout") {
      return { type: "timeout" };
    }
    if (isRpsChoice(value)) {
      return { type: "choice", choice: value };
    }
  }

  const errorLine = lines.find((line) => line.startsWith("RPS_ERROR:"));
  const detail =
    errorLine?.slice("RPS_ERROR:".length).trim() ||
    result.errorMessage ||
    result.stderr.trim().split(/\r?\n/).filter(Boolean).at(-1) ||
    "Script không trả về kết quả nhận diện";
  return { type: "error", detail };
}

export function registerRpsToolsPlugin(): void {
  pluginRegistry.register({
    name: "rps-game",
    displayName: "Rock Paper Scissors Game (Local CV)",
    version: "3.1.0",
    type: "llm-tools",
    description:
      "Plays Rock Paper Scissors using the shared camera stream and local Mediapipe.",
    activate: () => ({
      getTools: (): LLMTool[] => [
        {
          type: "function",
          function: {
            name: "playRockPaperScissors",
            description:
              "Đấu oẳn tù tì một vòng bằng camera và đọc kết quả. Với game tương tác hiển thị trên web, dùng handArcade action=start game=rps thay cho công cụ này. Tool sẽ bật camera lên màn hình để phân tích cử chỉ tay người dùng và chốt kết quả tự động. Bạn phải chọn trước 'kéo', 'búa', hoặc 'bao' trong tham số.",
            parameters: {
              type: "object",
              properties: {
                ai_choice: {
                  type: "string",
                  enum: [...VALID_CHOICES],
                  description: "Lựa chọn của AI (phải quyết định TRƯỚC khi mở camera)",
                },
              },
              required: ["ai_choice"],
            },
          },
          func: async (params: any) => {
            const aiChoice = `${params.ai_choice || ""}`.toLowerCase();
            if (!isRpsChoice(aiChoice)) {
              return `${ToolReturnTag.Error} ai_choice phải là 'kéo', 'búa', hoặc 'bao'.`;
            }

            const snapshotPath = path.join(cameraDir, `rps_${Date.now()}.jpg`);
            const sourceFramePath = path.join(cameraFeedDir, "web_live.jpg");
            const rpsFramePath = path.join(cameraFeedDir, "rps_live.jpg");
            const scriptPath = path.resolve(__dirname, "../../../python/rps_detect.py");

            try {
              fs.unlinkSync(rpsFramePath);
            } catch (error: any) {
              if (error?.code !== "ENOENT") {
                console.warn("[RPS] Không thể xóa frame cũ:", error?.message || error);
              }
            }

            await display({
              camera_mode: true,
              camera_frame_path: rpsFramePath,
              text: "🔍 Đang quét bàn tay... Giữ nguyên cử chỉ trong 3 giây.",
              emoji: "🎮",
            });

            console.log("[RPS] Bắt đầu nhận diện từ camera stream dùng chung...");
            let processResult: RpsProcessResult;
            try {
              processResult = await runDetector(
                scriptPath,
                sourceFramePath,
                rpsFramePath,
                snapshotPath,
              );
            } finally {
              await display({ camera_mode: false, camera_frame_path: "" });
            }

            if (processResult.stderr.trim()) {
              console.warn("[RPS] Python stderr:", processResult.stderr.trim());
            }

            const detected = parseDetectorResult(processResult);
            if (detected.type === "timeout") {
              await display({ text: "Hết giờ! Không thấy cử chỉ.", emoji: "⏱️" });
              return `${ToolReturnTag.Error} Hết thời gian 30 giây nhưng không phát hiện cử chỉ tay đủ ổn định. Hãy nhắc người dùng đưa bàn tay vào giữa khung hình và giữ nguyên trong 3 giây.`;
            }
            if (detected.type === "error") {
              console.error("[RPS] Python script lỗi:", detected.detail);
              await display({ text: "Không thể quét cử chỉ tay.", emoji: "⚠️" });
              return `${ToolReturnTag.Error} Script nhận diện gặp lỗi: ${detected.detail.slice(0, 180)}`;
            }

            const userChoice = detected.choice;
            console.log(`[RPS] Phát hiện cử chỉ người dùng: ${userChoice}`);

            if (fs.existsSync(snapshotPath)) {
              setLatestCapturedImg(snapshotPath);
              setPendingCapturedImgForChat(snapshotPath);
            }

            let result: string;
            if (aiChoice === userChoice) {
              result = "Hòa!";
            } else if (
              (aiChoice === "kéo" && userChoice === "bao") ||
              (aiChoice === "búa" && userChoice === "kéo") ||
              (aiChoice === "bao" && userChoice === "búa")
            ) {
              result = "AI thắng!";
            } else {
              result = "Người dùng thắng!";
            }

            const emoji =
              result === "AI thắng!" ? "😎" : result === "Người dùng thắng!" ? "😭" : "🤝";
            await display({
              text: `${result} AI: ${aiChoice} | Bạn: ${userChoice}`,
              emoji,
            });

            return (
              `KẾT QUẢ OẲN TÙ TÌ:\n` +
              `- AI chọn: ${aiChoice}\n` +
              `- Người dùng chọn: ${userChoice}\n` +
              `→ ${result}\n\n` +
              `Hãy thông báo kết quả thật vui vẻ và có cảm xúc! ` +
              `(Nhận diện hoàn toàn local bằng Mediapipe, không tốn API nào.)`
            );
          },
        },
      ],
    }),
  });
}
