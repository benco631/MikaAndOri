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

## What it costs (estimate; check the Console usage page for real numbers)

Every non-trivial guest message is one request: about 600 input tokens (instructions plus the message) and a short JSON answer.
With `effort: "low"`, assume up to about 400 output tokens including thinking.

| Model (`ANTHROPIC_MODEL`) | Price per MTok (in / out) | ≈ per message | 300-guest wedding (≈ 900 calls) | Worst case per day at the 1,000-call cap |
|---|---|---|---|---|
| `claude-opus-5-5` (default) | $4 / $20 | ≈ $0.01 | ≈ $9 | ≈ $10 |
| `claude-sonnet-5-5` | $2 / $10 | ≈ $0.005 | ≈ $4.5 | ≈ $5 |
| `claude-haiku-5-5` | $0.10 / $0.50 | ≈ $0.0003 | ≈ $0.25 | ≈ $0.30 |

* Most RSVP replies are short and handled by the free rule parser even in Claude mode ("כן", "תודה", buttons), so real usage is usually lower.
* Opus and Sonnet requests opt into **server-side refusal fallback** (`fallbacks: "default"`). If a request is declined, Anthropic reruns it on another model, billed at **that** model's rates. Haiku has no server-side fallback, so the app omits the parameter for Haiku models (it would be rejected).
* For this task (classifying short Hebrew replies into a fixed schema), Haiku 5.5 is very likely good enough at a small fraction of the cost. Switch only after comparing it on your own guests' replies in the simulator.
* Requests time out after 20 seconds with one retry. On timeout the guest still gets an answer, from the rule parser.
* Credentials: `ant auth login` on your own machine, or `ANTHROPIC_API_KEY`. An empty `ANTHROPIC_API_KEY=""` line is ignored, so it can't hide a signed-in profile.
* Nothing is billed while `NLU_MODE=rules` (the default). The test suite never calls the API: the SDK is mocked.
