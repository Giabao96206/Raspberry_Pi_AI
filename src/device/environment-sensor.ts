import { execFile } from "child_process";
import path from "path";
import { systemCommandEnvironment } from "./system-inspection";
export type EnvironmentSample = { temperature_c: number; pressure_pa: number; pressure_hpa: number; at: number; oversampling: number };
export const environmentEnabled = () => process.env.BMP180_ENABLED !== "false";
export function pressureAltitude(pressure: number, seaLevel: number): number {
  if (!Number.isFinite(pressure) || pressure <= 0 || !Number.isFinite(seaLevel) || seaLevel < 800 || seaLevel > 1200) throw new Error("Áp suất tham chiếu mực biển cần 800–1200 hPa.");
  return 44330 * (1 - Math.pow(pressure / seaLevel, 1 / 5.255));
}
export class EnvironmentSensorService {
  private latest?: EnvironmentSample;
  private pending?: Promise<EnvironmentSample>;
  private history: EnvironmentSample[] = [];
  async sample(): Promise<EnvironmentSample> {
    if (!environmentEnabled()) throw new Error("BMP180 chưa được bật.");
    if (this.latest && Date.now() - this.latest.at < 1000) return this.latest;
    if (this.pending) return this.pending;
    this.pending = this.read().then(value => {
      this.latest = value;
      this.history.push(value);
      this.history = this.history.filter(item => value.at - item.at <= 6 * 3600000).slice(-3600);
      return value;
    }).finally(() => { this.pending = undefined; });
    return this.pending;
  }
  private read(): Promise<EnvironmentSample> {
    return new Promise((resolve, reject) => {
      execFile("/usr/bin/python3", [path.resolve(__dirname, "../../python/bmp180.py")], {
        cwd: "/", timeout: 4000, maxBuffer: 10000, env: { ...systemCommandEnvironment(), BMP180_ENABLED: "true",
          BMP180_I2C_BUS: process.env.BMP180_I2C_BUS || "1", BMP180_OVERSAMPLING: process.env.BMP180_OVERSAMPLING || "3",
          ...(process.env.WHISPLAY_I2C_LOCK_PATH ? { WHISPLAY_I2C_LOCK_PATH: process.env.WHISPLAY_I2C_LOCK_PATH } : {}) },
      }, (error, output) => {
        try {
          const v = JSON.parse(output), at = v.at * 1000;
          if (error || !v.ok) throw new Error(v.error || "BMP180 không phản hồi.");
          if (!Number.isFinite(v.temperature_c) || v.temperature_c < -40 || v.temperature_c > 85 || !Number.isFinite(v.pressure_pa) || v.pressure_pa < 30000 || v.pressure_pa > 110000 || !Number.isFinite(at) || Date.now() - at > 3000 || at > Date.now() + 500) throw new Error("BMP180 trả số đo lỗi hoặc cũ.");
          resolve({ temperature_c: v.temperature_c, pressure_pa: v.pressure_pa, pressure_hpa: v.pressure_pa / 100, at, oversampling: v.oversampling });
        } catch (cause) { reject(new Error(`Chưa đo được BMP180: ${cause instanceof SyntaxError ? "bộ đọc lỗi hoặc thiếu smbus2" : (cause as Error).message}`)); }
      });
    });
  }
  async readings(reference?: unknown, knownAltitude?: unknown) {
    const seaLevel = reference ?? Number(process.env.BMP180_SEA_LEVEL_HPA || 1013.25);
    if (typeof seaLevel !== "number") throw new Error("Áp suất tham chiếu cần là số hPa.");
    pressureAltitude(1013.25, seaLevel);
    if (knownAltitude !== undefined && (typeof knownAltitude !== "number" || !Number.isFinite(knownAltitude) || knownAltitude < -500 || knownAltitude > 9000)) throw new Error("Độ cao đã biết cần từ -500 đến 9000 m.");
    const v = await this.sample();
    const start = this.history[0], hours = (v.at - start.at) / 3600000;
    let trend = null;
    if (this.history.length >= 3 && hours >= 1/60) {
      const xs = this.history.map(s => (s.at - start.at) / 3600000), ys = this.history.map(s => s.pressure_hpa);
      const x = xs.reduce((a,b)=>a+b,0)/xs.length, y = ys.reduce((a,b)=>a+b,0)/ys.length;
      const slope = xs.reduce((sum,v,i)=>sum+(v-x)*(ys[i]-y),0)/xs.reduce((sum,v)=>sum+(v-x)**2,0);
      trend = { hpa_per_hour: slope, change_hpa: v.pressure_hpa-start.pressure_hpa, observed_seconds: hours*3600, samples: xs.length };
    }
    return { sensor: "BMP180/BMP085-compatible", ...v, measuredAt: new Date(v.at).toISOString(),
      altitude_estimate_m: pressureAltitude(v.pressure_hpa, seaLevel), sea_level_reference_hpa: seaLevel,
      ...(typeof knownAltitude === "number" ? { sea_level_pressure_estimate_hpa: v.pressure_hpa / Math.pow(1-knownAltitude/44330, 5.255), known_altitude_m: knownAltitude } : {}),
      pressure_trend: trend,
      limitations: "Temperature is at the sensor and can be warmed by the Pi/enclosure. Altitude/sea-level pressure are calculated estimates; reference pressure and weather affect them. Trend uses observations since this process started, needs >=3 samples spanning >=60 seconds; no past data is invented. Cannot measure humidity, air quality, wind, rain or predict weather with certainty." };
  }
}
export const environmentSensor = new EnvironmentSensorService();
