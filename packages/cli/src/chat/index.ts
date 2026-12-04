// The terminal chat (D23, D26): renders a session's event stream with Ink and
// sends the user's keys back to it. Ink only renders; the interface is ours.
export { Chat, type ChatProps } from "./lib/chat.ts";
export { runChat, type ChatTerminal } from "./lib/run.ts";
