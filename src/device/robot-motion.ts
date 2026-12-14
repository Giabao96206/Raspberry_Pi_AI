export type MotionStep = {
  action: "forward" | "backward" | "left" | "right" | "wait";
  seconds?: number;
  degrees?: number;
  distance_m?: number;
};

export const motionLimits = {
  maximumInputSteps: 32,
  maximumExpandedSteps: 64,
  maximumStepSeconds: 10,
  maximumTotalSeconds: 60,
  maximumRepeat: 5,
};

const actions = ["forward", "backward", "left", "right", "wait"];
const quantities = ["seconds", "degrees", "distance_m"] as const;

export function validateMotionPlan(
  input: unknown,
  repeat: unknown = 1,
): { steps: MotionStep[]; repeat: number } {
  if (
    !Array.isArray(input) || !input.length ||
    input.length > motionLimits.maximumInputSteps ||
    typeof repeat !== "number" || !Number.isInteger(repeat) ||
    repeat < 1 || repeat > motionLimits.maximumRepeat
  ) {
    throw new Error("Chuỗi cần 1–32 bước, lặp 1–5 lần.");
  }

  const steps = input.map((item): MotionStep => {
    if (
      !item || typeof item !== "object" ||
      Object.keys(item).some(key => !["action", ...quantities].includes(key)) ||
      !actions.includes(item.action)
    ) {
      throw new Error("Bước chuyển động không hợp lệ.");
    }
    const fields = quantities.filter(key => item[key] !== undefined);
    const isTurn = item.action === "left" || item.action === "right";
    const isLinear = item.action === "forward" || item.action === "backward";
    if (fields.length > 1 || (!fields.length && !isTurn)) {
      throw new Error("Chọn một đơn vị thời gian, góc hoặc khoảng cách cho mỗi bước.");
    }
    for (const key of fields) {
      if (typeof item[key] !== "number" || !Number.isFinite(item[key]) || item[key] <= 0) {
        throw new Error("Tham số phải là số dương hữu hạn.");
      }
    }
    if (item.seconds !== undefined && (item.seconds < .05 || item.seconds > motionLimits.maximumStepSeconds)) {
      throw new Error("Mỗi bước cần 0,05–10 giây.");
    }
    if (item.degrees !== undefined && (!isTurn || item.degrees > 180)) {
      throw new Error("Chỉ bước rẽ nhận góc tối đa 180 độ.");
    }
    if (item.distance_m !== undefined && !isLinear) {
      throw new Error("Chỉ tiến/lùi nhận khoảng cách.");
    }
    return { action: item.action, ...Object.fromEntries(fields.map(key => [key, item[key]])) };
  });

  // Calibrated angle/distance conversions are validated again in the sole
  // hardware worker, before opening UART or accepting any step.
  const seconds = steps.reduce((sum, step) => sum + (step.seconds ?? 0), 0) * repeat;
  if (steps.length * repeat > motionLimits.maximumExpandedSteps || seconds > motionLimits.maximumTotalSeconds) {
    throw new Error("Chuỗi vượt giới hạn 64 bước hoặc 60 giây; worker còn kiểm tra thời gian quy đổi góc/khoảng cách.");
  }
  return { steps, repeat };
}
