---
name: alchemy-buy-and-build
description: Build a complete game server on Alchemy from one request, such as "a TF2 server with SourceMod, a MySQL database and FastDL in Singapore". Plans the server with add-ons and mods (plan_game_server), shows the quote, gets the user's approval or approval link, applies the plan (apply_plan) and waits until it is ready (wait_for_server). Use when the user asks an agent to buy, order, build or set up a server with add-ons such as databases, website hosting, FastDL, storage or a static IP.
---

# Buy and build a server on Alchemy

Needs the setup from the `alchemy-setup` skill, plus buying switched on (see
"Switches"). If `plan_game_server` is not in your tools, this Alchemy or MCP
server is older: use the `alchemy-deploy-server` skill instead.

## Rules

- The user keeps control of money. Never buy without showing the quote and
  getting a clear yes in this conversation.
- Prices come only from the quote or the plans page (/docs/billing). Never
  state a price from memory and never round or convert it yourself.
- If Alchemy answers `approval_required`, give the user the approval link and
  wait. Do not retry the purchase, and do not try a cheaper item on your own.
- You never see or enter card details. Payment happens on the page the link
  opens.
- Secrets created on the way (for example a database password) appear once in
  the answer. Pass them to the user marked as secret, do not store them, and
  do not show them again.

## Flow

1. **Ask.** Game, region, players, mods, add-ons. If the user does not know the
   plan, ask for "pick for me" with the player count and mods.
2. **Plan.** Call `plan_game_server`. The answer lists the steps and a quote:
   items, one-time price, monthly price, the credit balance and what the key may
   spend. Nothing is bought yet.
3. **Show the quote.** List every item with its price as given, the one-time
   total and the monthly total. Ask "Shall I buy this?". A quote expires after
   15 minutes; after that plan again (`quote_expired`).
4. **Apply.** On a yes, call `apply_plan` with the plan. Outcomes:
   - The purchase is inside the key's limits and the balance covers it: the job
     starts.
   - `approval_required`: give the user the approval link, then wait. Check the
     purchase every 10 to 30 seconds (it moves from `pending_approval` to
     `paid`), and tell the user when it went through.
   - `wallet_insufficient` or `over_key_limit`: tell the user; they top up or
     raise the limit in the dashboard, or approve through the link.
   - `not_purchasable`: that item cannot be bought here; say which one.
5. **Wait.** Call `wait_for_server` until the job is `done` (or `failed`).
   Report progress per step if it takes long.
6. **Hand back.** The connect address, the panel link, each add-on's details
   (database host and name, FastDL URL) and any one-time secrets.

If a step fails, give the error `code`, its message and the `next` hint from
the answer, then stop and ask.

## Switches

Buying is off until the user turns on all three:

- `ALCHEMY_MCP_ACTIONS=1` and `ALCHEMY_MCP_PURCHASES=1` in the MCP server's
  `env` block.
- The `billing.purchase` permission on the API key, with a spend policy (off,
  ask every time, or amounts per purchase and per month), set by the account
  owner under **Account, API keys**.

Without them you can still plan and quote. Then the user buys in the dashboard.

## Routes (for SDK or REST)

`POST /api/stacks/plan`, `POST /api/stacks/apply`, `GET /api/stacks/{id}`,
`POST /api/purchases/quote`, `POST /api/purchases` (send an `Idempotency-Key`
header; the same key and body never buys twice), `GET /api/purchases/{id}`.

Guide: /docs/ai-agents/build-with-an-agent on the Alchemy docs site.
