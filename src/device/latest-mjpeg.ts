import { Readable } from "stream";

/** Drain the local upstream continuously; retain one latest complete JPEG. */
export function latestMjpeg(source: ReadableStream<Uint8Array>): Readable {
  const reader = source.getReader();
  let latest: Buffer | undefined, delivered: Buffer | undefined, demand = false, ended = false;
  const output = new Readable({ highWaterMark: 1,
    read() { demand = true; deliver(); },
    destroy(error, done) { void reader.cancel().catch(() => {}); done(error); },
  });
  function deliver() {
    if (!demand || output.destroyed) return;
    if (latest && latest !== delivered) { delivered = latest; demand = false; output.push(latest); }
    if (ended && latest === delivered) output.push(null);
  }
  void (async () => {
    let buffer = Buffer.alloc(0);
    try {
      while (!output.destroyed) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer = Buffer.concat([buffer, Buffer.from(value)]);
        while (buffer.length) {
          const headerEnd = buffer.indexOf("\r\n\r\n");
          if (headerEnd < 0) { if (buffer.length > 2048) throw new Error("Invalid MJPEG header"); break; }
          if (headerEnd > 2048) throw new Error("Invalid MJPEG header");
          const header = buffer.subarray(0, headerEnd).toString("ascii");
          const length = Number(header.match(/\r\nContent-Length:\s*(\d+)/i)?.[1]);
          if (!header.startsWith("--vira-frame\r\n") || !Number.isSafeInteger(length) || length < 1 || length > 4 * 1024 * 1024) throw new Error("Invalid MJPEG frame");
          const end = headerEnd + 4 + length + 2;
          if (buffer.length < end) break;
          if (buffer.subarray(end - 2, end).toString() !== "\r\n") throw new Error("Invalid MJPEG terminator");
          latest = Buffer.from(buffer.subarray(0, end));
          buffer = buffer.subarray(end);
        }
        deliver();
      }
      if (!output.destroyed) {
        if (buffer.length) throw new Error("Incomplete MJPEG frame");
        ended = true; deliver();
      }
    } catch (error) { if (!output.destroyed) output.destroy(error as Error); }
  })();
  return output;
}
