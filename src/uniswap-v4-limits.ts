// The limits of one swap through the adapter hook, as deployed (live since 2026-12-15). The curve refuses one trade that moves the price more than 4.5%; the hook splits the swap itself.

/** The hook's `MAX_CURVE_TRADES`: the most curve trades one swap may be filled with. One more and the swap reverts with `SwapTooLarge()`. */
export const ADAPTER_MAX_CURVE_TRADES = 32;
/** The hook's `MAX_REFUSALS`: the most trades the curve may refuse for moving the price too far, while the hook halves the chunk, before the swap reverts with `SwapTooLarge()`. */
export const ADAPTER_MAX_REFUSALS = 12;
/** The hook's error for a swap that needs more curve trades or more refusals than the two bounds above allow. */
export const ADAPTER_TOO_LARGE_ERROR = "SwapTooLarge";
