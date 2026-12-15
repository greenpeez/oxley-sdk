import { encodeAbiParameters, getAddress, isAddress, keccak256, type Address, type Hex } from "viem";

/** `poolKeyOf` returns `PoolKey(Currency.wrap(a), Currency.wrap(b), 0, TICK_SPACING, IHooks(address(this)))`: a pool with no LP fee. */
export const ADAPTER_POOL_FEE = 0;
/** The hook's `TICK_SPACING` constant. */
export const ADAPTER_TICK_SPACING = 200;

/** Uniswap v4's `PoolKey` (v4-core types/PoolKey.sol). */
export interface AdapterPoolKey {
  readonly currency0: Address;
  readonly currency1: Address;
  readonly fee: number;
  readonly tickSpacing: number;
  readonly hooks: Address;
}
export interface AdapterPool {
  readonly key: AdapterPoolKey;
  /** `keccak256(abi.encode(key))`: v4-core's `PoolIdLibrary.toId`, the id in the PoolManager's `Swap` event and the hook's `HookSwap.poolId`. */
  readonly poolId: Hex;
  /** True when the coin is `currency0` (its address is the lower one), so a sell swaps with `zeroForOne` true. */
  readonly coinIsCurrency0: boolean;
}
export interface AdapterPoolInput {
  /** The deployed hook. Required: there is no default. */
  readonly hook: Address;
  /** The curve's quote asset (`hook.quoteAsset()`), USDC on Elysium. */
  readonly usdc: Address;
  readonly coin: Address;
}

function checkedAddress(value: Address, label: string): Address {
  if (!isAddress(value, { strict: false })) throw new Error(`Invalid adapter ${label} address`);
  return getAddress(value);
}

/** The pool key of `coin`'s adapter pool, derived as the hook's `poolKeyOf` does: the two addresses sorted numerically, fee 0, the hook's tick spacing, the hook. */
export function adapterPoolKey(input: AdapterPoolInput): AdapterPoolKey {
  const hook = checkedAddress(input.hook, "hook"), usdc = checkedAddress(input.usdc, "USDC"), coin = checkedAddress(input.coin, "coin");
  if (coin === usdc) throw new Error("Invalid adapter coin: it is the quote asset");
  // `coin < address(quoteAsset)` compares uint160 values, which is the order of the addresses read as numbers.
  const coinFirst = BigInt(coin) < BigInt(usdc);
  return { currency0: coinFirst ? coin : usdc, currency1: coinFirst ? usdc : coin, fee: ADAPTER_POOL_FEE, tickSpacing: ADAPTER_TICK_SPACING, hooks: hook };
}

/** `PoolIdLibrary.toId`: the keccak256 of the key's five 32-byte words. */
export function adapterPoolId(key: AdapterPoolKey): Hex {
  return keccak256(encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
    [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks],
  ));
}

/** The pool key, its id and which side the coin is on, for one coin. A pure derivation: it does not say whether the pool is open (`dealOfCoin(coin)` does). */
export function adapterPool(input: AdapterPoolInput): AdapterPool {
  const key = adapterPoolKey(input);
  return { key, poolId: adapterPoolId(key), coinIsCurrency0: key.currency0 === getAddress(input.coin) };
}
