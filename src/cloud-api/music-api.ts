import { proxyFetch } from "./proxy-fetch";
import { parseMusicLyrics, TimedLyricLine } from "../device/music-lyrics";

type Env = Record<string, string | undefined>;
type ApiSong = {
  encodeId?: string;
  title?: string;
  artistsNames?: string;
  duration?: number;
  isPrivate?: boolean;
  preRelease?: boolean;
};
export type RemoteMusicTrack = { url: string; title: string; durationMs: number; lyricsUrl?: string };

export async function fetchMusicLyrics(url: string, signal: AbortSignal): Promise<TimedLyricLine[]> {
  const response = await proxyFetch(url, { signal });
  if (!response.ok) {
    await response.body?.cancel();
    return [];
  }
  const body = await response.json() as { err?: number; data?: unknown };
  if (typeof body.err === "number" && body.err !== 0) return [];
  return parseMusicLyrics(body.data);
}

export async function findApiMusic(env: Env, songName: string, artistName = "", signal?: AbortSignal): Promise<RemoteMusicTrack> {
  const base = (env.MUSIC_API_URL || "").trim().replace(/\/+$/, "");
  if (!base || !["http:", "https:"].includes(new URL(base).protocol)) {
    throw new Error("MUSIC_API_URL must be an HTTP(S) server URL.");
  }
  const configuredTimeout = Number(env.MUSIC_API_TIMEOUT_MS);
  const timeout = Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 15000;
  const request = async <T>(endpoint: string, params: Record<string, string>): Promise<T> => {
    const url = new URL(`${base}${endpoint}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (signal?.aborted) throw new Error("Music request cancelled.");
    signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, timeout);
    try {
      const response = await proxyFetch(url, { signal: controller.signal });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Music API ${endpoint}: HTTP ${response.status}`);
      }
      const body = await response.json() as { err?: number; msg?: string; data?: T };
      if ((typeof body.err === "number" && body.err !== 0) || !body.data) {
        throw new Error(body.msg || "Music API returned no data.");
      }
      return body.data;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    }
  };
  const search = await request<{ songs?: ApiSong[] }>("/api/search", { q: `${songName} ${artistName}`.trim() });
  const songs = (search.songs || []).filter(song => song.encodeId && !song.isPrivate && !song.preRelease);
  if (!songs.length) throw new Error(`Không tìm thấy bài hát: ${songName}`);
  const normalized = (text: string) => text.toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const song = songs.find(song => normalized(song.title || "") === normalized(songName) &&
    (!artistName || normalized(song.artistsNames || "").includes(normalized(artistName)))) || songs[0];
  const id = song.encodeId!;
  const sources = await request<Record<string, string>>("/api/song", { id });
  const requestedQuality = env.MUSIC_API_QUALITY === "320" ? "320" : "128";
  const quality = Array.from(new Set([requestedQuality, "128"]))
    .find(key => /^https?:\/\//i.test(sources[key] || ""));
  if (!quality) throw new Error(`Bài hát không có nguồn phát khả dụng: ${song.title || songName}`);
  let duration = Number(song.duration) || 0;
  if (duration <= 0) {
    try {
      const info = await request<ApiSong>("/api/info-song", { id });
      duration = Number(info.duration) || 0;
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  const stream = new URL(`${base}/api/song/stream`);
  stream.searchParams.set("id", id);
  stream.searchParams.set("quality", quality);
  return {
    url: stream.toString(),
    title: `${song.title || songName}${song.artistsNames ? ` — ${song.artistsNames}` : ""}`,
    durationMs: Math.max(0, duration * 1000),
    lyricsUrl: `${base}/api/lyric?${new URLSearchParams({ id })}`,
  };
}
