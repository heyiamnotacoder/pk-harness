# Provider connections are our own, not pi-ai

The harness is written from scratch, including its connections to AI providers. pi-ai (MIT) was considered: it covers about 35 providers, has Sign in with ChatGPT built in and imposes no agent loop. We chose not to depend on it because the harness is meant to be its own project rather than a layer over pi, and pi-ai's API changes quickly (1.0 to 1.8 between October and December 2026).

## Consequences

- We implement and maintain each provider connection ourselves, so version 1 supports only Anthropic, OpenAI and OpenAI-compatible services. The vendors' official kits (`@anthropic-ai/sdk`, `openai`) handle requests and streaming; they carry no agent logic. OpenAI's Sign in with ChatGPT flow is ours.
- Provider connections sit behind one interface inside the harness, so adding a provider never touches the agent loop.
