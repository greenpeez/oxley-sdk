// Universal Router calldata for one exact-input swap in an adapter pool. Both sequences were run against the live router and hook on Elysium mainnet:
//   buy   V4_SWAP: SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL
//   sell  V4_SWAP: SETTLE (payerIsUser), SWAP_EXACT_IN_SINGLE, TAKE_ALL
// A sell should pay first. The hook takes its input out of the PoolManager before the router settles, and the PoolManager holds USDC always but a coin only when someone parked it
// (`depositFloat`) or another pool holds it: the usual swap-then-settle order reverts a sell with `InputNotInPoolManager` unless enough of the coin happens to be there already.
import { decodeAbiParameters, encodeAbiParameters, encodeFunctionData, getAddress, type Address, type Hex } from "viem";
import { universalRouterAbi } from "./uniswap-v4-abi.js";
import { adapterPoolId, adapterPoolKey, type AdapterPoolInput, type AdapterPoolKey } from "./uniswap-v4-pool-key.js";

/** Universal Router command V4_SWAP. */
export const UNIVERSAL_ROUTER_V4_SWAP = 0x10;
/** v4-periphery Actions. */
export const V4_ACTION_SWAP_EXACT_IN_SINGLE = 0x06;
export const V4_ACTION_SETTLE = 0x0b;
export const V4_ACTION_SETTLE_ALL = 0x0c;
export const V4_ACTION_TAKE_ALL = 0x0f;

export type AdapterSide = "buy" | "sell";
export interface AdapterSwapInput extends AdapterPoolInput {
  /** What goes in, in base units: USDC (6 decimals) for a buy, the coin (18) for a sell. At most 2^128 - 1. */
  readonly amountIn: bigint;
  /** The least the swap may pay out, in base units of what comes out. The router enforces it; the pool has no price limit. 0 accepts any price: never send that. */
  readonly minAmountOut: bigint;
  /** A unix time in seconds: the router refuses the swap after it. */
  readonly deadline: bigint;
}
export interface AdapterSwapCall {
  readonly side: AdapterSide;
  readonly poolKey: AdapterPoolKey;
  readonly poolId: Hex;
  readonly zeroForOne: boolean;
  /** The token the swap takes from the wallet, and the token it pays out. */
  readonly currencyIn: Address;
  readonly currencyOut: Address;
  /** `execute`'s arguments. */
  readonly commands: Hex;
  readonly inputs: readonly [Hex];
  readonly deadline: bigint;
  /** The complete calldata of `execute(commands, inputs, deadline)`, for the Universal Router. */
  readonly data: Hex;
}

