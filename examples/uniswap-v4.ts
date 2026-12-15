import type { Address, Hex } from "viem";
import {
  ADAPTER_PROBE_MIN_AMOUNT_OUT, ELYSIUM_ADAPTER_HOOK, ELYSIUM_UNIVERSAL_ROUTER, ELYSIUM_USDC, adapterOutputFromProbeRevert, buildAdapterSwap, decodeAdapterRevert,
  type AdapterSide,
} from "@oxley/sdk/uniswap-v4";

/** `eth_call` from the trading wallet (after its approvals): returns the revert data, or null when the call succeeds. */
export type Simulate = (call: { to: Address; data: Hex }) => Promise<Hex | null>;

/**
 * One swap of an Oxley coin through its Uniswap v4 pool: quote by simulation, then the calldata to sign.
 * Buy: amountIn is USDC (6 decimals). Sell: amountIn is the coin (18 decimals); the SDK writes the pay-first order.
 */
export async function adapterSwap(simulate: Simulate, side: AdapterSide, coin: Address, amountIn: bigint, slippageBps = 100n) {
  const pool = { hook: ELYSIUM_ADAPTER_HOOK, usdc: ELYSIUM_USDC, coin };
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 60);
  // No swap can pay the largest uint128, so the router refuses and reports what the swap would have paid.
  const probe = buildAdapterSwap(side, { ...pool, amountIn, minAmountOut: ADAPTER_PROBE_MIN_AMOUNT_OUT, deadline });
  const reverted = await simulate({ to: ELYSIUM_UNIVERSAL_ROUTER, data: probe.data });
  const expected = reverted ? adapterOutputFromProbeRevert(reverted) : null;
  if (expected === null) throw new Error(`Swap would fail: ${reverted ? decodeAdapterRevert(reverted).name ?? "unknown revert" : "no revert from the probe"}`);
  const minAmountOut = (expected * (10_000n - slippageBps)) / 10_000n;
  const swap = buildAdapterSwap(side, { ...pool, amountIn, minAmountOut, deadline });
  return { to: ELYSIUM_UNIVERSAL_ROUTER, data: swap.data, expected, minAmountOut, poolId: swap.poolId };
}
