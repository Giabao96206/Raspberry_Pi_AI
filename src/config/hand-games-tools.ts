import { LLMTool, ToolReturnTag } from "../type";
import { handGames, handGamesService } from "../device/hand-games";

export function addHandGamesTools(tools: LLMTool[]): void {
  tools.push({ type: "function", function: {
    name: "handArcade",
    description: "Game giải trí tương tác bằng tay qua CAMERA PI, hiển thị ngay trên WEB CHATBOT. Khi người dùng hỏi có game gì, gợi ý trò chơi, muốn chơi game camera: gọi action=list rồi giới thiệu các trò thật. Khi họ chọn trò hoặc nói chơi trò đó theo ngữ cảnh: gọi start với game tương ứng, không yêu cầu người dùng chạy terminal. Game tự mở trên trang web đang chat, người dùng điều khiển bằng tay trước camera Pi. Dùng stop khi họ muốn thoát; status để kiểm tra. Ưu tiên công cụ này cho game web kể cả oẳn tù tì. Không nói đã mở nếu tool lỗi.",
    parameters: { type: "object", properties: {
      action: { type: "string", description: "Liệt kê, mở, đóng hoặc kiểm tra game", enum: ["list", "start", "stop", "status"] },
      game: { type: "string", description: "Mã trò được người dùng chọn, bắt buộc với start", enum: handGames.map(item => item.id) },
    }, required: ["action"] },
  }, func: async (params: any) => {
    try {
      if (params?.action === "list") return JSON.stringify({ games: handGames, camera: "Camera gắn trên Pi", url: "/hand-games/" });
      if (params?.action === "status") return JSON.stringify(await handGamesService.status());
      if (params?.action === "stop") { await handGamesService.stop(); return `${ToolReturnTag.Success} Đã đóng game.`; }
      if (params?.action !== "start") throw new Error("Thao tác game không hợp lệ");
      if (process.env.WHISPLAY_WEB_ENABLED !== "true") throw new Error("Cần bật WHISPLAY_WEB_ENABLED để hiển thị game trên web chatbot.");
      return `${ToolReturnTag.Success} ${JSON.stringify(await handGamesService.start(params.game))}`;
    } catch (error) { return `${ToolReturnTag.Error} ${error instanceof Error ? error.message : error}`; }
  } });
}
