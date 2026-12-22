import { parentPort, workerData } from "worker_threads";
import { getQuickJS, QuickJSDeferredPromise, QuickJSHandle } from "quickjs-emscripten";

async function main() {
  const module = await getQuickJS();
  const runtime = module.newRuntime();
  runtime.setMemoryLimit(32 * 1024 * 1024);
  runtime.setMaxStackSize(512 * 1024);
  let cpuDeadline = Date.now() + 1000;
  runtime.setInterruptHandler(() => Date.now() > cpuDeadline);
  const context = runtime.newContext();
  const promises = new Map<number, QuickJSDeferredPromise>();
  let sequence = 0, closed = false;
  function fail(error: unknown) {
    if (closed) return;
    closed = true;
    parentPort!.postMessage({ type: "error", error: error instanceof Error ? error.message : String(error) });
  }
  function jsonValue(handle: QuickJSHandle) {
    const text = context.getString(handle);
    if (Buffer.byteLength(text) > 262144) throw new Error("Dữ liệu JSON vượt 256 KiB.");
    return JSON.parse(text);
  }
  function drain() {
    cpuDeadline = Date.now() + 1000;
    const result = runtime.executePendingJobs(512);
    if (result.error) { const value = context.dump(result.error); result.error.dispose(); fail(new Error(value?.message || "Code thất bại.")); }
    else if (runtime.hasPendingJob()) fail(new Error("Code vượt giới hạn promise."));
  }
  const call = context.newFunction("__call", (method, json) => {
    if (closed || promises.size >= 8) throw new Error("Quá nhiều API chạy đồng thời.");
    const deferred = context.newPromise();
    const id = ++sequence;
    promises.set(id, deferred);
    parentPort!.postMessage({ type: "call", id, method: context.getString(method), args: jsonValue(json) });
    return deferred.handle;
  });
  context.setProp(context.global, "__call", call); call.dispose();
  const done = context.newFunction("__done", json => {
    if (!closed) {
      if (promises.size) { fail(new Error("Code kết thúc khi còn API chưa được await.")); return; }
      try { const result = jsonValue(json); closed = true; parentPort!.postMessage({ type: "done", result }); }
      catch (error) { fail(error); }
    }
  });
  const error = context.newFunction("__error", text => { fail(new Error(context.getString(text))); });
  context.setProp(context.global, "__done", done); done.dispose();
  context.setProp(context.global, "__error", error); error.dispose();
  parentPort!.on("message", message => {
    const deferred = promises.get(message.id);
    if (!deferred || closed) return;
    promises.delete(message.id);
    try {
      cpuDeadline = Date.now() + 1000;
      // JSON.parse executes inside the guest. No host object/prototype is
      // exposed across the boundary, including thrown Error objects.
      const result = context.evalCode(`JSON.parse(${JSON.stringify(JSON.stringify(message.result))})`);
      const value = context.unwrapResult(result);
      deferred.resolve(value); value.dispose();
      drain(); deferred.dispose();
    } catch (error) { fail(error); }
  });
  const script = `"use strict";
    const api = Object.freeze({
      call: (name, args = {}) => __call("call", JSON.stringify({name, args})),
      readFile: name => __call("workspace.read", JSON.stringify({name})),
      writeFile: (name, content) => __call("workspace.write", JSON.stringify({name, content})),
      notify: text => __call("notify", JSON.stringify({text})),
      sleep: ms => __call("sleep", JSON.stringify({ms}))
    });
    (async () => { ${workerData.source}\n;
      return await main(JSON.parse(${JSON.stringify(JSON.stringify(workerData.input))}), api);
    })().then(value => __done(JSON.stringify(value ?? null))).catch(e => __error(String(e?.message || e)));`;
  const result = context.evalCode(script, "generated-feature.js");
  if (result.error) { const value = context.dump(result.error); result.error.dispose(); fail(new Error(value?.message || "Code không hợp lệ.")); }
  else { result.value.dispose(); drain(); }
  // Parent always terminates this disposable worker on result/error/timeout.
  // QuickJS memory and pending promises are discarded with the worker.
}
if (parentPort) void main().catch(error => parentPort!.postMessage({ type: "error", error: error?.message || "Sandbox initialization failed" }));
