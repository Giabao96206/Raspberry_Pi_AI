import type OpenAI from "openai";
import type { FunctionCall } from "../../type";

// Encrypted reasoning belongs to the live tool loop, never the saved transcript.
const reasoningByCall = new Map<string, any[]>();
export function resetResponseTurns(): void { reasoningByCall.clear(); }

export function useResponsesForTools(model: string, hasTools: boolean): boolean {
  const mode = process.env.OPENAI_API_MODE || "auto";
  return mode === "responses" || (mode === "auto" && hasTools && /^gpt-5\.6(?:-|$)/.test(model));
}

function responseInput(messages: any[]): any[] {
  const retained = new Set(messages.flatMap(message => (message.tool_calls || []).map((call: FunctionCall) => call.id)));
  for (const id of reasoningByCall.keys()) if (!retained.has(id)) reasoningByCall.delete(id);
  return messages.flatMap(message => {
    if (message.role === "tool") return [{ type: "function_call_output", call_id: message.tool_call_id, output: message.content }];
    const items: any[] = [];
    if (message.tool_calls?.length) items.push(...(reasoningByCall.get(message.tool_calls[0].id) || []));
    if (message.content || !message.tool_calls?.length) items.push({ role: message.role, content: Array.isArray(message.content)
      ? message.content.map((part: any) => part.type === "image_url"
        ? { type: "input_image", image_url: part.image_url.url, detail: part.image_url.detail || "auto" }
        : { type: "input_text", text: part.text })
      : message.content });
    for (const call of message.tool_calls || []) items.push({ type: "function_call", call_id: call.id, name: call.function.name, arguments: call.function.arguments });
    return items;
  });
}

export async function completeResponseTurn(client: OpenAI, options: {
  model: string; messages: any[]; tools?: any[]; stream: boolean;
  forcedTool?: string; onText: (text: string) => void;
}): Promise<{ answer: string; functionCalls: FunctionCall[] }> {
  const request = {
    model: options.model, store: false,
    input: responseInput(options.messages),
    include: ["reasoning.encrypted_content"],
    reasoning: { effort: process.env.OPENAI_TOOL_REASONING_EFFORT || "low" },
    tools: options.tools?.map(tool => ({ type: "function", name: tool.function.name,
      description: tool.function.description, parameters: tool.function.parameters, strict: false })),
    ...(options.forcedTool ? { tool_choice: { type: "function", name: options.forcedTool } } : {}),
    stream: options.stream,
  };
  let completed: any;
  let emittedText = false;
  if (options.stream) {
    const events = await client.responses.create(request as any);
    for await (const event of events as any) {
      if (event.type === "response.output_text.delta") { options.onText(event.delta); emittedText = true; }
      if (event.type === "response.completed") completed = event.response;
      if (["response.failed", "response.incomplete", "error"].includes(event.type)) {
        throw new Error(event.response?.error?.message || event.message || "Responses chưa hoàn tất; không thực hiện công cụ.");
      }
    }
  } else completed = await client.responses.create(request as any);
  if (completed?.status !== "completed") throw new Error("Responses chưa hoàn tất; không thực hiện công cụ.");
  if (completed.usage) console.log(`[APIUsage] ${JSON.stringify({model:options.model,input_tokens:completed.usage.input_tokens,output_tokens:completed.usage.output_tokens,cached_tokens:completed.usage.input_tokens_details?.cached_tokens || 0})}`);
  const output: any[] = completed.output || [];
  const reasoning = output.filter(item => item.type === "reasoning");
  const functionCalls: FunctionCall[] = output.filter(item => item.type === "function_call").map((item, index) => {
    if (reasoning.length) reasoningByCall.set(item.call_id, reasoning);
    return { id: item.call_id, index, type: "function", function: { name: item.name, arguments: item.arguments } };
  });
  while (reasoningByCall.size > 128) reasoningByCall.delete(reasoningByCall.keys().next().value!);
  const answer = output.filter(item => item.type === "message").flatMap(item => item.content || [])
    .map(part => part.type === "output_text" ? part.text : part.type === "refusal" ? part.refusal : "").join("");
  if (options.stream && !emittedText && answer) options.onText(answer);
  return { answer, functionCalls };
}
