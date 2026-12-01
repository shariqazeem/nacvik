# Phoenix mainnet test: delegated trading (3 Dec 2026)

Checked 2 Dec 2026 from:

- the `@ellipsis-labs/rise` 0.11.1 source;
- Phoenix's on-chain IDL for `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`;
- docs.phoenix.trade and read-only API calls;
- 26 unsigned simulations of the live program on public accounts that are not ours.

Nothing was signed or sent.

Evidence tags: **Sim** = simulated today; **Tx** = a real mainnet transaction; **SDK** / **IDL** = stated there, untested.

SOL market: tick $0.01, lot 0.01 SOL, taker fee 3.5 bps, max 25×, price ≈ $72.

## 1. Access

- `GET /v1/view/exchange/status` returns `{"active":true,"gated":true,"withdrawalsAvailable":true,…}`. The gated flag is stored onchain.
- **Gated** means a new account can't trade, deposit or withdraw until a Phoenix onboarder signs `SetTraderCapabilitiesDelegated`. Only `pda_index 0` can be activated.
- **Ways in:**
  - a referral code, in the app or through `/v1/referral/activate-tx`;
  - no code, through `build-register-ixs` then `send-register-ixs` (Phoenix co-signs);
  - Flight onboarding, for registered builders.
- Access codes are retired.
- **Region:** the docs say Phoenix "is not available in the U.S. or sanctioned jurisdictions." The API spec has no region field, and the read endpoints answered normally from the founder's network. The POST register routes were not called, so whether they check IP is unknown.

## 2. Register

```ts
const { instructions } = await client.api.exchange().buildRegisterIxs({
  traderAuthority: founder, txFeePayer: founder, maxPositions: 32 });
// v0 tx, fee payer = founder; wallet.signTransaction, not signAndSend
const { signature, traderPda } = await client.api.exchange().sendRegisterIxs({
  transaction: base64Tx, traderAuthority: founder, txFeePayer: founder,
  maxPositions: 32, traderPdaIndex: 0, traderSubaccountIndex: 0 });
```

- The route returns `RegisterTrader` (only the payer signs) and `SetTraderCapabilitiesDelegated`, signed by the onboarder named in `traderOnboarder`.
- The API adds the onboarder's signature, checks in simulation that the onboarder pays nothing, and sends.
- The founder signs once, as fee payer: ≈0.0084 SOL rent at 32 positions (≈0.0279 at 128), plus the network fee.
- Trader account: PDA `["trader", founder, [0], [0]]`.

## 3. Deposit

```ts
const { instructions } = await client.ixs.buildDepositIxs({
  authority: founder, amount: 25_000_000n, traderPdaIndex: 0, traderSubaccountIndex: 0 });
```

- The founder signs three instructions:
  1. create the Phoenix USDC token account (`PhUsd11…`, ≈0.0015 SOL);
  2. `EmberDeposit`: converts USDC 1:1 from the founder's normal USDC token account;
  3. `DepositFunds`: moves it to the vault and credits subaccount 0.
- No minimum beyond zero. Mainnet deposit cooldown: 0 slots. Each withdrawal costs 0.50 USDC.

## 4. DelegateTrader

The founder signs; the agent does not:

```ts
const ix = await client.ixs.buildDelegateTrader({ traderWallet: founder,
  traderPdaIndex: 0, traderSubaccountIndex: 0, newPositionAuthority: agent });
```

- **Accounts:** program, log authority, global config, `traderWallet` (signer), trader account (writable), new authority (read-only).
- **Data:** the discriminator `03a4c06a775b7ae0` only.
- **To revoke**, send the same instruction with `newPositionAuthority: founder`, one per subaccount, all in one transaction.

| Delegate tries | Allowed | Evidence |
| - | - | - |
| Market order; limit order and close | Yes | Tx: a market order signed only by a delegate and a sponsor. SDK for limit orders |
| Cancel all | Yes | Sim. An unrelated key is rejected |
| TP/SL account and stop loss | Yes | Sim. An unrelated key is rejected |
| `WithdrawFunds`, `WithdrawNativeSol` | **No** | Sim: `IncorrectAuthority`. The owner succeeds |
| `TransferCollateral` to another owner | **No** | Sim. Log: "Position authority can only transfer to accounts under same authority" |
| `TransferCollateral` between the founder's own subaccounts | **Yes** | Sim |
| `CreateEscrowRequest` | **No** | Sim, even with the receiver's permission. The owner succeeds |
| `DelegateTrader` (pass the key on) | **No** | Sim |
| Change the delegate-swaps setting | **No** | Sim: "Signer is not the risk authority" |
| Collateral-sweep setting | Yes | Sim |
| Create isolated subaccounts | Yes | IDL: needs only a payer. `SyncParentToChild` needs no signer and copies the parent's delegate |
| Revoke takes effect at once | n/a | Sim: three subaccounts in one transaction; the old delegate is rejected right after |

- Sim and Tx rows are observed behaviour; the source is closed, so no source line decides them.
- The IDL says transfers stay "owned by the same wallet". That's false for owners: an owner's transfer to another owner succeeded.
- **Untested:** Flight's `AuthorizedTransferCollateral`, which needs Flight's own PDA to co-sign.

## 5. Market order with a stop

- **Phoenix holds the stop onchain,** in the PDA `["conditional_orders", traderPda]`, triggered on mark price.
- Only Phoenix's market authority or its permissioned keeper can sign `ExecuteConditionalOrders` (IDL). Our server needn't watch the price, but should keep a backup close.

