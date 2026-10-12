import { LLMTool, ToolReturnTag } from "../../type";
import { display } from "../../device/display";
import { setLatestCapturedImg, setPendingCapturedImgForChat, showLatestCapturedImg } from "../../utils/image";
import { cameraDir, cameraFeedDir } from "../../utils/dir";
import * as path from "path";
import * as fs from "fs";
import { exec } from "child_process";
import { pluginRegistry } from "../registry";

export function registerRpsToolsPlugin(): void {
  pluginRegistry.register({
    name: "rps-game",
    displayName: "Rock Paper Scissors Game (Local CV)",
    version: "3.0.0",
    type: "llm-tools",
    description: "Plays Rock Paper Scissors using live camera + local OpenCV/Mediapipe (no API quota).",
    activate: () => {
      return {
        getTools: () => {
          return [
            {
              type: "function",
              function: {
                name: "playRockPaperScissors",
                description: "BẮT BUỘC GỌI TOOL NÀY KHI NGƯỜI DÙNG MUỐN CHƠI OẲN TÙ TÌ (KÉO BÚA BAO). Tuyệt đối không tự trả lời bằng văn bản thay cho tool. Tool sẽ bật camera lên màn hình để phân tích cử chỉ tay người dùng và chốt kết quả tự động. Bạn phải chọn trước 'kéo', 'búa', hoặc 'bao' trong tham số.",
                parameters: {
                  type: "object",
                  properties: {
                    ai_choice: {
                      type: "string",
                      enum: ["kéo", "búa", "bao"],
                      description: "Lựa chọn của AI (phải quyết định TRƯỚC khi mở camera)",
                    },
                  },
                  required: ["ai_choice"],
                },
              },
              func: async (params: any) => {
                const aiChoice = params.ai_choice;
                if (!["kéo", "búa", "bao"].includes(aiChoice)) {
                  return `${ToolReturnTag.Error} ai_choice phải là 'kéo', 'búa', hoặc 'bao'.`;
                }

                const snapshotPath = path.join(cameraDir, `rps_${Date.now()}.jpg`);
                const scriptPath = path.resolve(__dirname, "../../../python/rps_detect.py");

                // Bật live stream mode: Web Display sẽ poll /camera mỗi 200ms
                display({
                  camera_mode: true,
                  text: `✊ AI đã chọn (bí mật!). Giơ tay của bạn vào camera...`,
                  emoji: "🎮",
                });

                console.log("[RPS] Khởi động rps_detect.py với live stream...");

                let pythonResult = "";
                try {
                  // Dọn dẹp các process đang chiếm camera trước khi chạy
                  await new Promise((r) => exec(`pkill -f "rps_detect.py" ; pkill -f "rpicam-vid" ; pkill -f "camera.py"`, () => r(null)));
                  
                  pythonResult = await new Promise<string>((resolve) => {
                    exec(
                      `python3 "${scriptPath}" --snapshot_out "${snapshotPath}" --timeout 30`,
                      { timeout: 40000 },
                      (error, stdout, stderr) => {
                        if (error) {
                          console.error("[RPS] Python error:", stderr || error.message);
                          resolve("ERROR:" + (stderr || error.message).slice(0, 200));
                        } else {
                          resolve(stdout.trim());
                        }
                      }
                    );
                  });
                } finally {
                  // Tắt camera mode khi Python thoát (dù thành công hay lỗi)
                  display({ camera_mode: false });
                }

                // Phân tích kết quả từ stdout của Python
                const lines = pythonResult.split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("[RPS]"));
                const lastLine = lines[lines.length - 1] || "";

                if (lastLine === "TIMEOUT") {
                  display({ text: "Hết giờ! Không thấy cử chỉ.", emoji: "⏱️" });
                  return `${ToolReturnTag.Error} Hết thời gian 30 giây nhưng không phát hiện cử chỉ tay nào đủ lâu (cần giữ trong 3 giây). Hãy nhắc người dùng giơ tay rõ ràng trước camera và thử lại!`;
                }

                if (lastLine.startsWith("ERROR:") || lastLine === "ERROR") {
                  const detail = lastLine.startsWith("ERROR:") ? lastLine.slice(6) : "Không rõ";
                  console.error("[RPS] Python script lỗi:", detail);
                  return `${ToolReturnTag.Error} Script nhận diện gặp lỗi: ${detail.slice(0, 150)}`;
                }

                const userChoice = lastLine.toLowerCase();
                if (!["kéo", "búa", "bao"].includes(userChoice)) {
                  return `${ToolReturnTag.Error} Kết quả không hợp lệ từ script: "${userChoice}"`;
                }

                console.log(`[RPS] Phát hiện cử chỉ người dùng: ${userChoice}`);

                // Lưu snapshot để ghi nhớ nhưng không hiện lên màn hình
                // (tránh xung đột với việc tắt camera_mode)
                if (fs.existsSync(snapshotPath)) {
                  setLatestCapturedImg(snapshotPath);
                  setPendingCapturedImgForChat(snapshotPath);
                }

                // Tính thắng thua
                let result = "";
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

                const emojiRes = result === "AI thắng!" ? "😎" : result === "Người dùng thắng!" ? "😭" : "🤝";
                display({
                  text: `${result} AI: ${aiChoice} | Bạn: ${userChoice}`,
                  emoji: emojiRes,
                });

                return (
                  `KẾT QUẢ OẲN TÙ TÌ:\n` +
                  `- AI chọn: ${aiChoice}\n` +
                  `- Người dùng chọn: ${userChoice}\n` +
                  `→ ${result}\n\n` +
                  `Hãy thông báo kết quả thật vui vẻ và có cảm xúc! ` +
                  `(Nhận diện hoàn toàn local bằng OpenCV+Mediapipe, không tốn API nào.)`
                );
              },
            },
          ];
        },
      };
    },
  });
}
