import { Readable } from "stream";
import { stat, readFile } from "fs/promises";
import { setTimeout as delay } from "timers/promises";

/** Pull only the latest atomic JPEG. Readable backpressure bounds slow clients. */
export function cameraStream(framePath: () => string | null, active: () => boolean): Readable {
  let stream!: Readable;
  stream = Readable.from((async function* () {
    let previous = "";
    while (!stream.destroyed && active()) {
      const started = Date.now(), file = framePath();
      if (file) {
        try {
          const info = await stat(file);
          const version = `${info.ino}:${info.mtimeMs}:${info.size}`;
          if (info.isFile() && info.size > 0 && info.size <= 4 * 1024 * 1024 &&
              Date.now() - info.mtimeMs < 2500 && version !== previous) {
            const jpeg = await readFile(file);
            previous = version;
            if (stream.destroyed) break;
            yield Buffer.concat([Buffer.from(`--vira-frame\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`), jpeg, Buffer.from("\r\n")]);
          }
        } catch (error) {
          if (!["ENOENT", "EACCES"].includes((error as NodeJS.ErrnoException).code || "")) throw error;
        }
      }
      await delay(Math.max(1, 1000 / 60 - (Date.now() - started)));
    }
  })(), { objectMode: false, highWaterMark: 1 });
  return stream;
}