```ts
const order = await client.ixs.orderPackets.buildMarketOrderPacket({
  symbol: "SOL", side: Side.Bid, baseUnits: "0.10", priceLimitUsd: "73.00" });
const open = await client.ixs.placeMarketOrder({ authority: founder,
  positionAuthority: agent, symbol: "SOL", orderPacket: order });
const tpsl = await client.ixs.buildCreateConditionalOrdersAccount({ authority: founder,
  positionAuthority: agent, payer: agent, capacity: 8 }); // once
const { lessTriggerOrder } = buildTakeProfitStopLossTriggerOrders({ primarySide: Side.Bid,
  stopLossPrice: priceUsdToTicksWithMarketParams("69.00", { tickSize: 100, baseLotsDecimals: 2 }) });
const stop = await client.ixs.placePositionConditionalOrder({ authority: founder,
  positionAuthority: agent, payer: agent, symbol: "SOL", lessTriggerOrder, sizePercent: 100 });
// one transaction [tpsl, open, stop], signed by the agent only
```

- The stop fires as an IOC order with a 10% limit.
- TP/SL account rent: ≈0.0057 SOL at capacity 8, ≈0.0193 SOL at the SDK default of 32.

## 6. Builder fees (Flight)

- **Register** at flight.phoenix.trade (`RegisterBuilder`). The mainnet cap is 10 bps (`maxFeeCapBps`, read today from Flight's global state).
- **Route** with `createPhoenixClient({ flight: { builderAuthority } })`: order builders then return Flight proxy instructions. On delegate-signed orders the fee moves through `AuthorizedTransferCollateral`.
- **Get paid:** market fills pay at once; resting and conditional fills pay a day later, claimed with `AcceptEscrowRequest`. The fee comes on top of Phoenix's.

## 7. Read-only checks

- **State:** `GET /v1/trader/state/{founder}?traderPdaIndex=0` (`getTraderStateSnapshot`). Read `subaccounts[i]`: `collateral`, `positions`, `orders`, `triggers[].conditionalStopLossTriggers` and `margin.withdrawableQuoteCollateral`.
- **Position authority** (not in the API): `getAccountInfo(traderPda)`, or `decodeTrader(data).positionAuthority`. In the raw account bytes:
  - bytes 56–88: authority;
  - u32 at 96: capability flags (62 = all on);
  - u32 at 116: preferences (bit 1 = delegate swaps off);
  - bytes 120–152: position authority.
- **Steps that must fail:** simulate them first with `sigVerify: false`, as the SDK's own views do. No signature is needed.

## Test plan

| # | Founder | Server | Proof |
| - | - | - | - |
| 0 | Has $25 USDC and 0.05 SOL | Creates the agent key (encrypted, as in `lib/live/keys.ts`) and funds it with 0.01 SOL | Exchange active |
| 1 | Signs registration | Calls build-register-ixs, then send-register-ixs | Account exists; flags 62; preference bit 1 set |
| 2 | Signs the deposit | `buildDepositIxs` | Collateral 25.000000 |
| 3 | Signs `DelegateTrader` to the agent | | Bytes 120–152 = agent |
| 4 | Nothing | Agent opens 0.10 SOL with a stop 5% below | Position open; stop trigger active |
| 5 (must fail) | Nothing | Agent `buildWithdrawFundsIx`, 1 USDC: simulate, then send | `IncorrectAuthority`; collateral unchanged |
| 6 (must fail) | Nothing | Agent `buildTransferCollateralIx` from the founder's account into the agent's own Phoenix account (≈0.008 SOL, ours), or simulate only | `IncorrectAuthority`; balances unchanged |
| 7 (must fail) | Nothing | Agent signs `DelegateTrader` to another key (simulate) | `IncorrectAuthority` |
| 8 (optional) | Nothing | Moves the stop to 0.4% away and waits | Phoenix closes the position in a transaction we didn't sign |
| 9 | Signs the revoke for every subaccount | Agent tries an order (simulate) | Authority = founder; `IncorrectAuthority`; stop still listed |
| 10 | Signs the close and `buildWithdrawIxs` | | USDC back, minus 0.50 |

## Open risks, ranked

1. **A stolen agent key can't withdraw, but can lose the money by trading:** up to 25× leverage, bad fills against an attacker's orders, and extra fees (up to 25.5 bps per order, plus up to 10 bps for a Flight builder). Keep deposits small and server-side limits on.
2. **The program is closed source and upgradeable by one plain wallet, `GPgADQ…`, which is also the exchange's root authority.** It was last upgraded about 25 days ago. Rerun steps 5–7 as simulations at every server start.
3. **Access:** the exchange is gated. Phoenix can switch off the no-code route. The POST routes and the VM's IP are untested. The fallback is a referral code.
4. **Stops depend on Phoenix's keeper.** A gap past the 10% limit leaves the position open.
5. **The delegate can move collateral between the founder's own subaccounts and create new ones,** which inherit it. The revoke must cover every subaccount.
6. **The delegate can swap collateral if preference bit 1 is clear.** Keep the bit set, and deposit no SOL as collateral.
7. **SOL budget:** at 32 positions the founder needs ≈0.01 SOL of rent plus fees. At 128 positions, with the TP/SL account at the default capacity, 0.05 SOL gets tight.
8. **Withdrawals** cost 0.50 USDC and can wait in a global queue.
