import { exec } from "child_process";
import fs from "fs";
import path from "path";
import { cameraDir } from "./dir";

/**
 * Chụp ảnh trực tiếp từ camera Raspberry Pi bằng rpicam-still / libcamera-still / fswebcam.
 * Sử dụng thời gian chờ phơi sáng 1800ms để cảm biến ov5647 cân bằng sáng và màu sắc rõ nét.
 */
export const captureImageDirectly = async (targetPath?: string): Promise<string | null> => {
  const outputPath = targetPath || path.join(cameraDir, `capture_${Date.now()}.jpg`);
  const dir = path.dirname(outputPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // Xóa file cũ nếu đã tồn tại ở đường dẫn này
  if (fs.existsSync(outputPath)) {
    try {
      fs.unlinkSync(outputPath);
    } catch {}
  }

  // Danh sách các lệnh chụp ảnh thử nghiệm
  // Cho ov5647: -t 1800 giúp bộ tự động phơi sáng (AEC) và cân bằng trắng (AWB) ổn định, cho ảnh sáng và rõ.
  const commands = [
    // 1. rpicam-still (Chính thức trên Raspberry Pi OS Bookworm cho Pi 4 / Pi 5)
    `rpicam-still -t 1800 -o "${outputPath}" --width 1024 --height 768 --nopreview`,
    // 2. libcamera-still (Bản cũ hơn trên Raspberry Pi OS Bullseye)
    `libcamera-still -t 1800 -o "${outputPath}" --width 1024 --height 768 --nopreview`,
    // 3. fswebcam (Dành cho USB Webcam fallback)
    `fswebcam -r 1024x768 --no-banner "${outputPath}"`,
  ];

  for (const cmd of commands) {
    try {
      console.log(`[Camera] Đang chụp bằng lệnh: ${cmd}`);
      const ok = await new Promise<boolean>((resolve) => {
        exec(cmd, { timeout: 8000 }, (error, stdout, stderr) => {
          if (error) {
            console.warn(`[Camera] Lệnh thất bại: ${error.message}`);
            resolve(false);
          } else {
            resolve(true);
          }
        });
      });

      if (ok && fs.existsSync(outputPath)) {
        const stats = fs.statSync(outputPath);
        if (stats.size > 1024) {
          console.log(`[Camera] Chụp ảnh thành công: ${outputPath} (${Math.round(stats.size / 1024)} KB)`);
          return outputPath;
        }
      }
    } catch (err: any) {
      console.warn(`[Camera] Lỗi khi thực thi: ${err?.message || err}`);
    }
  }

  console.error("[Camera] Không thể chụp ảnh từ bất kỳ công cụ nào.");
  return null;
};
