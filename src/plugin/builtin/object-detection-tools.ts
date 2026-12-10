import * as fs from "fs";
import * as path from "path";
import { Socket } from "net";

import { openai } from "../../cloud-api/openai/openai";
import { display } from "../../device/display";
import { LLMTool, ToolReturnTag } from "../../type";
import { cameraDir, cameraFeedDir } from "../../utils/dir";
import { getImageMimeType, setLatestCapturedImg } from "../../utils/image";
import { pluginRegistry } from "../registry";

const OBJECT_DETECTION_MODEL =
  process.env.OPENAI_OBJECT_DETECTION_MODEL || "gpt-4o-mini";
const CAMERA_DAEMON_HOST =
  process.env.WHISPLAY_CAMERA_DAEMON_HOST || "127.0.0.1";
const CAMERA_DAEMON_PORT = Number.parseInt(
  process.env.WHISPLAY_CAMERA_DAEMON_PORT || "18765",
  10,
);

type CameraDaemonResponse = {
  ok?: boolean;
  error?: string;
  path?: string;
};

const sleep = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

function cameraDaemonRequest(
  command: string,
  payload: Record<string, unknown> = {},
  timeoutMs = 5000,
): Promise<CameraDaemonResponse> {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    let responseBuffer = "";
    let settled = false;

    const finish = (
      error?: Error,
      response?: CameraDaemonResponse,
    ) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve(response || {});
    };

    socket.setTimeout(timeoutMs);
    socket.once("timeout", () =>
      finish(new Error(`Camera daemon timeout after ${timeoutMs}ms`)),
    );
    socket.once("error", (error) => finish(error));
    socket.on("data", (chunk: Buffer) => {
      responseBuffer += chunk.toString("utf8");
      const newlineIndex = responseBuffer.indexOf("\n");
      if (newlineIndex < 0) return;

      try {
        const response = JSON.parse(
          responseBuffer.slice(0, newlineIndex),
        ) as CameraDaemonResponse;
        finish(undefined, response);
      } catch (error: any) {
        finish(new Error(`Camera daemon returned invalid JSON: ${error.message}`));
      }
    });
    socket.once("close", () => {
      if (!settled) finish(new Error("Camera daemon closed without a response"));
    });
    socket.connect(CAMERA_DAEMON_PORT, CAMERA_DAEMON_HOST, () => {
      socket.write(`${JSON.stringify({ cmd: command, ...payload })}\n`);
    });
  });
}

async function captureAfterCountdown(snapshotPath: string): Promise<void> {
  const liveFramePath = path.join(cameraFeedDir, "web_live.jpg");
  let streamStarted = false;

  try {
    const startResponse = await cameraDaemonRequest("start_stream");
    if (!startResponse.ok) {
      throw new Error(startResponse.error || "Không thể bật camera stream");
    }
    streamStarted = true;

    await display({
      camera_mode: true,
      camera_frame_path: liveFramePath,
      status: "thinking",
      emoji: "📷",
      text: "Đang xác định khung hình... Chụp sau 3 giây.",
      RGB: "#ffb000",
    });

    for (let remaining = 3; remaining >= 1; remaining -= 1) {
      await display({
        text: `Giữ đồ vật trong khung hình... ${remaining}`,
        emoji: remaining === 1 ? "📸" : "📷",
      });
      await sleep(1000);
    }

    await display({ text: "Đang chụp ảnh...", emoji: "📸" });
    const captureResponse = await cameraDaemonRequest(
      "capture",
      { path: snapshotPath },
      10000,
    );
    if (!captureResponse.ok) {
      throw new Error(captureResponse.error || "Camera không chụp được ảnh");
    }
    if (!fs.existsSync(snapshotPath) || fs.statSync(snapshotPath).size < 1024) {
      throw new Error("Ảnh chụp không hợp lệ hoặc quá nhỏ");
    }
  } finally {
    await display({
      camera_mode: false,
      camera_frame_path: "",
      text: "Đã chụp. Đang nhận diện đồ vật...",
      emoji: "🔎",
    });
    if (streamStarted) {
      try {
        await cameraDaemonRequest("stop_stream", {}, 2000);
      } catch (error: any) {
        console.warn(
          "[ObjectDetection] Không thể dừng camera stream:",
          error?.message || error,
        );
      }
    }
  }
}

