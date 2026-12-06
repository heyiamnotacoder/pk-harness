// The conversation module: the versioned system prompt with the Playbook
// catalogue and the Permission Mode, transcripts saved to the Project (D33),
// and compaction from Project records (D31).
export {
  SYSTEM_PROMPT_VERSION,
  systemPrompt,
  type SystemPrompt,
  type SystemPromptOptions,
} from "./lib/system-prompt.ts";
export {
  listTranscripts,
  readTranscript,
  startTranscript,
  TRANSCRIPT_FORMAT,
  TranscriptError,
  type RecordedEvent,
  type RecordedMessage,
  type RecordedToolResult,
  type StartTranscriptOptions,
  type Transcript,
  type TranscriptHeader,
  type TranscriptRecord,
  type TranscriptUsage,
  type TranscriptWriter,
} from "./lib/transcript.ts";
export { projectState, type ProjectStateOptions } from "./lib/project-state.ts";
export { COMPACT_AT, contextTokens, estimateTokens, nearContextWindow } from "./lib/compaction.ts";
