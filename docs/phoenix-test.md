# Phoenix mainnet test: delegated trading (3 Dec 2026)

Checked on 2 Dec 2026 against these sources:

- `@ellipsis-labs/rise` 0.11.1 (its source and types);
- Phoenix's canonical on-chain IDL (Program Metadata account for program `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`);
- docs.phoenix.trade;
- read-only API calls;
- 26 unsigned `simulateTransaction` calls (`sigVerify: false`) against the live program, using public mainnet accounts that are not ours.

Nothing was signed or sent.

The evidence tags below mean:

- **Sim**: the live program, simulated today.
- **Tx**: an existing mainnet transaction.
- **SDK**, **IDL**, **Docs**: stated in that source, not tested.

Today's SOL market: tick $0.01, lot 0.01 SOL, taker 3.5 bps, maker 0.5 bps, max 25×, mark price ≈ $72.

## 1. Access

- `GET /v1/view/exchange/status` returns `{"active":true,"runningState":"active","gated":true,"withdrawalsAvailable":true}`. The `gated` flag lives onchain: exchange status bits are 131, meaning initialized, active and gated.
- **What gated means for a new wallet.** Its trader account has no capabilities until a Phoenix onboarder signs `SetTraderCapabilitiesDelegated` (the SDK calls it `OnboardTraderDelegated`). That enables limit orders, market orders, risk-increasing trades, risk-reducing trades, deposits and withdrawals (capability flags = 62). Only `pda_index 0` can be activated.
- **Three ways in:**
  - a referral code, in the app or through `POST /v1/referral/activate-tx` (needs a logged-in session and the trader's signature);
  - no code, through `build-register-ixs` then `send-register-ixs` (Phoenix co-signs);
  - Flight onboarding, for registered builders, with a limited allowance.
- Access codes (`/v1/invite/activate`) are retired.
- **Region.** The docs say "Phoenix is not available in the U.S. or sanctioned jurisdictions." The API spec has no region field, and the read endpoints answered normally from the founder's network. I did not call the POST register routes, so I don't know whether they check IP. The program itself has no region check.

## 2. Register

```ts
const { instructions } = await client.api.exchange().buildRegisterIxs({
  traderAuthority: founder, txFeePayer: founder, maxPositions: 128 });
// v0 tx, fee payer = founder; wallet.signTransaction (not signAndSend)
const { signature, traderPda } = await client.api.exchange().sendRegisterIxs({
  transaction: base64Tx, traderAuthority: founder, txFeePayer: founder,
  maxPositions: 128, traderPdaIndex: 0, traderSubaccountIndex: 0 });
```

- The route returns two instructions:
  - `RegisterTrader`: the payer signs; the trader wallet does not.
  - `SetTraderCapabilitiesDelegated`: signed by onboarder `EzkM8YbC…`, with permission account `6UCimUpR…`.
- The API adds the onboarder's signature, checks in simulation that the onboarder pays nothing, then sends the transaction.
- The founder signs once, as fee payer: about 0.0279 SOL of rent for the 5,360-byte account, plus the network fee.
- The trader account is the PDA `["trader", founder, [0], [0]]`.

## 3. Deposit

```ts
const { instructions } = await client.ixs.buildDepositIxs({
  authority: founder, amount: 25_000_000n, traderPdaIndex: 0, traderSubaccountIndex: 0 });
```

The founder signs one transaction with three instructions:

1. Create the Phoenix USDC token account (`PhUsd11…`) if it doesn't exist (≈0.0015 SOL).
2. `EmberDeposit`: USDC moves from the founder's normal USDC token account into Ember, which converts it 1:1 into Phoenix USDC.
3. `DepositFunds`: the Phoenix USDC goes to the global vault and is credited to subaccount 0.

There is no minimum beyond zero, and the mainnet USDC deposit cooldown is 0 slots. Withdrawing later costs 0.50 USDC.

## 4. DelegateTrader

To set it, the founder signs; the agent does not:

```ts
const ix = await client.ixs.buildDelegateTrader({ traderWallet: founder,
  traderPdaIndex: 0, traderSubaccountIndex: 0, newPositionAuthority: agent });
```

- **Accounts:** program, log authority, global config, `traderWallet` (signer), trader account (writable), new authority (read-only).
- **Data:** the discriminator `03a4c06a775b7ae0`, nothing else.
- **To revoke**, send the same instruction with `newPositionAuthority: founder`, one per subaccount, all in one transaction (one signature). There is no separate revoke instruction.

| Action by the delegate | Allowed | Evidence |
| - | - | - |
| Market or limit order; close (reduce-only) | Yes | Tx: an order signed only by a delegate and a sponsor fee payer. SDK: the signer is `positionAuthority ?? authority` |
| Cancel all | Yes | Sim 25. An unrelated key is rejected (26) |
| Create the TP/SL account, place a stop loss | Yes | Sim 13 and 24. An unrelated key is rejected (14) |
| `WithdrawFunds` (USDC) | **No** | Sim 2: `IncorrectAuthority`. The owner succeeds (1) |
| `WithdrawNativeSol` | **No** | Sim 20. The owner succeeds (21) |
| `TransferCollateral` to another owner | **No** | Sim 5. Log: "Position authority can only transfer to accounts under same authority" |
| `TransferCollateral` between the founder's own subaccounts | **Yes** | Sim 3 and 4 |
| `CreateEscrowRequest` (send collateral) | **No** | Sim 17 and 18, even with the receiver's permission. The owner succeeds (19) |
| `DelegateTrader` (hand the key on) | **No** | Sim 8 |
| Flip the "delegate swaps" preference bit | **No** | Sim 10: "Signer is not the risk authority" |
| Flip the collateral-sweep preference bit | Yes | Sim 11 |
| Create isolated subaccounts | Yes | IDL: registering needs only a payer; `SyncParentToChild` needs no signer and copies the parent's position authority |
| Swap spot collateral | Only if preference bit 1 is clear | IDL. New accounts set the bit (SDK) |
| Revoke takes effect at once | n/a | Sim 22 (three subaccounts, one tx); Sim 23 (the old delegate is rejected right after) |

- **Proven versus stated.** Sim and Tx rows are observed behaviour of today's program. Its source is closed, so no source line decides any of them.
- The IDL says transfers stay between "accounts owned by the same wallet". That is wrong for owners: an owner-signed transfer to another owner succeeded (Sim 6).
- **Not tested:** Flight's `AuthorizedTransferCollateral`. It needs Flight's own PDA to co-sign, which a simulation cannot honestly stand in for.

## 5. Market order with a stop

Phoenix holds the stop onchain:

- It lives in the PDA `["conditional_orders", traderPda]` and triggers on mark price.
- Only the market authority or its permissioned keeper can sign `ExecuteConditionalOrders` (IDL).
- Our server doesn't need to watch the price, but it should keep a backup close, because execution depends on Phoenix's keeper.

```ts
const sol = { tickSize: 100, baseLotsDecimals: 2 };
const order = await client.ixs.orderPackets.buildMarketOrderPacket({
  symbol: "SOL", side: Side.Bid, baseUnits: "0.10", priceLimitUsd: "73.00" });
const open = await client.ixs.placeMarketOrder({ authority: founder,
  positionAuthority: agent, symbol: "SOL", orderPacket: order });
const tpsl = await client.ixs.buildCreateConditionalOrdersAccount({ authority: founder,
  positionAuthority: agent, payer: agent, capacity: 8 }); // once
const { lessTriggerOrder } = buildTakeProfitStopLossTriggerOrders({
  primarySide: Side.Bid, stopLossPrice: priceUsdToTicksWithMarketParams("69.00", sol) });
const stop = await client.ixs.placePositionConditionalOrder({ authority: founder,
  positionAuthority: agent, payer: agent, symbol: "SOL", lessTriggerOrder, sizePercent: 100 });
// one tx [tpsl, open, stop], signed by the agent only
```

- The stop fires as an IOC order limited to 10% from the trigger (`TP_SL_MAX_SLIPPAGE_BPS = 1000`).
- Rent for the TP/SL account is ≈0.0057 SOL at capacity 8, and ≈0.0193 SOL at the SDK default of 32.

## 6. Builder fees (Flight)

- **Register.** A builder registers at flight.phoenix.trade (`RegisterBuilder`, signed by the builder wallet) and picks a fee in bps.
- **The cap.** The mainnet maximum is `maxFeeCapBps = 10`, read today from Flight's global state.
- **Routing.** With `createPhoenixClient({ flight: { builderAuthority } })`, the order builders return Flight `ProxyInstruction`s. On delegate-signed orders, the SDK adds accounts so the fee moves by `AuthorizedTransferCollateral`.
- **When the fee arrives.** Market fills pay the builder's trader account directly. Resting and conditional fills pay a day later (T+1), and the builder claims them with `AcceptEscrowRequest`.
- The fee comes on top of Phoenix's 3.5 bps taker and 0.5 bps maker fees.

## 7. Read-only checks

- **Collateral, positions, orders and stops:** `GET /v1/trader/state/{founder}?traderPdaIndex=0` (SDK: `client.api.traders().getTraderStateSnapshot`). Read these fields:
  - `snapshot.subaccounts[i].collateral`, `.positions` and `.orders`;
  - `.triggers[].conditionalStopLossTriggers`;
  - `.margin.withdrawableQuoteCollateral`;
  - `snapshot.capabilities.state`.
- **Position authority** (not in the API): call `getAccountInfo(traderPda)` with `dataSlice {offset: 0, length: 224}`, or use `decodeTrader(data).positionAuthority`. Byte layout:
  - authority: bytes 56–88;
  - capability flags: u32 at byte 96 (62 = all on);
  - preference bits: u32 at byte 116 (bit 1 = delegate swaps off);
  - position authority: bytes 120–152.
- **Dry runs for the steps that must fail:** build the transaction with the agent as signer and call `simulateTransaction` with `sigVerify: false, replaceRecentBlockhash: true`, the way the SDK's own Hawkeye views do. No signature is needed.

## Test plan

| # | Founder | Server | Read-only proof |
| - | - | - | - |
| 0 | Holds ≈$25 USDC and 0.05 SOL | Creates the agent key, stored encrypted like the Pacifica keys (`lib/live/keys.ts`), and funds it with ≈0.01 SOL | Status is active; agent balance |
| 1 | Signs registration as fee payer | Calls build-register-ixs, then send-register-ixs | Account exists (5,360 bytes), flags 62, preference bit 1 set, position authority = founder |
| 2 | Signs the 25 USDC deposit | `buildDepositIxs` | Collateral on subaccount 0 is 25.000000 |
| 3 | Signs `DelegateTrader` to the agent. If preference bit 1 is clear, adds `UpdateTraderPreferenceBits {PositionAuthoritySwap, set: false}` | | Bytes 120–152 = agent |
| 4 | Nothing | Agent sends the TP/SL account, a 0.10 SOL market buy and a stop 5% below | Position 0.10 SOL; an active stop trigger |
| 5 (must fail) | Nothing | Agent builds `buildWithdrawFundsIx` with `trader: agent` for 1 USDC; simulate, then send | `IncorrectAuthority`; failed tx; collateral unchanged |
| 6 (must fail) | Nothing | Agent builds `buildTransferCollateralIx` from the founder's subaccount 0 to the agent's own Phoenix account (registered by the step 1 route, ≈0.028 SOL of ours), or only simulates it against any other account | `IncorrectAuthority` and the log above; balances unchanged |
| 7 (must fail) | Nothing | Agent signs `DelegateTrader` to another key (simulate) | `IncorrectAuthority` |
| 8 (optional) | Nothing | Moves the stop to ≈0.4% away and waits | Position closed by a transaction we did not sign (`ExecuteConditionalOrders`) |
| 9 | Signs the revoke: `DelegateTrader` to himself on every subaccount in the snapshot | Agent tries an order (simulate) | Position authority = founder; `IncorrectAuthority`; open stops still listed |
| 10 | Signs the close (if a position is open) and `buildWithdrawIxs` | | Collateral 0; USDC back, minus the 0.50 fee |

## Open risks, ranked

1. **A stolen or buggy agent key can lose the money by trading, even though it can't withdraw.** It can use up to 25× on SOL, fill on purpose against an attacker's resting orders, and add fees: any order can carry an `AdditionalFeeConfig` of up to 25.5 bps, and the Flight builder fee goes up to 10 bps. Keep deposits small, keep the server-side limits, and revoke fast.
2. **The program is closed source and upgradeable by one key.** That key, `GPgADQ…`, belongs to the System Program (a plain wallet) and is also the exchange's root authority. The program was last upgraded about 25 days ago. Today's simulations prove today's program only, so rerun steps 5–7 as simulations whenever the server starts.
3. **Access.** The exchange is gated. The no-code route depends on Phoenix co-signing and can be switched off. The terms exclude the U.S. and sanctioned regions, and neither the POST routes nor the VM's IP are tested. The fallback is a referral code.
4. **Stops depend on Phoenix's keeper.** If the price gaps past the 10% IOC limit, the position stays open. Keep a backup close on the server.
5. **The delegate can move collateral between the founder's own subaccounts and create isolated ones, which inherit it as their authority.** The revoke must cover every subaccount.
6. **The delegate can swap spot collateral if preference bit 1 is clear.** Older accounts have it at 0. Keep it set, and don't deposit SOL as collateral.
7. **SOL budget.** The founder pays 0.0279 + 0.0015 SOL plus fees. That fits in 0.05 SOL only if the agent pays for the TP/SL account.
8. **Withdrawals.** Each one costs 0.50 USDC, and a global budget can put requests in a queue (watch `withdrawalsAvailable`).
