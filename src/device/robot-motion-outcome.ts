type ObservationOptions = {
  now?: () => number;
  sleep?: (milliseconds: number) => Promise<void>;
  timeoutMs?: number;
};

// Acceptance precedes the worker's sensor checks. Observe this exact plan before
// reporting its outcome; never resubmit a blocked plan or interfere with a newer one.
export async function observeRobotMotion(
  accepted: any,
  getStatus: () => Promise<any>,
  isCurrent: () => boolean,
  options: ObservationOptions = {},
): Promise<any> {
  const id = accepted.plan?.id ?? accepted.status?.motion_plan?.id;
  if (!id) throw new Error("Không nhận được mã kế hoạch để xác minh chuyển động.");
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const deadline = now() + (options.timeoutMs ?? 8000);
  let status = accepted.status;
  for (;;) {
    if (!isCurrent()) throw new Error("Lệnh di chuyển đã bị người dùng ngắt.");
    status = await getStatus();
    if (!isCurrent()) throw new Error("Lệnh di chuyển đã bị người dùng ngắt.");
    const plan = status?.motion_plan;
    if (plan?.id !== id) throw new Error("Kế hoạch đã thay đổi; chưa xác minh được kết quả lệnh cũ. Không tự chạy lại.");
    if (plan.state !== "running" || now() >= deadline) {
      return { ...accepted, plan, status };
    }
    await sleep(150);
  }
}
