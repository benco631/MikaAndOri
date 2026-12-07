# Claude setup (optional)

Without Claude, the app uses the built-in Hebrew rule parser (`NLU_MODE=rules`). It covers common phrasings and is what the tests use.
Claude adds robustness for free-form or unusual replies ("נבוא עם הקטנה", typos, long messages).

## What Claude does and doesn't do

* Claude receives **one guest message** plus a one-line hint about which question was asked. It returns JSON matching `InterpretationSchema` (`src/lib/conversation/types.ts`), using structured outputs (`client.beta.messages.parse` + `zodOutputFormat`).
* Claude has **no tools** and **cannot change anything**. The deterministic engine decides the next step, and the database is written only by the engine.
* The guest text is fenced as untrusted data. Instructions inside it are ignored.
* Model: `claude-opus-5-5` (override with `ANTHROPIC_MODEL`), effort `low`, with server-side refusal fallback enabled (`fallbacks: "default"`).

## Enable it

1. Credentials:
   * **On your own machine:** run `ant auth login` (Anthropic CLI, browser sign-in to a Claude Console account). The SDK picks up the profile automatically, and no key is stored in `.env`. **Or** create an API key at console.anthropic.com → API keys and set `ANTHROPIC_API_KEY`.
   * **On a server / Docker:** use an API key in `ANTHROPIC_API_KEY`.
2. Set `NLU_MODE=claude` and restart the web and worker.
3. The header shows "הבנת שפה: Claude". The guest page shows, for each inbound message, the detected intent and its source (`claude`, `rules`, or `rules_fallback`).

## Cost controls

* **Settings → "מקסימום פניות ל-AI ביום"**: a daily cap. When it's reached, the app silently uses the rule parser.
* Short yes/no/thanks/opt-out replies never call the model.
* Any API error, rate limit, refusal, or invalid JSON → rule parser fallback (never a crash, never a guess).
* "יומן ותור" shows today's AI call count.