async function identifyObjects(
  imagePath: string,
  userRequest: string,
): Promise<string> {
  if (!openai) {
    throw new Error("OPENAI_API_KEY chưa được cấu hình");
  }

  const imageBase64 = fs.readFileSync(imagePath, "base64");
  const mimeType = getImageMimeType(imagePath);
  const requestDetail = userRequest.trim()
    ? `Yêu cầu bổ sung của người dùng: ${userRequest.trim()}`
    : "Hãy nhận diện mọi đồ vật nhìn thấy rõ trong ảnh.";

  const response = await openai.chat.completions.create({
    model: OBJECT_DETECTION_MODEL,
    messages: [
      {
        role: "user",
        content: [
          {
            type: "text",
            text:
              "Bạn là hệ thống nhận diện đồ vật bằng hình ảnh. " +
              "Hãy trả lời bằng tiếng Việt, ngắn gọn nhưng cụ thể. " +
              "Liệt kê các đồ vật nhìn thấy rõ, vị trí tương đối của chúng trong ảnh " +
              "và đặc điểm hữu ích để phân biệt. Không đoán vật bị khuất hoặc quá mờ. " +
              requestDetail,
          },
          {
            type: "image_url",
            image_url: {
              url: `data:${mimeType};base64,${imageBase64}`,
              detail: "high",
            },
          },
        ],
      },
    ],
    max_tokens: 500,
  });

  const result = response.choices[0]?.message?.content?.trim();
  if (!result) {
    throw new Error("Model không trả về kết quả nhận diện");
  }
  return result;
}

export function registerObjectDetectionToolsPlugin(): void {
  pluginRegistry.register({
    name: "object-detection",
    displayName: "Camera Object Detection (OpenAI)",
    version: "1.0.0",
    type: "llm-tools",
    description:
      "Waits three seconds, captures a camera image, and identifies objects with gpt-4o-mini.",
    activate: () => ({
      getTools: (): LLMTool[] => [
        {
          type: "function",
          function: {
            name: "detectObjectsWithCamera",
            description:
              "BẮT BUỘC gọi tool này khi người dùng yêu cầu nhìn camera, nhận diện đồ vật/vật thể, hỏi trước mặt có gì hoặc muốn biết vật đang đưa trước camera là gì. Tool tự bật camera, đếm ngược 3 giây, chụp ảnh và dùng gpt-4o-mini để nhận diện. Không yêu cầu người dùng tự chụp ảnh trước.",
            parameters: {
              type: "object",
              properties: {
                request: {
                  type: "string",
                  description:
                    "Chi tiết người dùng muốn nhận diện hoặc câu hỏi về đồ vật; để trống nếu chỉ cần liệt kê đồ vật.",
                },
              },
              required: [],
            },
          },
          func: async (params: any) => {
            const snapshotPath = path.join(
              cameraDir,
              `object_detection_${Date.now()}.jpg`,
            );

            try {
              console.log(
                `[ObjectDetection] Chuẩn bị chụp ảnh bằng camera, model=${OBJECT_DETECTION_MODEL}`,
              );
              await captureAfterCountdown(snapshotPath);
              setLatestCapturedImg(snapshotPath);

              const result = await identifyObjects(
                snapshotPath,
                `${params?.request || ""}`,
              );
              await display({
                text: "Nhận diện đồ vật hoàn tất.",
                emoji: "✅",
                RGB: "#00aa55",
              });

              return (
                `${ToolReturnTag.Success} KẾT QUẢ NHẬN DIỆN TỪ ${OBJECT_DETECTION_MODEL}:\n` +
                `${result}\n\nHãy trả lời lại người dùng bằng tiếng Việt dựa đúng trên kết quả này.`
              );
            } catch (error: any) {
              const message = error?.message || `${error}`;
              console.error("[ObjectDetection] Lỗi:", error);
              await display({
                camera_mode: false,
                camera_frame_path: "",
                text: "Không thể nhận diện đồ vật.",
                emoji: "⚠️",
                RGB: "#cc3300",
              });
              return `${ToolReturnTag.Error} Không thể nhận diện đồ vật: ${message}`;
            }
          },
        },
      ],
    }),
  });
}