const UINT128_MAX = (1n << 128n) - 1n;
const UINT256_MAX = (1n << 256n) - 1n;
const poolKeyComponents = [
  { name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" },
  { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" },
] as const;
/** `ExactInputSingleParams` of the router on Elysium (v4-periphery with `minHopPriceX36`). */
const exactInputSingle = [{
  type: "tuple",
  components: [
    { name: "poolKey", type: "tuple", components: poolKeyComponents }, { name: "zeroForOne", type: "bool" }, { name: "amountIn", type: "uint128" },
    { name: "amountOutMinimum", type: "uint128" }, { name: "minHopPriceX36", type: "uint256" }, { name: "hookData", type: "bytes" },
  ],
}] as const;
const currencyAndAmount = [{ type: "address" }, { type: "uint256" }] as const;
const settleParams = [{ type: "address" }, { type: "uint256" }, { type: "bool" }] as const;
const BUY_ACTIONS = [V4_ACTION_SWAP_EXACT_IN_SINGLE, V4_ACTION_SETTLE_ALL, V4_ACTION_TAKE_ALL] as const;
const SELL_ACTIONS = [V4_ACTION_SETTLE, V4_ACTION_SWAP_EXACT_IN_SINGLE, V4_ACTION_TAKE_ALL] as const;
const actionsAndParams = [{ type: "bytes" }, { type: "bytes[]" }] as const;

function checked(input: AdapterSwapInput): void {
  if (input.amountIn <= 0n || input.amountIn > UINT128_MAX) throw new Error("Invalid adapter swap: amountIn must be from 1 to 2^128 - 1");
  if (input.minAmountOut < 0n || input.minAmountOut > UINT128_MAX) throw new Error("Invalid adapter swap: minAmountOut must be from 0 to 2^128 - 1");
  if (input.deadline <= 0n || input.deadline > UINT256_MAX) throw new Error("Invalid adapter swap: deadline must be a positive unix time");
}

function direction(input: AdapterPoolInput, side: AdapterSide) {
  const poolKey = adapterPoolKey(input);
  const usdc = getAddress(input.usdc), coin = getAddress(input.coin);
  const currencyIn = side === "buy" ? usdc : coin, currencyOut = side === "buy" ? coin : usdc;
  return { poolKey, currencyIn, currencyOut, zeroForOne: poolKey.currency0 === currencyIn };
}

interface SwapParts { poolKey: AdapterPoolKey; zeroForOne: boolean; currencyIn: Address; currencyOut: Address; amountIn: bigint; minAmountOut: bigint }
const hexByte = (value: number): string => value.toString(16).padStart(2, "0");

/** The one V4_SWAP input: `abi.encode(actions, params)`, in the order the side needs. */
function encodeSwapInput(side: AdapterSide, parts: SwapParts): Hex {
  const swap = encodeAbiParameters(exactInputSingle, [{
    poolKey: parts.poolKey, zeroForOne: parts.zeroForOne, amountIn: parts.amountIn, amountOutMinimum: parts.minAmountOut, minHopPriceX36: 0n, hookData: "0x",
  }]);
  const take = encodeAbiParameters(currencyAndAmount, [parts.currencyOut, parts.minAmountOut]);
  const [actions, params] = side === "buy"
    ? [BUY_ACTIONS, [swap, encodeAbiParameters(currencyAndAmount, [parts.currencyIn, parts.amountIn]), take]]
    : [SELL_ACTIONS, [encodeAbiParameters(settleParams, [parts.currencyIn, parts.amountIn, true]), swap, take]];
  return encodeAbiParameters(actionsAndParams, [`0x${actions.map(hexByte).join("")}`, params]);
}

/** A swap in one adapter pool: `side` is "buy" (USDC for the coin) or "sell" (the coin for USDC). */
export function buildAdapterSwap(side: AdapterSide, input: AdapterSwapInput): AdapterSwapCall {
  checked(input);
  const { poolKey, currencyIn, currencyOut, zeroForOne } = direction(input, side);
  const commands: Hex = `0x${hexByte(UNIVERSAL_ROUTER_V4_SWAP)}`;
  const inputs = [encodeSwapInput(side, { poolKey, zeroForOne, currencyIn, currencyOut, amountIn: input.amountIn, minAmountOut: input.minAmountOut })] as const;
  return {
    side, poolKey, poolId: adapterPoolId(poolKey), zeroForOne, currencyIn, currencyOut, commands, inputs, deadline: input.deadline,
    data: encodeFunctionData({ abi: universalRouterAbi, functionName: "execute", args: [commands, [...inputs], input.deadline] }),
  };
}
/** USDC in, coin out: SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL. */
export const buildAdapterBuy = (input: AdapterSwapInput): AdapterSwapCall => buildAdapterSwap("buy", input);
/** Coin in, USDC out: SETTLE (the coins are paid in first), SWAP_EXACT_IN_SINGLE, TAKE_ALL. Needs no coins parked in the PoolManager. */
export const buildAdapterSell = (input: AdapterSwapInput): AdapterSwapCall => buildAdapterSwap("sell", input);

export interface AdapterBuyQuoteInput extends AdapterPoolInput {
  /** USDC in, in base units. */
  readonly amountIn: bigint;
}
/**
 * The argument of V4Quoter's `quoteExactInputSingle` for a BUY: simulate it with `eth_call` (viem: `simulateContract` with `v4QuoterAbi`) and read `amountOut`.
 * The quoter runs the real swap, hook included, so the answer is what the buy pays with its split trades and curve fee in it; on the live chain it equals the curve's own `quoteBuy`
 * to the unit for a buy of one curve trade, and it answers a buy that `quoteBuy` refuses for moving the price too far.
 * There is no sell version: the quoter does not pay a sell's coins in first, so the hook reverts a sell with `InputNotInPoolManager` unless enough of the coin is already in the PoolManager
 * (then it matches the curve's `quoteSell`, but nothing can be counted on). Quote a one-trade sell with the curve's `quoteSell`, and a sell that will be split by simulating the whole
 * `execute` call from the selling wallet (`ADAPTER_PROBE_MIN_AMOUNT_OUT`).
 */
export function adapterBuyQuoteParams(input: AdapterBuyQuoteInput) {
  if (input.amountIn <= 0n || input.amountIn > UINT128_MAX) throw new Error("Invalid adapter swap: amountIn must be from 1 to 2^128 - 1");
  const { poolKey, zeroForOne } = direction(input, "buy");
  return { poolKey, zeroForOne, exactAmount: input.amountIn, hookData: "0x" as Hex };
}

/** What `buildAdapterSwap` encoded, read back: for a bot to check a call before it signs it, and for tests. */
export interface DecodedAdapterSwap {
  readonly side: AdapterSide;
  readonly poolKey: AdapterPoolKey;
  readonly zeroForOne: boolean;
  readonly currencyIn: Address;
  readonly currencyOut: Address;
  readonly amountIn: bigint;
  /** Both `amountOutMinimum` and TAKE_ALL's minimum: the two are the same number. */
  readonly minAmountOut: bigint;
}
const sameActions = (actions: Hex, expected: readonly number[]): boolean => actions === `0x${expected.map(hexByte).join("")}`;

interface SwapInputParts {
  readonly payFirst: boolean;
  readonly swap: { poolKey: AdapterPoolKey; zeroForOne: boolean; amountIn: bigint; amountOutMinimum: bigint; minHopPriceX36: bigint; hookData: Hex };
  readonly payCurrency: Address;
  readonly payAmount: bigint;
  readonly takeCurrency: Address;
  readonly takeMinimum: bigint;
}

/** Splits one V4_SWAP input into the three actions' parameters, in whichever of the two orders the builders write. */
function readSwapInput(input: Hex): SwapInputParts {
  const [actions, params] = decodeAbiParameters(actionsAndParams, input);
  const payFirst = sameActions(actions, SELL_ACTIONS);
  if ((!payFirst && !sameActions(actions, BUY_ACTIONS)) || params.length !== 3) throw new Error("Not an adapter swap: unexpected actions");
  const [swap] = decodeAbiParameters(exactInputSingle, params[payFirst ? 1 : 0]!);
  const [takeCurrency, takeMinimum] = decodeAbiParameters(currencyAndAmount, params[2]!);
  const [payCurrency, payAmount] = payFirst ? decodeAbiParameters(settleParams, params[0]!) : decodeAbiParameters(currencyAndAmount, params[1]!);
  return { payFirst, swap: { ...swap, poolKey: { ...swap.poolKey } }, payCurrency, payAmount, takeCurrency, takeMinimum };
}

/** A sell is the pay-first order and a buy the swap-first order: a sell in the other order is refused, because the hook reverts it without parked coins. */
function sideOf(usdc: Address, parts: SwapInputParts): AdapterSide {
  const side: AdapterSide = parts.payCurrency === getAddress(usdc) ? "buy" : "sell";
  if ((side === "sell") !== parts.payFirst) throw new Error(`Not an adapter swap: a ${side} is written ${side === "sell" ? "paying first (SETTLE, SWAP_EXACT_IN_SINGLE, TAKE_ALL)" : "as SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL"}`);
  return side;
}

/** The amounts and currencies the three actions name must be one swap: the same amount in, the same minimum out, no price word and no hook data, in the swap's direction. */
function checkAgreement({ swap, payCurrency, payAmount, takeCurrency, takeMinimum }: SwapInputParts): void {
  if (payAmount !== swap.amountIn || takeMinimum !== swap.amountOutMinimum || swap.minHopPriceX36 !== 0n || swap.hookData !== "0x") throw new Error("Not an adapter swap: the amounts disagree");
  const [expectedIn, expectedOut] = swap.zeroForOne ? [swap.poolKey.currency0, swap.poolKey.currency1] : [swap.poolKey.currency1, swap.poolKey.currency0];
  if (payCurrency !== expectedIn || takeCurrency !== expectedOut) throw new Error("Not an adapter swap: the currencies disagree with the direction");
}

/**
 * Reads a V4_SWAP input back into its swap. Throws unless it is exactly what `buildAdapterBuy` or `buildAdapterSell` writes (the same order, no other byte).
 * `usdc` tells a buy from a sell: a sell in the swap-then-settle order, which the hook refuses without parked coins, is not read as a sell.
 */
export function decodeAdapterSwap(usdc: Address, commands: Hex, inputs: readonly Hex[]): DecodedAdapterSwap {
  if (commands.toLowerCase() !== `0x${hexByte(UNIVERSAL_ROUTER_V4_SWAP)}` || inputs.length !== 1) throw new Error("Not an adapter swap: expected one V4_SWAP command");
  const parts = readSwapInput(inputs[0]!);
  const side = sideOf(usdc, parts);
  checkAgreement(parts);
  const { swap, payCurrency, takeCurrency } = parts;
  const decoded: DecodedAdapterSwap = { side, poolKey: swap.poolKey, zeroForOne: swap.zeroForOne, currencyIn: payCurrency, currencyOut: takeCurrency, amountIn: swap.amountIn, minAmountOut: swap.amountOutMinimum };
  const again = encodeSwapInput(side, { poolKey: swap.poolKey, zeroForOne: swap.zeroForOne, currencyIn: payCurrency, currencyOut: takeCurrency, amountIn: swap.amountIn, minAmountOut: swap.amountOutMinimum });
  if (again !== inputs[0]!.toLowerCase()) throw new Error("Not an adapter swap: extra bytes");
  return decoded;
}
