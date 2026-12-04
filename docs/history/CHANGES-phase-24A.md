# Phase 24A: AI provider layer

Written without a runner or CI. Nothing was built or run. No real provider was called.

New: one interface for three AI providers (OpenAI, Anthropic, Gemini) over plain fetch (no SDK), with structured JSON answers, image description and (OpenAI) transcription; every failure classified as transient, permanent or auth; retry with backoff and jitter; a circuit breaker per provider and model; one fallback. No key, prompt or provider text ever appears in an error.

Not here: the gateway, the tables, prices and cost, kill switch and budget checks (24B), prompt versions (25). No model names are chosen.

See PROJECT-BRIEF.md items 253 to 257. The provider request shapes must be checked once with a real key (item 255).
