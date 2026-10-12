import { VisionServer, LLMTool, ToolReturnTag } from "../type";
import dotenv from "dotenv";
import { showLatestCapturedImg, setLatestCapturedImg } from "../utils/image";
import { pluginRegistry } from "../plugin";
import { captureImageDirectly } from "../utils/camera";
import { display } from "../device/display";

dotenv.config();

const visionServer: VisionServer = (
  process.env.VISION_SERVER || ""
).toLowerCase() as VisionServer;
const enableCamera = process.env.ENABLE_CAMERA === "true";

export const getVisionTool = (): LLMTool | null => {
  if (!visionServer) return null;

  const visionTools: LLMTool[] = [];
  try {
    const provider = pluginRegistry.activatePluginSync<"vision">(
      "vision",
      visionServer,
    );
    provider.addVisionTools(visionTools);
  } catch (e: any) {
    console.warn(e.message);
  }

  return visionTools.find((tool) => tool.function.name === "describeImage") || null;
};

const visionTools: LLMTool[] = [];

if (enableCamera) {
  visionTools.push({
    type: "function",
    function: {
      name: "showCapturedImage",
      description: "Show the latest captured image",
      parameters: {},
    },
    func: async () => {
      const result = showLatestCapturedImg();
      return result
        ? `${ToolReturnTag.Success} Ready to show.`
        : `${ToolReturnTag.Error} No captured image to display.`;
    },
  });
}

if (visionServer) {
  // Tool 1: Nhìn qua camera và nhận diện đồ vật theo yêu cầu của người dùng
  visionTools.push({
    type: "function",
    function: {
      name: "lookAtCameraAndDescribe",
      description:
        "Chụp ảnh từ camera ngay lập tức để nhìn, quan sát, tìm kiếm hoặc nhận diện đồ vật, con người, cử chỉ trước mặt bạn. Gọi tool này bất cứ khi nào người dùng yêu cầu 'nhìn xem đây là gì', 'trước mặt bạn có gì', 'nhận diện đồ vật', 'xem đồ vật này tên là gì', v.v.",
      parameters: {
        type: "object",
        properties: {
          prompt: {
            type: "string",
            description:
              "Câu hỏi hoặc yêu cầu cần nhận diện qua hình ảnh camera, ví dụ: 'Đây là đồ vật gì?', 'Hãy miêu tả chi tiết những gì bạn thấy trước camera'",
          },
        },
        required: ["prompt"],
      },
    },
    func: async (params) => {
      display({ text: "📸 Đang nhìn...", emoji: "👀" });
      const imgPath = await captureImageDirectly();
      if (!imgPath) {
        return `${ToolReturnTag.Error} Không thể chụp ảnh từ camera (rpicam-still lỗi).`;
      }
      setLatestCapturedImg(imgPath);
      showLatestCapturedImg();

      display({ text: "🤔 Đang quan sát...", emoji: "🔍", image: imgPath });

      const tool = getVisionTool();
      if (!tool) return `${ToolReturnTag.Error} Vision server không khả dụng.`;
      return tool.func({ ...params, imagePath: imgPath });
    },
  });

  // Tool 2: Mô tả ảnh đã chụp hoặc tự động chụp nếu chưa có ảnh
  visionTools.push({
    type: "function",
    function: {
      name: "describeImage",
      description:
        "Use this tool when user wants to analyze and interpret an image with the help of vision model, the tool will get the latest showed image byitself and answer questions about the image.",
      parameters: {
        type: "object",
        properties: {
          prompt: {
            type: "string",
            description:
              "The query or prompt to help with interpreting the image, e.g., 'What is in this image?'",
          },
        },
        required: ["prompt"],
      },
    },
    func: async (params) => {
      const tool = getVisionTool();
      if (!tool) return `${ToolReturnTag.Error} Vision is not available.`;
      const res = await tool.func(params);
      if (res && res.includes("No image is found")) {
        // Tự động chụp nếu chưa có ảnh
        const imgPath = await captureImageDirectly();
        if (imgPath) {
          setLatestCapturedImg(imgPath);
          showLatestCapturedImg();
          return tool.func({ ...params, imagePath: imgPath });
        }
      }
      return res;
    },
  });
}

export const addVisionTools = (tools: LLMTool[]) => {
  console.log(`Vision tools added: ${visionTools.map((t) => t.function.name).join(", ")}`);
  tools.push(...visionTools);
};
