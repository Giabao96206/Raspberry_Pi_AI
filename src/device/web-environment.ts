import { environmentEnabled, environmentSensor } from "./environment-sensor";

type PanelReading = { temperature_c: number; pressure_hpa: number; altitude_estimate_m: number; sea_level_reference_hpa: number; at: number };
type PanelState = { ok: true; reading: PanelReading } | { ok: false; disabled?: boolean; error: string };
/** Shared across tabs: no polling without viewers and at most one conversion per 5 seconds. */
export class EnvironmentWebReader {
  private cached?: { at: number; state: PanelState };
  private pending?: Promise<PanelState>;
  constructor(private read: () => Promise<PanelReading> = () => environmentSensor.readings(), private clock = () => Date.now(), private enabled = environmentEnabled) {}
  async snapshot(): Promise<PanelState> {
    if (!this.enabled()) return { ok: false, disabled: true, error: "BMP180 đang tắt." };
    if (this.cached && this.clock() >= this.cached.at && this.clock() - this.cached.at < 5000) return this.cached.state;
    if (this.pending) return this.pending;
    this.pending = this.read().then(v => {
      if (![v.temperature_c, v.pressure_hpa, v.altitude_estimate_m, v.sea_level_reference_hpa, v.at].every(Number.isFinite) || this.clock() - v.at > 15000 || v.at > this.clock() + 500) throw new Error("stale");
      return { ok: true as const, reading: { temperature_c: v.temperature_c, pressure_hpa: v.pressure_hpa,
        altitude_estimate_m: v.altitude_estimate_m, sea_level_reference_hpa: v.sea_level_reference_hpa, at: v.at } };
    }).catch(() => ({ ok: false as const, error: "Chưa đọc được BMP180. Đang chờ cảm biến kết nối lại." }))
      .then(state => { this.cached = { at: this.clock(), state }; return state; })
      .finally(() => { this.pending = undefined; });
    return this.pending;
  }
}
export const environmentWebReader = new EnvironmentWebReader();
