import { display } from "../../device/display";
import { robotNavigationService } from "../../device/robot-navigation";
import { LLMTool, ToolReturnTag } from "../../type";
import { pluginRegistry } from "../registry";

const success = (message: string, value?: unknown): string =>
  `${ToolReturnTag.Success} ${message}${
    value === undefined ? "" : `\n${JSON.stringify(value, null, 2)}`
  }`;

const failure = (error: unknown): string =>
  `${ToolReturnTag.Error} ${
    error instanceof Error ? error.message : String(error)
  }`;

export function registerRobotNavigationToolsPlugin(): void {
  if ((process.env.ROBOT_NAV_ENABLED || "false").toLowerCase() !== "true") {
    console.log("[LLM-Tools] Skip robot-navigation plugin: ROBOT_NAV_ENABLED is not true.");
    return;
  }

  pluginRegistry.register({
    name: "robot-navigation",
    displayName: "Robot Mapping and Navigation",
    version: "1.0.0",
    type: "llm-tools",
    description:
      "Builds a persistent topological map and navigates to saved robot locations.",
    activate: () => ({
      getTools: (): LLMTool[] => [
        {
          type: "function",
          function: {
            name: "startRobotMapping",
            description:
              "Bắt đầu cho xe khám phá và ghi bản đồ. Gọi khi người dùng yêu cầu lập map, khám phá nhà hoặc bắt đầu ghi đường đi. Motor vật lý chỉ chạy nếu ROBOT_MOTOR_ENABLED=true; mặc định là mô phỏng an toàn.",
            parameters: {
              type: "object",
              properties: {
                reset: {
                  type: "boolean",
                  description: "Xóa map cũ và tạo map mới nếu người dùng yêu cầu rõ ràng.",
                },
                autonomous: {
                  type: "boolean",
                  description: "Cho phép tự khám phá; false chỉ ghi vị trí hiện tại.",
                },
              },
              required: [],
            },
          },
          func: async (params: any) => {
            try {
              const result = await robotNavigationService.startMapping(
                params?.reset === true,
                params?.autonomous !== false,
              );
              await display({
                status: "mapping",
                emoji: "🗺️",
                text: result.status?.simulation
                  ? "Đang lập bản đồ ở chế độ mô phỏng."
                  : "Xe đang khám phá và lập bản đồ.",
                RGB: "#00aaff",
              });
              return success("Đã bắt đầu lập bản đồ.", result.status);
            } catch (error) {
              return failure(error);
            }
          },
        },
        {
          type: "function",
          function: {
            name: "stopRobot",
            description:
              "Dừng xe ngay và kết thúc quá trình lập bản đồ hoặc di chuyển.",
            parameters: { type: "object", properties: {} },
          },
          func: async () => {
            try {
              const status = await robotNavigationService.stop();
              await display({
                status: "idle",
                emoji: "🛑",
                text: "Xe đã dừng.",
                RGB: "#cc3300",
              });
              return success("Xe đã dừng và map đã được lưu.", status);
            } catch (error) {
              return failure(error);
            }
          },
        },
        {
          type: "function",
          function: {
            name: "saveRobotLocation",
            description:
              "Đặt tên cho vị trí hiện tại của xe để sau này có thể yêu cầu xe quay lại.",
            parameters: {
              type: "object",
              properties: {
                name: {
                  type: "string",
                  description: "Tên dễ nhớ, ví dụ phòng khách, cửa bếp, bàn làm việc.",
                },
              },
              required: ["name"],
            },
          },
          func: async (params: any) => {
            try {
              const node = await robotNavigationService.saveLocation(
                String(params?.name || ""),
              );
              return success(`Đã lưu vị trí '${node.name}'.`, node);
            } catch (error) {
              return failure(error);
            }
          },
        },
        {
          type: "function",
          function: {
            name: "goToRobotLocation",
            description:
              "Điều khiển xe đi tới một điểm đã lưu trên map. Chỉ gọi khi người dùng nêu tên hoặc ID điểm đến rõ ràng.",
            parameters: {
              type: "object",
              properties: {
                destination: {
                  type: "string",
                  description: "Tên hoặc ID của điểm trên map.",
                },
              },
              required: ["destination"],
            },
          },
          func: async (params: any) => {
            try {
              const result = await robotNavigationService.goTo(
                String(params?.destination || ""),
              );
              await display({
                status: "navigating",
                emoji: "🚗",
                text: `Đang đi tới ${result.destination?.name || result.destination?.id}.`,
                RGB: "#00aaff",
              });
              return success("Đã bắt đầu di chuyển tới điểm đích.", {
                destination: result.destination,
                route: result.route,
                simulation: result.status?.simulation,
              });
            } catch (error) {
              return failure(error);
            }
          },
        },
        {
          type: "function",
          function: {
            name: "listRobotLocations",
            description:
              "Liệt kê các vị trí đã đặt tên và trạng thái hiện tại của xe.",
            parameters: { type: "object", properties: {} },
          },
          func: async () => {
            try {
              const [map, status] = await Promise.all([
                robotNavigationService.getMap(),
                robotNavigationService.getStatus(),
              ]);
              const locations = (map.nodes || [])
                .filter((node: any) => node.name)
                .map((node: any) => ({
                  id: node.id,
                  name: node.name,
                  x: node.x,
                  y: node.y,
                }));
              return success("Các vị trí đã lưu.", { status, locations });
            } catch (error) {
              return failure(error);
            }
          },
        },
      ],
    }),
  });
}
