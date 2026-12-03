---
status: superseded (2026-12-03) by the decision to build our own lightweight CLI harness instead of a GUI over Claude Code; see ROADMAP D9
---

# Drive the user's unmodified `claude` program, not the Agent SDK with subscription login

Users power the app with their own AI subscription. Anthropic's terms, checked 2026-12-03, do not let third-party apps offer Claude.ai login or route requests through a user's plan credentials, Agent SDK products included, unless Anthropic approves; the stated exception is a user signing in to the unmodified Claude Code program themselves. So the app runs the user's installed `claude` in headless streaming mode, never handles credentials, and supports an API key as a fallback. We will apply for Anthropic's approval and move to the Agent SDK if granted.

## Consequences

- Anthropic plans to make `--bare` the default for headless runs, and bare mode ignores subscription logins. The API-key path must stay first-class in case that breaks the subscription path.
- Codex is reached through `codex app-server`; OpenAI permits "Sign in with ChatGPT" for open-source and locally run projects.
- Every Agent sits behind an adapter so the rest of the app does not depend on which one is in use.

## Sources

- https://code.claude.com/docs/en/agent-sdk/overview
- https://code.claude.com/docs/en/legal-and-compliance
- https://code.claude.com/docs/en/headless
- https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt
