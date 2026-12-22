import { Message } from "../type";

/** Select complete user/tool exchanges for the request; never mutate/archive-trim originals. */
export function recentRequestContext(messages: Message[], maxTurns = 4, maxChars = 18000): Message[] {
  const system = messages.filter(m=>m.role === "system");
  const exchanges: Message[][] = [];
  for (const m of messages.filter(m=>m.role !== "system")) {
    if (m.role === "user" || !exchanges.length) exchanges.push([]);
    exchanges[exchanges.length-1].push(m);
  }
  const selected: Message[][] = []; let chars = 0;
  for (const exchange of exchanges.slice(-maxTurns).reverse()) {
    const size = JSON.stringify(exchange).length;
    if (selected.length && chars + size > maxChars) break;
    selected.unshift(exchange); chars += size;
  }
  return [...system, ...selected.flat()];
}
