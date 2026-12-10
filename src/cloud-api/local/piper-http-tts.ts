import * as fs from "fs";
import * as path from "path";
import { getAudioDurationInSeconds } from "get-audio-duration";
import { ChildProcess, spawn } from "child_process";
import dotenv from "dotenv";

import { ttsDir } from "../../utils/dir";
import { TTSResult, TTSServer } from "../../type";
import { defaultPortMap } from "./common";

dotenv.config();

const piperHttpHost =
  process.env.PIPER_HTTP_HOST || "localhost";

const piperHttpPort =
  process.env.PIPER_HTTP_PORT ||
  defaultPortMap.piperHttp.toString();

const piperHttpModel =
  process.env.PIPER_HTTP_MODEL ||
  "en_US-amy-medium";

const ttsServer =
  (process.env.TTS_SERVER || "").toLowerCase();

let pyProcess: ChildProcess | null = null;

// =========================================================
// START PIPER HTTP SERVER
// =========================================================

if (ttsServer === TTSServer.piperhttp) {
  if (
    ["localhost", "0.0.0.0", "127.0.0.1"].includes(
      piperHttpHost
    )
  ) {
    console.log(
      "Starting Piper HTTP server at port",
      piperHttpPort
    );

    pyProcess = spawn(
      "python3",
      [
        "-m",
        "piper.http_server",
        "-m",
        piperHttpModel,
        "--port",
        piperHttpPort,
        "--host",
        piperHttpHost,
      ],
      {
        detached: true,
        stdio: "inherit",
      }
    );

    pyProcess.on("error", (error) => {
      console.error(
        "[Piper] Failed to start HTTP server:",
        error
      );
    });
  }
}

// =========================================================
// PIPER HTTP TTS
// =========================================================

