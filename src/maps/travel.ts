import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { proxyFetch } from "../cloud-api/proxy-fetch";

export type Place = { lat: number; lon: number; label: string };
export type TravelRoute = {
  km: number; seconds: number; fuelLitres: number; fuelCostVnd: number;
  hasToll: boolean | null; hasFerry: boolean | null;
  coordinates: number[][]; roads: string[];
};
export type TravelPlan = {
  id: string; createdAt: string; from: Place; to: Place;
  litresPer100Km: number; fuelPriceVnd: number; routes: TravelRoute[];
  vehicle: "motor_scooter"; notes: string[];
};
export class TravelError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}
export const travelNotes = [
  "So sánh tiền xăng giữa các tuyến tìm được, chưa phải tổng chi phí thấp nhất trên mọi tuyến.",
  "Giá xăng và mức tiêu hao là giả định có thể chỉnh; chưa gồm phí đường, phà, gửi xe và giao thông thực tế.",
  "Tuyến xe máy phổ thông theo dữ liệu OpenStreetMap. Quan sát biển báo thực tế; dữ liệu có thể thiếu hoặc cũ.",
];

const events = new EventEmitter();
export function onTravelMap(listener: (url: string) => void): () => void {
  events.on("open", listener); return () => { events.off("open", listener); };
}
export function openTravelMap(query: { id?: string; from?: string; to?: string } = {}): string {
  const url = "/trip-map.html" + (Object.keys(query).length ? "?" + new URLSearchParams(query as Record<string, string>) : "");
  events.emit("open", url); return url;
}

function finite(value: unknown, min: number, max: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new TravelError(`${name} không hợp lệ (${min}–${max}).`);
  return value;
}
export function place(value: any): Place {
  return { lat: finite(value?.lat, -85, 85, "Vĩ độ"), lon: finite(value?.lon, -180, 180, "Kinh độ"),
    label: typeof value?.label === "string" ? value.label.slice(0, 250) : `${value?.lat}, ${value?.lon}` };
}

/** Valhalla native shapes use polyline with six decimal digits. Reject malformed shapes. */
export function decodeShape(encoded: string): number[][] {
  if (typeof encoded !== "string" || !encoded || encoded.length > 800000) throw new TravelError("Dữ liệu tuyến không hợp lệ.", 502);
  let offset = 0, lat = 0, lon = 0;
  const points: number[][] = [];
  function delta(): number {
    let result = 0, shift = 0, char: number;
    do {
      if (offset >= encoded.length || shift > 30) throw new TravelError("Dữ liệu hình tuyến bị lỗi.", 502);
      char = encoded.charCodeAt(offset++) - 63;
      if (char < 0 || char > 63) throw new TravelError("Dữ liệu hình tuyến bị lỗi.", 502);
      result += (char & 31) * 2 ** shift; shift += 5;
    } while (char >= 32);
    return result % 2 ? -(Math.floor(result / 2) + 1) : result / 2;
  }
  while (offset < encoded.length) {
    lat += delta(); lon += delta();
    const p = place({ lat: lat / 1e6, lon: lon / 1e6 });
    points.push([p.lon, p.lat]);
    if (points.length > 100000) throw new TravelError("Tuyến quá dài để hiển thị.", 502);
  }
  if (points.length < 2) throw new TravelError("Tuyến không có đủ điểm.", 502);
  return points;
}

type Cached = { expires: number; value: any };
export class TravelPlanner {
  private cache = new Map<string, Cached>();
  private pending = new Map<string, Promise<any>>();
  private nextRequest = new Map<string, number>();
  private plans = new Map<string, TravelPlan>();
  constructor(private fetcher: typeof fetch = proxyFetch, private intervalMs = 1100) {}

