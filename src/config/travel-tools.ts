import { LLMTool, ToolReturnTag } from "../type";
import { openTravelMap, travelPlanner } from "../maps/travel";
import { webDisplayIsPrivate } from "../device/web-auth";

export function addTravelTools(tools: LLMTool[]): void {
  tools.push({ type: "function", function: {
    name: "travelMap",
    description: "Mở BẢN ĐỒ ĐƯỜNG ĐI XE MÁY cho người dùng trên web VIRA, tìm địa điểm và so sánh tiền xăng A→B miễn phí bằng OpenStreetMap/Photon/Valhalla. Không liên quan điều khiển robot. action=open mở bản đồ; search tìm một tên địa điểm (thêm thành phố); plan lập tuyến với from/to là tên hoặc 'vĩ độ, kinh độ'. Nếu trả needs_selection, hỏi người dùng chọn đúng địa điểm, KHÔNG tự chọn giữa nhiều kết quả hay tự bịa tọa độ. Dùng tọa độ chính xác từ search sau khi xác định địa điểm. Mặc định xe máy phổ thông, 2 lít/100km, giá GIẢ ĐỊNH 25000 đ/lít; thay bằng số người dùng cung cấp. Chỉ gọi là tiền xăng thấp nhất TRONG CÁC TUYẾN TÌM ĐƯỢC theo giả định, phí đường/phà/gửi xe chưa biết; không hứa rẻ nhất tuyệt đối hay dữ liệu giao thông trực tiếp. Không nói bản đồ đã hiện trên màn hình nếu web không mở. Khi chỉ được 1 tuyến, nói rõ chỉ có 1 tuyến để tham khảo.",
    parameters: { type: "object", properties: {
      action: { type: "string", description: "Thao tác bản đồ", enum: ["open", "search", "plan"] },
      query: { type: "string", description: "Tên địa điểm cần search, kèm thành phố để dễ phân biệt" },
      from: { type: "string", description: "Điểm A: tên hoặc vĩ độ, kinh độ chính xác (không bịa)" },
      to: { type: "string", description: "Điểm B: tên hoặc vĩ độ, kinh độ chính xác (không bịa)" },
      litresPer100Km: { type: "number", description: "Mức tiêu hao xe máy lít/100km, mặc định giả định 2" },
      fuelPriceVnd: { type: "number", description: "Giá xăng đ/lít do người dùng cung cấp, mặc định giả định 25000; không phải giá hiện hành" },
    }, required: ["action"] },
  }, func: async (params: any) => {
    try {
      if (process.env.TRAVEL_MAP_ENABLED === "false" || !webDisplayIsPrivate()) throw new Error("Bản đồ cần được bật và web phải có mật khẩu hoặc dùng localhost.");
      if (process.env.WHISPLAY_WEB_ENABLED !== "true") throw new Error("Cần bật WHISPLAY_WEB_ENABLED để hiển thị bản đồ.");
      if (params?.action === "open") return `${ToolReturnTag.Success} ${JSON.stringify({ url: openTravelMap(), message: "Đã gửi yêu cầu mở bản đồ đến các trang web VIRA đang kết nối." })}`;
      if (params?.action === "search") return JSON.stringify({ places: await travelPlanner.search(params.query) });
      if (params?.action !== "plan") throw new Error("Thao tác bản đồ không hợp lệ.");
      const from = await travelPlanner.search(params.from), to = await travelPlanner.search(params.to);
      if (from.length !== 1 || to.length !== 1) return JSON.stringify({ needs_selection: true, from, to, message: "Hãy chọn địa điểm hoặc thêm thành phố; chưa tính tuyến.", url: openTravelMap({ from: params.from, to: params.to }) });
      const plan = await travelPlanner.plan({ ...params, from: from[0], to: to[0] });
      return `${ToolReturnTag.Success} ${JSON.stringify({ url: openTravelMap({ id: plan.id }), vehicle: plan.vehicle, from: plan.from, to: plan.to, litresPer100Km: plan.litresPer100Km, fuelPriceVnd: plan.fuelPriceVnd, routes: plan.routes.map(({ coordinates, ...r }) => r), notes: plan.notes })}`;
    } catch (error) { return `${ToolReturnTag.Error} ${error instanceof Error ? error.message : "Chưa lập được lộ trình."}`; }
  } });
}
