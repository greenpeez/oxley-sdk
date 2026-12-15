# Trading Oxley coins through Uniswap v4

`@oxley/sdk/uniswap-v4` builds and checks the calls a bot or router needs to trade an Oxley coin through its Uniswap v4 pool on Elysium mainnet (chain `99901`).
The full guide, with the error table, events and gas figures, is https://oxley.fun/docs/trading-bots.

The module is pure encoding and decoding over `viem`. It signs nothing, sends nothing and reads no chain.

## How it works

The adapter is a Uniswap v4 hook. Each coin that trades on Oxley's price curve can have one v4 pool, and a swap in that pool is filled by a trade on the curve.

- The pool holds no liquidity and its own price means nothing. Never quote from the pool's liquidity or `sqrtPriceX96`.
- The pool key is the coin and USDC in numeric address order, fee `0`, tick spacing `200`, and the hook.
- A pool is open when `dealOfCoin(coin)` on the hook is not zero. Anyone can open one with `openPool(dealId)`.
- Swaps fix the amount in. The only price protection is the minimum out.
- The curve refuses one trade that moves the price more than 4.5%. The hook splits a larger swap into at most 32 curve trades; past that it reverts with `SwapTooLarge()`. A swap fills completely or reverts.
- The hook adds no fee and the pool's fee is 0. The curve's own trading fee is inside every amount.

## Addresses (Elysium mainnet)

| Item | Constant | Address |
| --- | --- | --- |
| Hook | `ELYSIUM_ADAPTER_HOOK` | `0x631b0DC4523Cec20922D33bC62FBD2111184A8A8` (block 24,872,707) |
| Price curve | `ELYSIUM_ADAPTER_CURVE` | `0x56CbbcC863227Bbe6926AF4992Ff8Cf7a0bB6642` |
| PoolManager | `ELYSIUM_POOL_MANAGER` | `0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1` |
| Universal Router | `ELYSIUM_UNIVERSAL_ROUTER` | `0xA13f7611115752DEB2B13813BDDE16A5073e4b45` |
| Permit2 | `ELYSIUM_PERMIT2` | `0x000000000022D473030F116dDEE9F6B43aC78BA3` |
| USDC | `ELYSIUM_USDC` | `0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65` |
| V4 quoter | `ELYSIUM_V4_QUOTER` | `0x379F556c5a748BD7Cc9baF0F7A344094Ac1814f5` |

The hook's `curve()`, `poolManager()` and `quoteAsset()` return the curve, PoolManager and USDC above, so a bot can check them on chain. Every function of this module takes the hook
address as an argument; none has a default.

## Buy and sell

```ts
import { ELYSIUM_ADAPTER_HOOK, ELYSIUM_UNIVERSAL_ROUTER, ELYSIUM_USDC, buildAdapterBuy, buildAdapterSell } from "@oxley/sdk/uniswap-v4";

const pool = { hook: ELYSIUM_ADAPTER_HOOK, usdc: ELYSIUM_USDC, coin };
const deadline = BigInt(Math.floor(Date.now() / 1000) + 60);

// 25 USDC in. Send `data` to ELYSIUM_UNIVERSAL_ROUTER.
const buy = buildAdapterBuy({ ...pool, amountIn: 25_000_000n, minAmountOut, deadline });

// Coins in (18 decimals). A sell pays first: SETTLE, then the swap, then TAKE_ALL.
const sell = buildAdapterSell({ ...pool, amountIn: coins, minAmountOut, deadline });
```

Before a token's first swap, approve it twice: ERC-20 `approve(Permit2, amount)` from the wallet, then Permit2's `approve(token, router, amount, expiration)` (`permit2Abi`).

A sell must pay first. The hook takes the swap's input out of the PoolManager before the router has paid it in. The PoolManager always holds USDC, so a buy can swap first and settle
after; it holds a coin only when someone parked it there or another pool holds it. `buildAdapterSell` writes the pay-first order, which works every time.

## Quote

- **Any swap, by simulation.** Build the swap with `minAmountOut: ADAPTER_PROBE_MIN_AMOUNT_OUT` and send it as an `eth_call` from the trading wallet, after its approvals. The router
  refuses with `V4TooLittleReceived`, and `adapterOutputFromProbeRevert(revertData)` returns what the swap would have paid. This works for buys, sells and split swaps.
- **Buys, by the V4 quoter.** `adapterBuyQuoteParams` is the argument of `quoteExactInputSingle` (`v4QuoterAbi`).
- **Small swaps, from the curve.** `quoteBuy(dealId, usdcIn)` and `quoteSell(dealId, coinIn)` on the curve match a routed swap exactly while the swap is one curve trade; for a larger one
  they revert with `TradeMoveLimit`.

A quote holds only for the moment you ask. Set the minimum out a little under it, as the slippage you accept.

## Errors

`decodeAdapterRevert(data)` names the error inside revert data, through the router's `ExecutionFailed`, the quoter's `UnexpectedRevertBytes` and the PoolManager's `WrappedError`:
`{ name, args, origin, wrappedBy }`, where `origin` is `hook`, `curve`, `pool-manager`, `router` or `solidity`. `isAdapterSwapTooLarge(revert)` is true for `SwapTooLarge()`: send a
smaller swap, or several.

## Events

Index from `ELYSIUM_ADAPTER_HOOK_DEPLOY_BLOCK`. One swap emits one `HookSwap` from the hook (`adapterHookAbi`) and one `Swap` from the PoolManager, and the curve emits `Bought` or `Sold`
and `TradeSnapshot` for every curve trade the swap used (`adapterCurveEventsAbi`). In the curve's events the buyer or seller is the hook, not the wallet. Take prices from
`TradeSnapshot.spotPriceWad` or from the amounts, never from the PoolManager's `sqrtPriceX96`.

## Coins

`GET https://app.oxley.fun/api/data/v1/markets` lists the coins that trade on the curve (`createOxleyDataClient` from `@oxley/sdk/data` reads the same API). On chain, every PoolManager
`Initialize` event with `hooks` set to the hook is an open pool.
