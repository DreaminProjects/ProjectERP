# ProjectERP pitch demo — safe script (Krishna, tomorrow)

Goal: show supervised automation a shopkeeper trusts — chat/voice drafts the
record, owner confirms, nothing posts by itself. Demo only what is verified
below. Total run: ~5 minutes.

## Before the client arrives (15 min, do not skip)

1. Open https://projecterp-web.vercel.app/login and sign in as Kalika
   Furniture owner. Hard-refresh (Cmd+Shift+R). If the first load is slow,
   the free backend was asleep — open it once, wait a minute, refresh.
   Do this BEFORE the meeting so the wake-up never happens live.
2. Pre-create in the dashboard (Catalog / People), so the demo never hits
   a "not in catalog" card:
   - Product **Sofa**, unit pcs, sale price 65000, stock at least 5
     (record a purchase first if stock is 0).
   - Product **Chair**, unit pcs, sale price 7500, stock at least 20.
   - Customer **Ram**.
3. Open the floating assistant (bottom-right), tap **Clear** so the chat
   starts clean. Check the status pill: AI understanding on is a bonus;
   every sentence below also works on the basic parser.
4. Phone + laptop both signed in if possible. Voice works best in Chrome.

## The demo, in order (type these; voice optional on the starred ones)

1. **Greeting** — `namaste`
   Assistant greets and offers suggestions. Line: "It talks like your staff,
   in Nepali or English."
2. **Stock question** — `Chair kati chha?`
   Answers real stock + price from data. Line: "No report digging — just ask."
3. **Sale by chat** — `Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance`
   Draft card: 20 × Rs. 750 = Rs. 15,000, Paid Rs. 5,000, Balance Rs. 10,000.
   Point at the card: "It understood quantity, total and advance. Nothing
   is posted yet — the owner checks, then confirms." Tap **Confirm & post**.
4. **Balance** — `Ram ko baki kati chha?`
   Shows Ram's udharo including the Rs. 10,000 just posted. Line: "Udharo
   hisab always current, no notebook."
5. **Voice sale** ⭐ — push-to-talk, say clearly:
   "Ram le pachas hajar ko sofa kinyo" (or type `Ram le 50000 ko sofa kinyo`).
   Draft card appears; say/type `confirm gara` to post by voice/text.
   Line: "Staff can speak; the owner still approves every rupee."
6. **Daily summary** — `Aja ko hisab`
   Sales/purchases/cash/udharo for today, with WhatsApp share option.
   Line: "End of day, one question — hisab ready."
7. **Safety close** — `kun stock sakina lagyo?` (low stock), then:
   "Every money/stock record needs owner Confirm. The assistant does the
   typing; you keep control. That is why it is safe for a real shop."

## What NOT to demo

- **Supplier bill scanner / Business insights** (mobile panel actions):
  placeholders, not built yet. Do not tap them. If asked: "Coming next —
  photo of supplier bill becomes a purchase draft, same confirm flow."
- **Arbitrary Devanagari voice sentences**: speech recognition mangles
  names/products (सफा for सोफा). Demo voice only with the rehearsed
  sentence above; type everything else.
- **Trial request / admin pricing pages** unless the client asks price.
  If asked: Starter NPR 499, Business 999, Enterprise 1,999 / month; New Year offer first 3 paid months NPR 250/500/1,000 after the 15-day trial.
- Do not claim "fully autonomous AI". Claim: supervised assistant,
  confirm-before-post. It is true and it is the selling point.

## If something misfires live (recovery lines)

- Wrong draft card: "See — this is why Confirm exists. We cancel, nothing
  posted." Tap **Cancel draft**, retype the sentence slowly.
- "Product not in catalog" card: "New product? It asks instead of guessing."
  Tap the suggested product (Did you mean…?) or Create & continue.
- Assistant asks "kati ota?": just answer `2 ota` / `दुईवटा` — it resumes.
- Slow first reply: "Free demo server waking up — in your shop plan it
  stays on." Wait, do not re-send repeatedly.
- Voice hears nothing: switch to typing without apology:
  "Typing works the same; voice is for the counter."
- Anything unexpected: Clear chat, return to step 2 (`Chair kati chha?`).
  Never debug live, never open settings/env in front of the client.

## After the demo

- Ask which pain is biggest: udharo tracking, stock, or daily hisab.
  Offer the 15-day trial (Request trial page; you approve in /admin).
- Note every sentence the client tried that failed — send them to Muse
  the same day; they become acceptance tests.

## Update 2026-12-23 night — controls, attendance, payments due

- All dropdowns/calendars are custom design-system controls (no native
  browser widgets). Calendar shows AD dates with today highlighted.
- Employees & attendance: last-5-days grid ending today; tick = auto-save,
  full-time 8 hrs default editable per day, previous days editable.
- "Payees & partial pay" is now **Payments due**: salary dues on employees,
  supplier dues auto-listed from open purchases. No separate payee creation.
- Settings shows real workspace/plan info; IRD & sync center honestly shows
  CBMS **not connected** — do not claim IRD sync in the pitch.
- Session auto-refreshes silently (15-min tokens); no expired-token banners.
