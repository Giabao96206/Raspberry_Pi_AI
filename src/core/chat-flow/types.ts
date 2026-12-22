import { StreamResponser } from "../StreamResponsor";
import type { WhisplayIMApprovalRequest } from "../../device/im-bridge";
import type { SystemActionRequest } from "../../config/system-tools";
import type { TaskEvent } from "../device-tasks";
import type { GmailNotificationContext } from "./gmail-notification";

export type FlowName =
  | "sleep"
  | "camera"
  | "music"
  | "listening"
  | "wake_listening"
  | "asr"
  | "answer"
  | "image"
  | "approval"
  | "external_answer"
  | "gmail_notification"
  | "system_confirmation"
  | "device_task_event";

export type FlowStateHandler = (ctx: ChatFlowContext) => void;

export interface ChatFlowContext {
  currentFlowName: FlowName;
  recordingsDir: string;
  currentRecordFilePath: string;
  asrText: string;
  streamResponser: StreamResponser;
  partialThinking: string;
  thinkingSentences: string[];
  answerId: number;
  enableCamera: boolean;
  knowledgePrompts: string[];
  wakeSessionActive: boolean;
  wakeSessionStartAt: number;
  wakeSessionLastSpeechAt: number;
  wakeSessionIdleTimeoutMs: number;
  wakeRecordMaxSec: number;
  wakeEndKeywords: string[];
  endAfterAnswer: boolean;
  pendingExternalReply: string;
  pendingExternalEmoji: string;
  pendingExternalImageUrl: string;
  pendingExternalChime?: boolean;
  lastUserRequest?: { text: string; at: number };
  pendingApprovalRequest: WhisplayIMApprovalRequest | null;
  pendingSystemAction?: SystemActionRequest;
  handleSystemConfirmationReply?: (text: string) => boolean;
  cancelSystemConfirmation?: () => void;
  pendingDeviceTaskEvent?: TaskEvent;
  handleDeviceTaskReply?: (text: string) => boolean;
  cancelDeviceTaskEvent?: () => void;
  pendingGmailMessageId?: string;
  pendingGmailNotificationReply?: string;
  gmailNotificationContext?: GmailNotificationContext;
  handleGmailNotificationReply?: (text: string) => boolean;
  cancelGmailNotification?: () => void;
  currentExternalEmoji: string;
  isFromWakeListening: boolean;
  enterMusicAfterAnswer: boolean;
  musicDisplayText: string;
  toolDisplayText: string;
  answerDisplayText: string;

  transitionTo: (flowName: FlowName) => void;
  composeAnswerDisplayText: (text?: string) => string;
  updateAnswerDisplayText: (text: string) => void;
  appendToolCallDisplay: (functionName: string) => void;
  finishToolCallDisplay: (functionName: string) => void;
  keepCommandToolDisplayRunning: (jobId: string) => void;
  finishCommandToolDisplay: (jobId: string) => void;
  resetToolCallDisplay: () => void;
  recognizeAudio: (path: string, isFromAutoListening?: boolean) => Promise<string>;
  partialThinkingCallback: (partialThinking: string) => void;
  startWakeSession: () => void;
  endWakeSession: () => void;
  shouldContinueWakeSession: () => boolean;
  shouldEndAfterAnswer: (text: string) => boolean;
  streamExternalReply: (text: string, emoji?: string) => Promise<void>;
}
