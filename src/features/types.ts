import { createHash } from "crypto";

export const featureToolNames = [
  "runSystemCheck", "readEnvironment", "getDeviceFeatures", "controlOled",
  "controlDeviceFeature", "createDeviceTask", "listDeviceTasks", "stopDeviceTask",
] as const;
export const featurePermissions = [
  ...featureToolNames, "workspace.read", "workspace.write", "notify", "sleep",
] as const;
export type FeaturePermission = typeof featurePermissions[number];
export type FeatureTest = { input: unknown; expected: unknown; fixtures?: Array<{ tool: string; args: unknown; result: unknown }> };
export type FeatureDefinition = {
  name: string;
  description: string;
  source: string;
  permissions: FeaturePermission[];
  tests: FeatureTest[];
};
export type SavedFeature = FeatureDefinition & { revision: string; sha256: string; createdAt: number };
export type FeatureHost = (method: string, args: unknown) => Promise<unknown>;
export const featureName = /^[a-z][a-z0-9-]{0,47}$/;
export const artifactName = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.(?:txt|json|csv|svg)$/;
export const sourceHash = (source: string) => createHash("sha256").update(source).digest("hex");

export function boundedJson(value: unknown, maxBytes = 262144): string {
  const text = JSON.stringify(value);
  if (text === undefined || Buffer.byteLength(text) > maxBytes) throw new Error("Dữ liệu vượt giới hạn JSON.");
  return text;
}

export function validateFeature(value: any): FeatureDefinition {
  if (!featureName.test(value?.name || "")) throw new Error("Tên tính năng cần là chữ thường, số và dấu gạch ngang, tối đa 48 ký tự.");
  if (typeof value.description !== "string" || !value.description.trim() || value.description.length > 800) throw new Error("Mô tả tính năng không hợp lệ.");
  if (typeof value.source !== "string" || !value.source.trim() || Buffer.byteLength(value.source) > 40000) throw new Error("Code tính năng cần dài 1–40000 byte.");
  if (!Array.isArray(value.permissions) || value.permissions.length > featurePermissions.length || value.permissions.some((p: unknown) => !featurePermissions.includes(p as FeaturePermission))) {
    throw new Error("Tính năng yêu cầu quyền chưa được cấp. Cấu hình sâu phải dùng công cụ xác nhận riêng.");
  }
  if (!Array.isArray(value.tests) || value.tests.length < 2 || value.tests.length > 8) throw new Error("Tính năng cần 2–8 ca kiểm tra.");
  for (const test of value.tests) {
    if (!test || !("input" in test) || !("expected" in test) || (test.fixtures !== undefined && (!Array.isArray(test.fixtures) || test.fixtures.length > 32))) throw new Error("Ca kiểm tra không hợp lệ.");
    boundedJson(test, 64000);
  }
  return { name: value.name, description: value.description.trim(), source: value.source,
    permissions: [...new Set<FeaturePermission>(value.permissions)], tests: value.tests };
}

export function permissionFor(method: string, args: any): string {
  if (method === "call") {
    if (!featureToolNames.includes(args?.name)) throw new Error("Công cụ này không được cấp cho code tự sinh.");
    return args.name;
  }
  if (["workspace.read", "workspace.write", "notify", "sleep"].includes(method)) return method;
  throw new Error("API không được cấp quyền.");
}
