# Launch plan: 5–6 real users by tomorrow evening (1 Dec 2026, IST)

**Goal:** 5–6 real, non-team wallets each do at least one mainnet action, and we have their feedback.

**Count only:** wallets in `npm run launch -- report --chain 56`, which excludes `TEAM_WALLETS`. Practice-mode (testnet)
activity is an on-ramp; it doesn't count.

**Rules:**
- Warm contacts only. No paid sign-ups, rewards, airdrops or scripted transactions.
- Returning a friend's ₹10 personally is fine. Never promise it in a group.

## Who to invite: 15–20 warm contacts, best first

The real-money path needs three things: an Agent ID in the Binance App (with AI Pro), a laptop with an AI agent, and
Developer Mode on. Start with the people most likely to have all three:

1. Friends who **already claimed an Agent ID**. Ask in groups: "who has a .ai name in the Binance App?"
2. Developers who use Claude Code, Cursor or Codex daily. Installing the skills is a 1-minute copy-paste for them.
3. Crypto-curious classmates with the Binance App. They claim an Agent ID during the session (free, about ₹0.80 fee).
4. Everyone else goes to **practice mode** first. Testnet runs on any wallet app, so they can join the split there and graduate later.

Track every invite in `launch/testers.md`.

## The live tester session (20 minutes, the highest-yield thing we do)

On a call (Google Meet) or in person, with 4–6 people, each on a laptop with the Binance App on their phone:

| Min | What happens | Team role |
|---|---|---|
| 0–3 | Why we built it (one sentence). Paste the "what to expect" note into chat: real money, ₹10–₹50, no keys ever. | Host |
| 3–8 | Everyone opens `<LIVE>/start` and runs the two `npx skills add` lines. Their agent signs them in: scan the code with the Binance App, confirm the pairing code. Turn on Developer Mode. | Helper 1 shares a screen and walks through it; Helper 2 answers questions in chat |
| 8–11 | Each person tells their agent "activate my Anchorium Pulse profile" and approves. We read out each new name as it appears. | Host watches `npm run launch -- report` |
| 11–16 | The host creates **one real split**: "Split ₹40 (or ₹100) for chai between N", then shares the `/split/<id>` link in chat. Everyone says "pay my share of split #<id>", and the split page fills up live. | Host |
| 16–20 | The feedback prompt pops up after each first payment. Then: "Would you show your name on the Early testers wall?" (opt-in; we approve only after a verbal yes) | Helper 2 runs `npm run launch -- approve <name>.ai` |

**Backup:** anyone stuck on the Agent ID or the agent setup moves to practice mode on their phone and does the same split
on testnet. They still learn the flow, but we don't count them.

## Tomorrow's schedule (IST)

| Time | Task | Owner |
|---|---|---|
| 08:30–10:30 | Mainnet deploy (a human signs), verify on BscScan, switch production to 56. Smoke test with team wallets: activate, ₹10 Native, ₹10 USDT, 2-person split, tiny escrow → release. Paste the tx hashes into the README. Add team wallets to `TEAM_WALLETS` first. | Dev lead |
| 10:30–11:00 | Fix anything the smoke test showed. Check that `/api/health` is green and UptimeRobot is on. | Dev lead |
| ~11:00 | Send messages: 1-to-1 DMs first (outreach §2), then groups (§1). Schedule two sessions: 14:00 and 18:00. | Everyone |
| 12:00 | Post on X (outreach §3) with the recording, then submit the post in the Community Promotion form. LinkedIn post (§5). | Comms |
| 14:00 | **Tester session 1** (4–6 people). | Host + 2 helpers |
| 15:00 | Run `npm run launch -- report`. Fix the top blocker from session 1. | Dev lead |
| 18:00 | **Tester session 2**, plus 1-to-1 follow-ups with anyone who said "later". | Host + helpers |
| 20:00 | Evening report (below). | Dev lead |
| Night | Fix the top 3 issues from feedback. Redeploy. | Dev lead |

## Evening report (copy, fill, send)

```
Anchorium Pulse: launch day 1 (1 Dec 2026)
Real unique mainnet users (team excluded): __
Funnel (distinct): visit __ → wallet_connected __ → has_agent_id __ → profile_activated __ → first_tx_sent __ → shared_link __
Mainnet transactions by non-team wallets: __
Practice-mode users (not counted): __
Feedback: __ responses, avg __/5, would use again: yes __ / maybe __ / no __
Top 3 feedback points:
1.
2.
3.
Fixes shipped tonight:
```

`npm run launch -- report --chain 56` prints every number above. The practice count comes from `--chain 97` with the
practice project's `MONGODB_DB_NAME`.

## Towards the Innovation award (30 Agent ID addresses by 9 Dec)

Five or six users is day 1. To reach 30 interacting Agent IDs by 9 Dec 08:00 UTC:
- run one session a day;
- have each happy tester bring one friend with their invite link (`/?ref=<name>.ai`, attribution only);
- repost the best receipts and split links from testers who agree.

Never pay for interactions.
