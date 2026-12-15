// Names a revert from a swap through the adapter. The data a bot sees comes wrapped, outermost first:
//   Universal Router   ExecutionFailed(commandIndex, message)          message is the next layer (a V4Quoter wraps it as UnexpectedRevertBytes(revertData))
//   PoolManager        WrappedError(hook, beforeSwap, reason, details)  reason is what the hook (or the curve through it) reverted with
// `decodeAdapterRevert` peels both and names what is inside: a hook error, a curve error, or the router's own (V4TooLittleReceived, TransactionDeadlinePassed).
import { decodeErrorResult, type Abi, type Hex } from "viem";
import { adapterCurveErrorsAbi, adapterHookAbi, universalRouterErrorsAbi, v4CoreErrorsAbi } from "./uniswap-v4-abi.js";
import { ADAPTER_TOO_LARGE_ERROR } from "./uniswap-v4-limits.js";

export type AdapterRevertOrigin = "hook" | "curve" | "pool-manager" | "router" | "solidity";
export interface AdapterRevert {
  /** The innermost error that decoded, such as `TradeMoveLimit`, `BuysPaused`, `SwapTooLarge` or `V4TooLittleReceived`; null when the data is empty or no known error matches. */
  readonly name: string | null;
  /** That error's arguments, in order, when it has any. */
  readonly args: readonly unknown[] | undefined;
  /** The first four bytes of the innermost data, null when there are none. */
  readonly selector: Hex | null;
  /** Whose error it is. */
  readonly origin: AdapterRevertOrigin | null;
  /** The wrappers it came through, outermost first: "ExecutionFailed" (router), "UnexpectedRevertBytes" (quoter), "WrappedError" (PoolManager). */
  readonly wrappedBy: readonly string[];
}

const sources: readonly (readonly [Exclude<AdapterRevertOrigin, "solidity">, Abi])[] = [
  ["hook", adapterHookAbi], ["curve", adapterCurveErrorsAbi], ["pool-manager", v4CoreErrorsAbi], ["router", universalRouterErrorsAbi],
];
const MAX_LAYERS = 4;
/** Where each wrapper keeps the error it wraps, as an index into its arguments. */
const wrappedErrorIndex = new Map([["ExecutionFailed", 1], ["UnexpectedRevertBytes", 0], ["WrappedError", 2]]);

function decodeLayer(data: Hex): { origin: AdapterRevertOrigin; name: string; args: readonly unknown[] | undefined } | undefined {
  for (const [origin, abi] of sources) {
    try {
      const decoded = decodeErrorResult({ abi, data });
      // viem answers Solidity's own Error(string) and Panic(uint256) for any ABI.
      return { origin: decoded.errorName === "Error" || decoded.errorName === "Panic" ? "solidity" : origin, name: decoded.errorName, args: decoded.args };
    } catch { /* not this ABI's error */ }
  }
  return undefined;
}
const selectorOf = (data: Hex): Hex | null => data.length >= 10 ? (data.slice(0, 10) as Hex) : null;
/** The error inside a wrapper; undefined for any other error, and for a wrapper whose reason is empty (nothing more to name: report the wrapper itself). */
function innerOf(name: string, args: readonly unknown[] | undefined): Hex | undefined {
  const index = wrappedErrorIndex.get(name);
  const inner = index === undefined ? undefined : args?.[index];
  return typeof inner === "string" && inner.length >= 10 ? (inner as Hex) : undefined;
}

/** Names the error inside revert data from a simulation, a failed receipt's trace or a wallet error's `data`. Never throws. */
export function decodeAdapterRevert(data: Hex): AdapterRevert {
  const wrappedBy: string[] = [];
  let current = data;
  for (let layer = 0; layer < MAX_LAYERS; layer++) {
    const selector = selectorOf(current);
    const decoded = selector ? decodeLayer(current) : undefined;
    if (!decoded) return { name: null, args: undefined, selector, origin: null, wrappedBy };
    const inner = innerOf(decoded.name, decoded.args);
    if (!inner) return { ...decoded, selector, wrappedBy };
    wrappedBy.push(decoded.name);
    current = inner;
  }
  return { name: null, args: undefined, selector: selectorOf(current), origin: null, wrappedBy };
}

/** True when the swap needed more curve trades or refusals than the hook allows (the swap is too large for the pool's depth: send less). */
export const isAdapterSwapTooLarge = (revert: AdapterRevert): boolean => revert.origin === "hook" && revert.name === ADAPTER_TOO_LARGE_ERROR;

/**
 * The largest minimum out a swap can carry (it is a uint128). An `eth_call` of a swap built with it cannot succeed: the router reverts with `V4TooLittleReceived(minimum, received)`
 * and `received` is what the swap would have paid. This reads the output of any swap, a sell and a split buy included, with the wallet's own balance and approvals.
 */
export const ADAPTER_PROBE_MIN_AMOUNT_OUT = (1n << 128n) - 1n;

/** What a probe swap (built with `ADAPTER_PROBE_MIN_AMOUNT_OUT`) would have paid, in base units, read from its revert data; null when the revert is anything else. */
export function adapterOutputFromProbeRevert(data: Hex): bigint | null {
  const revert = decodeAdapterRevert(data);
  const received = revert.args?.[1];
  return revert.origin === "router" && revert.name === "V4TooLittleReceived" && typeof received === "bigint" ? received : null;
}
