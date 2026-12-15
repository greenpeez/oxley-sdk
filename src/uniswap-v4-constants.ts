// Elysium mainnet addresses a swap through the adapter runs through. Each was read on chain on 2026-12-15; test/uniswap-v4.test.ts compares them with what the chain returned.
import type { Address } from "viem";

/** Elysium mainnet. */
export const ELYSIUM_CHAIN_ID = 99901;
/**
 * The adapter hook, live on Elysium mainnet since 2026-12-15 00:00:58 UTC: block 24,872,707, transaction 0x350daf6e53f736325d3f63b3a4c90636c68216bc4065a72acbfebaa35f8814f4.
 * Every function of this module takes the hook address as an argument; this constant is for the caller to pass in, never a default. Index `HookSwap` from `ELYSIUM_ADAPTER_HOOK_DEPLOY_BLOCK`.
 */
export const ELYSIUM_ADAPTER_HOOK: Address = "0x631b0DC4523Cec20922D33bC62FBD2111184A8A8";
export const ELYSIUM_ADAPTER_HOOK_DEPLOY_BLOCK = 24_872_707n;
/** The price curve the hook trades on (`hook.curve()`): every coin trades on it after its auction. */
export const ELYSIUM_ADAPTER_CURVE: Address = "0x56CbbcC863227Bbe6926AF4992Ff8Cf7a0bB6642";
/** Uniswap v4's PoolManager on Elysium (`hook.poolManager()`). */
export const ELYSIUM_POOL_MANAGER: Address = "0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1";
/** The canonical Permit2. */
export const ELYSIUM_PERMIT2: Address = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
/** USDC (6 decimals), the quote asset of every adapter pool (`hook.quoteAsset()`). */
export const ELYSIUM_USDC: Address = "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65";
/** The Universal Router the adapter is tested through. Its `poolManager()` is the PoolManager above. Use this one. */
export const ELYSIUM_UNIVERSAL_ROUTER: Address = "0xA13f7611115752DEB2B13813BDDE16A5073e4b45";
/**
 * A second Universal Router on Elysium, the one Oxley's own app uses. Its SWAP_EXACT_IN_SINGLE reads a `uint160 sqrtPriceLimitX96` where the router above reads a
 * `uint256 minHopPriceX36`: one word at the same place, 0 in both, so the bytes `buildAdapterSwap` writes are the same for either. Not run against the adapter.
 */
export const ELYSIUM_APP_UNIVERSAL_ROUTER: Address = "0x1B341FDD55d56F8E08409A2C25DDFad93Eb03C1a";
/** A Uniswap V4Quoter on Elysium. Run against the live adapter on 2026-12-15: it quotes buys; a sell only when enough of the coin is already in the PoolManager. */
export const ELYSIUM_V4_QUOTER: Address = "0x379F556c5a748BD7Cc9baF0F7A344094Ac1814f5";
