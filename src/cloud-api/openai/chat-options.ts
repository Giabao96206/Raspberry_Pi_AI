type ReasoningEffort = "minimal" | "low" | "medium" | "high";

/** Model-specific reasoning options for voice, tools and private analysis. */
export const getChatReasoningOptions = (
  model: string,
  effort = "low",
  withFunctionTools = false,
): { reasoning_effort?: ReasoningEffort } => {
  if (/^gpt-5\.6-luna(?:-\d{4}-\d{2}-\d{2})?$/.test(model)) {
    const supported = ["none", "low", "medium", "high", "xhigh", "max"];
    // SDK 5.12 predates newer effort literals; cast only at this options boundary.
    return { reasoning_effort: (supported.includes(effort) ? effort : "none") as ReasoningEffort };
  }
  const gpt55 = /^gpt-5\.5(?:-\d{4}-\d{2}-\d{2})?$/.test(model);
  if (!gpt55 && !/^gpt-5(?:-\d{4}-\d{2}-\d{2})?$/.test(model)) return {};
  if (gpt55 && withFunctionTools) {
    // The live Chat Completions API requires "none" for GPT-5.5 function
    // tools. SDK 5.12 predates that literal; keep this compatibility cast at
    // the request-options boundary rather than weakening request typing.
    return { reasoning_effort: "none" as ReasoningEffort };
  }
  // Restrict configuration to efforts typed by the installed SDK. In
  // particular, GPT-5.5 rejects the legacy "minimal" value.
  const supported = gpt55 ? ["low", "medium", "high"] : ["minimal", "low", "medium", "high"];
  if (!supported.includes(effort)) {
    console.warn(`[OpenAI] Invalid OPENAI_REASONING_EFFORT; using low.`);
    return { reasoning_effort: "low" };
  }
  return { reasoning_effort: effort as ReasoningEffort };
};
