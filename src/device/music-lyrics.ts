export type TimedLyricLine = { startMs: number; endMs: number; text: string };

export function parseMusicLyrics(data: unknown): TimedLyricLine[] {
  const sentences = (data as { sentences?: unknown[] } | null)?.sentences;
  if (!Array.isArray(sentences)) return [];
  const lines: TimedLyricLine[] = [];
  for (const sentence of sentences) {
    const words = (sentence as { words?: unknown[] } | null)?.words;
    if (!Array.isArray(words)) continue;
    const valid = words.map(word => word as { data?: unknown; startTime?: unknown; endTime?: unknown })
      .filter(word => word && typeof word.data === "string" && word.data.trim() &&
        typeof word.startTime === "number" && Number.isFinite(word.startTime) && word.startTime >= 0 &&
        typeof word.endTime === "number" && Number.isFinite(word.endTime) && word.endTime > word.startTime);
    if (!valid.length) continue;
    lines.push({
      startMs: Math.min(...valid.map(word => word.startTime as number)),
      endMs: Math.max(...valid.map(word => word.endTime as number)),
      text: valid.map(word => (word.data as string).trim()).join(" ").replace(/\s+/g, " "),
    });
  }
  return lines.sort((a, b) => a.startMs - b.startMs);
}

export function lyricAtPosition(lines: TimedLyricLine[], positionMs: number): TimedLyricLine | undefined {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (lines[mid].startMs <= positionMs) low = mid + 1;
    else high = mid;
  }
  const line = lines[low - 1];
  // Brief phrase gaps keep the line visible; instrumental sections clear it.
  return line && positionMs <= line.endMs + 1000 ? line : undefined;
}

// FFmpeg's out_time_us is a timestamp in microseconds. The historical
// out_time_ms key also uses microseconds despite its name.
export function ffmpegPosition(line: string): number | undefined {
  const match = /^out_time_(?:us|ms)=(\d+)$/.exec(line.trim());
  if (!match) return;
  const micros = Number(match[1]);
  if (!Number.isSafeInteger(micros)) return;
  return Math.round(micros / 1000);
}
