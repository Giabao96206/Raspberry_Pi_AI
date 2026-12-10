import { noop } from "lodash";
import dotenv from "dotenv";
import { LLMServer } from "../type";
import {
  ChatWithLLMStreamFunction,
  ResetChatHistoryFunction,
  SummaryTextWithLLMFunction,
} from "./interface";
import { pluginRegistry, LLMProvider } from "../plugin";

dotenv.config();

let _chatWithLLMStream: ChatWithLLMStreamFunction = noop as any;
let resetChatHistory: ResetChatHistoryFunction = noop as any;
let summaryTextWithLLM: SummaryTextWithLLMFunction = async (text, _) => text;

// A provider may recursively continue the same turn after executing tools. Keep
// each top-level turn serialized so a second recording cannot insert messages
// between an assistant tool_call and its matching tool response.
let chatQueue: Promise<void> = Promise.resolve();
let pendingChatCount = 0;

const chatWithLLMStream: ChatWithLLMStreamFunction = async (
  inputMessages,
  partialCallback,
  endCallBack,
  partialThinkingCallback?,
  invokeFunctionCallback?,
) => {
  const wasBusy = pendingChatCount > 0;
  pendingChatCount += 1;
  if (wasBusy) {
    console.log(
      `[LLM] Another chat turn is active; queued turn count=${pendingChatCount - 1}.`,
    );
  }

  const execute = async (): Promise<void> => {
    await _chatWithLLMStream(
      inputMessages,
      partialCallback,
      endCallBack,
      partialThinkingCallback,
      invokeFunctionCallback,
    );
  };

  const queuedTurn = chatQueue.then(execute, execute);
  chatQueue = queuedTurn.catch(() => undefined);

  try {
    await queuedTurn;
  } finally {
    pendingChatCount = Math.max(0, pendingChatCount - 1);
  }
};

const llmServer: LLMServer = (
  process.env.LLM_SERVER || LLMServer.test
).toLowerCase() as LLMServer;

console.log(`Current LLM Server: ${llmServer}`);

// Activate LLM plugin
try {
  const llmProvider = pluginRegistry.activatePluginSync<"llm">("llm", llmServer);
  _chatWithLLMStream = llmProvider.chatWithLLMStream;
  resetChatHistory = llmProvider.resetChatHistory;
  if (llmProvider.summaryTextWithLLM) {
    summaryTextWithLLM = llmProvider.summaryTextWithLLM;
  }
} catch (e: any) {
  console.warn(e.message);
}

const isImMode = llmServer === LLMServer.whisplayim;

export { chatWithLLMStream, resetChatHistory, summaryTextWithLLM, isImMode };
