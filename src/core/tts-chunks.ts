export type SpeechChunk = { text: string; charEnd: number };

/** Split a normalized reply into up to three balanced parts, preferring pauses. */
export function splitTTSChunks(text: string, targetChars = 180): SpeechChunk[] {
  if (!text.trim()) return [];
  const count = Math.min(3, Math.ceil(text.length / Math.max(40, targetChars)));
  const chunks: SpeechChunk[] = [];
  let start = 0;
  for (let remaining = count; remaining > 1; remaining--) {
    const ideal = start + (text.length - start) / remaining;
    const margin = (ideal - start) * 0.4;
    let cut = 0;
    // Sentence ending, clause ending, then a word boundary. Avoid cutting words.
    for (const pattern of [/[.!?…。！？]["”’')\]]*\s+/g, /[,;:，；：]\s+/g, /\s+/g]) {
      let bestDistance = Infinity;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(text))) {
        const position = match.index + match[0].trimEnd().length;
        const distance = Math.abs(position - ideal);
        if (position > start && position < text.length && distance <= margin && distance < bestDistance) {
          cut = position;
          bestDistance = distance;
        }
      }
      if (cut) break;
    }
    // A single unbroken word is kept intact rather than split in the middle.
    if (!cut) break;
    chunks.push({ text: text.slice(start, cut).trim(), charEnd: cut });
    start = cut;
    while (text[start] === " ") start++;
  }
  chunks.push({ text: text.slice(start).trim(), charEnd: text.length });
  return chunks;
}
