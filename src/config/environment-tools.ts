import type { LLMTool } from "../type";
import { ToolReturnTag } from "../type";
import { environmentEnabled, environmentSensor } from "../device/environment-sensor";
export function addEnvironmentTools(tools: LLMTool[]): void {
  if (!environmentEnabled()) return;
  tools.push({ type: "function", function: { name: "readEnvironment",
    description: "Read fresh BMP180 I2C temperature (degrees C at sensor), absolute local barometric pressure (Pa/hPa), pressure-derived altitude estimate and observed pressure trend. Not CPU temperature, humidity, air quality or a guaranteed weather forecast. Temperature near the Pi may be warmer than room air. Altitude needs sea-level pressure reference, default configured BMP180_SEA_LEVEL_HPA or standard 1013.25 hPa; label it an estimate. Optional known_altitude_m estimates sea-level pressure from actual local pressure. Arguments apply only to this request, never silently persist calibration. Trend needs >=3 actual observations over >=60 seconds; null means insufficient history, never invent previous readings. For monitoring use getDeviceFeatures/createDeviceTask sources bmp180_temperature_c, bmp180_pressure_hpa, bmp180_altitude_estimate_m. Chip 0x55 is compatible BMP180/BMP085, not uniquely distinguishable by ID. Missing/disconnected sensors must be reported honestly.",
    parameters: { type: "object", properties: {
      sea_level_hpa: { type: "number", description: "Optional actual local sea-level reference in hPa, 800–1200; not the sensor's own station pressure." },
      known_altitude_m: { type: "number", description: "Optional known elevation -500..9000 m, used to estimate sea-level pressure." },
    }, required: [] } }, func: async p => {
      try { return `${ToolReturnTag.Success} ${JSON.stringify(await environmentSensor.readings(p?.sea_level_hpa, p?.known_altitude_m))}`; }
      catch (e) { return `${ToolReturnTag.Error} ${e instanceof Error ? e.message : "Không đọc được BMP180."}`; }
    } });
}
