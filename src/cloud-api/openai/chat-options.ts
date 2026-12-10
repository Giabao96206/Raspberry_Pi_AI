/** GPT-5 supports reasoning effort, but not arbitrary temperature sampling. */
export const getChatReasoningOptions = (
  model: string,
  effort = "low",
): { reasoning_effort?: "minimal" | "low" | "medium" | "high" } => {
  if (!/^gpt-5(?:-\d{4}-\d{2}-\d{2})?$/.test(model)) return {};
  if (!["minimal", "low", "medium", "high"].includes(effort)) {
    console.warn(`[OpenAI] Invalid OPENAI_REASONING_EFFORT; using low.`);
    return { reasoning_effort: "low" };
  }
  return { reasoning_effort: effort as "minimal" | "low" | "medium" | "high" };
};