  private async json(url: URL, payload?: unknown): Promise<any> {
    // Endpoints come only from owner configuration, never from a request URL.
    const key = url.href + JSON.stringify(payload || "");
    const old = this.cache.get(key);
    if (old && old.expires > Date.now()) return old.value;
    const pending = this.pending.get(key); if (pending) return pending;
    if (this.pending.size >= 6) throw new TravelError("Đang có nhiều yêu cầu bản đồ. Hãy thử lại sau.", 429);
    const work = (async () => {
      const start = Math.max(Date.now(), this.nextRequest.get(url.origin) || 0);
      this.nextRequest.set(url.origin, start + this.intervalMs);
      if (start > Date.now()) await new Promise(resolve => setTimeout(resolve, start - Date.now()));
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 20000);
      try {
        const response = await this.fetcher(url, {
          method: payload ? "POST" : "GET", redirect: "error", signal: controller.signal,
          headers: { "User-Agent": "VIRA-Pi-TravelPlanner/1.0", Accept: "application/json", ...(payload ? { "Content-Type": "application/json" } : {}) },
          ...(payload ? { body: JSON.stringify(payload) } : {}),
        });
        if (!response.ok) throw new TravelError(`Dịch vụ bản đồ trả HTTP ${response.status}. Hãy thử lại sau hoặc chọn điểm gần đường hơn.`, 502);
        if (!response.headers.get("content-type")?.includes("json")) throw new TravelError("Dịch vụ bản đồ không trả dữ liệu JSON.", 502);
        let size = 0;
        const chunks: Uint8Array[] = [], reader = response.body?.getReader();
        if (!reader) throw new TravelError("Dịch vụ bản đồ trả dữ liệu rỗng.", 502);
        while (true) {
          const part = await reader.read(); if (part.done) break;
          size += part.value.length;
          if (size > 4 * 1024 * 1024) { controller.abort(); throw new TravelError("Dữ liệu bản đồ vượt giới hạn.", 502); }
          chunks.push(part.value);
        }
        const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        this.cache.delete(key); this.cache.set(key, { expires: Date.now() + 3600000, value });
        while (this.cache.size > 60) this.cache.delete(this.cache.keys().next().value!);
        return value;
      } catch (error) {
        if (error instanceof TravelError) throw error;
        throw new TravelError("Chưa kết nối được dịch vụ bản đồ hoặc dịch vụ quá hạn. Thử lại sau.", 503);
      } finally { clearTimeout(timer); }
    })();
    this.pending.set(key, work);
    try { return await work; } finally { this.pending.delete(key); }
  }

  async search(query: unknown): Promise<Place[]> {
    if (typeof query !== "string" || query.trim().length < 2 || query.length > 200) throw new TravelError("Nhập tên địa điểm từ 2 đến 200 ký tự, hoặc vĩ độ, kinh độ.");
    const coords = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(query);
    if (coords) return [place({ lat: Number(coords[1]), lon: Number(coords[2]), label: query.trim() })];
    const url = new URL(process.env.TRAVEL_GEOCODER_URL || "https://photon.komoot.io/api/");
    url.searchParams.set("q", query.trim()); url.searchParams.set("limit", "5");
    const data = await this.json(url);
    if (!Array.isArray(data.features)) throw new TravelError("Dịch vụ địa điểm trả dữ liệu không hợp lệ.", 502);
    const results: Place[] = [];
    for (const f of data.features.slice(0, 5)) {
      const p = f.properties || {}, c = f.geometry?.coordinates;
      if (!c || f.geometry.type !== "Point") continue;
      try {
        results.push(place({ lat: c[1], lon: c[0], label: [...new Set([p.name, [p.housenumber, p.street].filter(Boolean).join(" "), p.district, p.city || p.county, p.state, p.country].filter(Boolean))].join(", ") || `${c[1]}, ${c[0]}` }));
      } catch { /* Ignore a malformed candidate; do not invent a coordinate. */ }
    }
    return results;
  }

  get(id: string): TravelPlan | undefined {
    const item = this.plans.get(id);
    if (item && Date.now() - Date.parse(item.createdAt) < 1800000) return item;
    this.plans.delete(id); return undefined;
  }

  async plan(input: any): Promise<TravelPlan> {
    const from = place(input?.from), to = place(input?.to);
    if (Math.abs(from.lat - to.lat) + Math.abs(from.lon - to.lon) < 0.00001) throw new TravelError("Hãy chọn hai địa điểm khác nhau.");
    const litresPer100Km = finite(input?.litresPer100Km ?? 2, 0.1, 30, "Mức tiêu hao lít/100 km");
    const fuelPriceVnd = finite(input?.fuelPriceVnd ?? 25000, 1000, 100000, "Giá xăng đ/lít");
    const url = new URL(process.env.TRAVEL_ROUTING_URL || "https://valhalla1.openstreetmap.de/route");
    const options = { exclude_highways: true, use_highways: 0, use_tolls: 0, use_tracks: 0, top_speed: 50 };
    const request = {
      locations: [from, to].map(p => ({ lat: p.lat, lon: p.lon })),
      costing: "motor_scooter", units: "kilometers", alternates: 2,
      costing_options: { motor_scooter: options },
    };
    const data = await this.json(url, request);
    const trips = [data.trip, ...(data.alternates || []).map((a: any) => a.trip)];
    let extraFailed = false;
    // Distance-only search adds a candidate for the constant-consumption fuel model.
    try {
      const shortest = await this.json(url, { ...request, alternates: 0, costing_options: { motor_scooter: { ...options, shortest: true } } });
      trips.push(shortest.trip);
    } catch { extraFailed = true; }
    const seen = new Set<string>(), routes: TravelRoute[] = [];
    for (const trip of trips) {
      if (!trip?.summary || !Array.isArray(trip.legs)) continue;
      const s = trip.summary;
      // Never display a flagged or unverified highway route as safe for a small motorbike.
      if (s.has_highway !== false) continue;
      const km = finite(s.length, 0.001, 2000, "Độ dài tuyến"), seconds = finite(s.time, 0, 30 * 86400, "Thời gian tuyến");
      const coordinates = trip.legs.flatMap((l: any) => decodeShape(l.shape));
      const signature = JSON.stringify(coordinates); if (seen.has(signature)) continue; seen.add(signature);
      const roads = [...new Set<string>(trip.legs.flatMap((l: any) => (l.maneuvers || []).flatMap((m: any) => m.street_names || [])))].filter(n => typeof n === "string").slice(0, 8);
      const fuelLitres = km * litresPer100Km / 100;
      routes.push({ km, seconds, coordinates, roads, fuelLitres, fuelCostVnd: Math.round(fuelLitres * fuelPriceVnd), hasToll: typeof s.has_toll === "boolean" ? s.has_toll : null, hasFerry: typeof s.has_ferry === "boolean" ? s.has_ferry : null });
    }
    if (!routes.length) throw new TravelError("Chưa tìm được tuyến xe máy không có cao tốc trong dữ liệu. Hãy chọn điểm khác; Bot không thay bằng tuyến ô tô.", 422);
    routes.sort((a, b) => a.fuelCostVnd - b.fuelCostVnd || a.seconds - b.seconds);
    const plan: TravelPlan = { id: randomUUID(), createdAt: new Date().toISOString(), vehicle: "motor_scooter", from, to, litresPer100Km, fuelPriceVnd, routes: routes.slice(0, 4), notes: [...travelNotes, ...(extraFailed ? ["Chưa lấy được tuyến tìm theo khoảng cách; đang so sánh các tuyến đã trả về."] : [])] };
    this.plans.set(plan.id, plan);
    while (this.plans.size > 12) this.plans.delete(this.plans.keys().next().value!);
    return plan;
  }
}
export const travelPlanner = new TravelPlanner();
