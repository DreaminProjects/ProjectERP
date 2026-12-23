# ProjectERP AI chatbot setup

The Assistant (chat + voice) works without AI: standard Nepali/English
commands use the built-in deterministic parser. The optional AI layer only
helps understand free-form phrasing the parser is unsure about, e.g.
"Aaja Ram le 2 ota kursi lagyo, 15 hajar pachhi dinchha re."

## Safety rules (built in)

- Provider keys live in **server environment variables only**. They are never
  sent to the browser, stored in the repo, or shown in status responses
  (the Assistant header only shows AI on/off).
- The AI only extracts intent (sale / purchase / payment / stock / balance /
  daily summary / general question). It cannot post anything: money and
  stock actions still become a DraftAction card that a person must Confirm.
- Only the user's own message is sent to the provider. Catalog, party lists,
  balances and other shop data are **not** sent; read-only answers are
  computed from your database, so figures are never invented by the AI.
- Fallback order: **Groq → Gemini → Mistral → built-in parser**. If a
  provider is down, slow, or out of free quota, chat keeps working.
- Standard commands never call the AI (saves free quota). AI calls are
  rate-limited per user (`CHAT_RATE_LIMIT_PER_MINUTE`, default 20).

## 1. Rotate any key that was pasted in chat

A key pasted into a chat, screenshot, or repo must be treated as exposed.
Delete/revoke it in the provider dashboard and create a fresh one:

- Groq: console.groq.com → API Keys
- Google AI Studio (Gemini): aistudio.google.com → Get API key
- Mistral: console.mistral.ai → API Keys

Never paste the fresh keys into chat or GitHub.

## 2. Set environment variables (server side)

Local Docker: copy the `CHAT_*` block from `platform/.env.example` into
`platform/.env` and fill in fresh keys. Deployed (e.g. Render): add the same
variables to the **inventory/API service** environment, then redeploy.

```text
CHAT_ENABLED=true
GROQ_API_KEY=<fresh key>
GEMINI_API_KEY=<fresh key>
MISTRAL_API_KEY=<fresh key>
CHAT_MODEL_GROQ=openai/gpt-oss-120b
CHAT_MODEL_GEMINI=gemini-3.8-flash
CHAT_MODEL_MISTRAL=ministral-8b-2512
CHAT_TIMEOUT_MS=20000
CHAT_RATE_LIMIT_PER_MINUTE=20
```

You may set only one provider key; the others are skipped. Model names are
env-configurable — if a provider rejects a model name (models change over
time), update the `CHAT_MODEL_*` value to a current model from that
provider's dashboard; no code change needed.

## 3. Free tiers

Groq, Gemini, and Mistral all offer free usage tiers, but limits (requests
per minute/day, tokens) change and differ per model/account. Check the
current limits in each provider dashboard. When free quota runs out, the
chat automatically falls back to the next provider and finally to the
built-in parser — it does not start charging by itself, but confirm in each
dashboard that no paid billing is enabled if you want a hard $0 guarantee.

## 4. Test phrases

With AI on (Assistant header shows "AI understanding: on"):

- `Aaja Ram le 2 ota kursi lagyo, 15 hajar pachhi dinchha re` → sale draft card
- `Supplier bata cement aayeko chha, 100 bora, 1 lakh 50 hajar` → purchase draft
- `Hijo ko bikri kasto bhayo?` → daily summary or a clarifying reply

Messages understood by AI are labelled "AI understood (provider)" in chat;
standard commands show "Basic parser". Always check the draft card before
Confirm — that check is the safety gate.

## 5. Turn it off

Set `CHAT_ENABLED=false` (or remove the keys) and restart/redeploy. Chat and
voice keep working with the built-in parser.

## Acceptance example

Typed or spoken: **"Ram le 65000 ko sofa kinyo"** (Ram bought a sofa for
Rs. 65,000) creates a **sale draft card** — Ram, Sofa, quantity 1 (editable,
since quantity was not spoken) × Rs. 65,000. Nothing is saved yet. Tapping
**Confirm & post** saves it as a real sales record in the database through
the normal posting pipeline (stock and balance effects included); Cancel
saves nothing. This sentence works even with AI off. Adding fresh keys to
the environment later needs **zero code change** — restart/redeploy and the
Assistant header flips to "AI understanding: on" automatically.