const piperHttpTTS = async (
  text: string
): Promise<TTSResult> => {
  return new Promise((resolve) => {
    const now = Date.now();

    const tempWavFile = path.join(
      ttsDir,
      `piper_http_${now}.wav`
    );

    const convertedWavFile = path.join(
      ttsDir,
      `piper_http_${now}_converted.wav`
    );

    // -----------------------------------------------------
    // 1. CALL PIPER HTTP API
    // -----------------------------------------------------

    console.log(
      `[Piper] Synthesizing: "${text}"`
    );

    const piperUrl =
      `http://${piperHttpHost}:${piperHttpPort}/synthesize`;

    const piperProcess = spawn("curl", [
      "-sS",
      "--fail-with-body",

      "-X",
      "POST",

      piperUrl,

      "-H",
      "Content-Type: application/json",

      "-d",
      JSON.stringify({
        text,
      }),

      "-o",
      tempWavFile,
    ]);

    let curlError = "";

    piperProcess.stderr?.on(
      "data",
      (data: Buffer) => {
        curlError += data.toString();
      }
    );

    piperProcess.on(
      "error",
      (error) => {
        console.error(
          "[Piper] Curl process error:",
          error
        );

        resolve({
          duration: 0,
        });
      }
    );

    piperProcess.on(
      "close",
      async (code) => {
        // -------------------------------------------------
        // CHECK CURL
        // -------------------------------------------------

        if (code !== 0) {
          console.error(
            `[Piper] Curl exited with code ${code}`
          );

          if (curlError.trim()) {
            console.error(
              "[Piper] Curl error:",
              curlError.trim()
            );
          }

          cleanupFile(tempWavFile);

          resolve({
            duration: 0,
          });

          return;
        }

        // -------------------------------------------------
        // CHECK OUTPUT FILE
        // -------------------------------------------------

        if (!fs.existsSync(tempWavFile)) {
          console.error(
            "[Piper] Output file not found:",
            tempWavFile
          );

          resolve({
            duration: 0,
          });

          return;
        }

        try {
          const fileSize =
            fs.statSync(tempWavFile).size;

          console.log(
            `[Piper] WAV generated: ${fileSize} bytes`
          );

          if (fileSize < 44) {
            console.error(
              "[Piper] Invalid WAV file, too small:",
              fileSize
            );

            cleanupFile(tempWavFile);

            resolve({
              duration: 0,
            });

            return;
          }

          // ------------------------------------------------
          // 2. CONVERT WAV USING SOX
          // Piper:
          //   16000 Hz
          //   mono
          //   16-bit
          //
          // Output:
          //   48000 Hz
          //   stereo
          //   16-bit
          // ------------------------------------------------

          await new Promise<void>(
            (res, rej) => {
              const soxProcess = spawn(
                "sox",
                [
                  "-v",
                  "0.9",

                  tempWavFile,

                  "-t",
                  "wav",

                  "-r",
                  "48000",

                  "-c",
                  "2",

                  "-b",
                  "16",

                  convertedWavFile,
                ]
              );

              let soxError = "";

              soxProcess.stderr?.on(
                "data",
                (data: Buffer) => {
                  soxError +=
                    data.toString();
                }
              );

              soxProcess.on(
                "error",
                (error) => {
                  console.error(
                    "[Sox] Process error:",
                    error
                  );

                  rej(error);
                }
              );

              soxProcess.on(
                "close",
                (soxCode) => {
                  if (soxCode !== 0) {
                    console.error(
                      `[Sox] Process exited with code ${soxCode}`
                    );

                    if (soxError.trim()) {
                      console.error(
                        "[Sox] stderr:",
                        soxError.trim()
                      );
                    }

                    rej(
                      new Error(
                        `Sox process exited with code ${soxCode}`
                      )
                    );

                    return;
                  }

                  res();
                }
              );
            }
          );

          // ------------------------------------------------
          // CHECK CONVERTED FILE
          // ------------------------------------------------

          if (
            !fs.existsSync(
              convertedWavFile
            )
          ) {
            console.error(
              "[Sox] Converted WAV not found:",
              convertedWavFile
            );

            cleanupFile(tempWavFile);

            resolve({
              duration: 0,
            });

            return;
          }

          const convertedSize =
            fs.statSync(
              convertedWavFile
            ).size;

          console.log(
            `[Sox] Converted WAV: ${convertedSize} bytes`
          );

          // ------------------------------------------------
          // REMOVE ORIGINAL PIPER WAV
          // ------------------------------------------------

          cleanupFile(tempWavFile);

          // ------------------------------------------------
          // GET AUDIO DURATION
          // ------------------------------------------------

          const duration =
            (await getAudioDurationInSeconds(
              convertedWavFile
            )) * 1000;

          console.log(
            `[TTS] Duration: ${duration.toFixed(
              0
            )}ms`
          );

          resolve({
            filePath: convertedWavFile,
            duration,
          });
        } catch (error) {
          console.error(
            "[TTS] Error processing Piper output:",
            `"${text}"`
          );

          console.error(error);

          cleanupFile(
            tempWavFile
          );

          cleanupFile(
            convertedWavFile
          );

          resolve({
            duration: 0,
          });
        }
      }
    );
  });
};

// =========================================================
// FILE CLEANUP
// =========================================================

function cleanupFile(
  filePath: string
): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (error) {
    console.error(
      `[Cleanup] Failed to remove ${filePath}:`,
      error
    );
  }
}

// =========================================================
// PROCESS CLEANUP
// =========================================================

function cleanup() {
  if (
    pyProcess &&
    pyProcess.pid &&
    !pyProcess.killed
  ) {
    console.log(
      "Killing python server..."
    );

    try {
      process.kill(
        -pyProcess.pid,
        "SIGTERM"
      );
    } catch (error) {
      console.error(
        "Failed to kill Piper server:",
        error
      );
    }

    pyProcess = null;
  }
}

process.on(
  "SIGINT",
  cleanup
);

process.on(
  "SIGTERM",
  cleanup
);

process.on(
  "exit",
  cleanup
);

process.on(
  "uncaughtException",
  (err) => {
    console.error(
      err
    );

    cleanup();

    process.exit(1);
  }
);

process.on(
  "unhandledRejection",
  (err) => {
    console.error(
      err
    );

    cleanup();

    process.exit(1);
  }
);

export default piperHttpTTS;