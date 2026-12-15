// ABI fragments for trading Oxley coins through the curve adapter hook (OxleyCurveAdapterHook). Only what an integrator needs.
import { parseAbi } from "viem";

/** The hook: pool lookup, opening a pool, the parked-coin helpers, `HookSwap` and the hook's own errors (including `SwapTooLarge`). */
export const adapterHookAbi = parseAbi([
  "function openPool(bytes32 dealId) returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) key)",
  "function poolKeyOf(address coin) view returns ((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks))",
  "function dealOfCoin(address coin) view returns (bytes32)",
  "function dealOfPool(bytes32 poolId) view returns (bytes32)",
  "function floatOf(address coin, address depositor) view returns (uint256)",
  "function depositFloat(address coin, uint256 amount)",
  "function withdrawFloat(address coin, uint256 amount, address to)",
  "function poolManager() view returns (address)",
  "function curve() view returns (address)",
  "function quoteAsset() view returns (address)",
  "function TICK_SPACING() view returns (int24)",
  "event HookSwap(bytes32 indexed poolId, address indexed sender, int128 amount0, int128 amount1, uint128 hookLPfeeAmount0, uint128 hookLPfeeAmount1)",
  "event FloatDeposited(address indexed coin, address indexed depositor, uint256 amount)",
  "event FloatWithdrawn(address indexed coin, address indexed depositor, address to, uint256 amount)",
  "error NotPoolManager()",
  "error UnknownMarket(bytes32 dealId)",
  "error PoolAlreadyOpen(bytes32 dealId)",
  "error NotAdapterPool()",
  "error Refused()",
  "error ExactOutputNotSupported()",
  "error PriceLimitNotSupported()",
  "error InputNotInPoolManager(address token, uint256 amount, uint256 available)",
  "error InsufficientFloat()",
  "error SwapTooLarge()",
]);

/** The curve's trade events, as the curve emits them (the trader is the hook, not the wallet that sent the swap). */
export const adapterCurveEventsAbi = parseAbi([
  "event Bought(bytes32 indexed dealId, address indexed buyer, uint256 grossQuoteIn, uint256 coinOut, uint256 feeAmount)",
  "event Sold(bytes32 indexed dealId, address indexed seller, uint256 coinIn, uint256 quoteOut, uint256 feeAmount)",
  "event TradeSnapshot(bytes32 indexed dealId, bool indexed isBuy, uint256 spotPriceWad, uint256 quoteVolume)",
]);

/** Every custom error of the price curve, plus the terms registry's `TermsNotAccepted` (the curve calls it on the hook). Curve errors reach a bot unchanged. */
export const adapterCurveErrorsAbi = parseAbi([
  "error BuysPaused()",
  "error CapitalShortfall()",
  "error DeadlineExpired()",
  "error InvalidAmount()",
  "error InvalidConfiguration()",
  "error InvalidMarket()",
  "error InvalidPosition()",
  "error InvalidRecipient()",
  "error InvalidSegment()",
  "error InvalidShape()",
  "error InventoryExhausted()",
  "error MarketStillHeld(uint256 outside)",
  "error MinimumNotMet()",
  "error QuoteDust()",
  "error ReentrancyGuardReentrantCall()",
  "error RewardPriceLimit()",
  "error SafeCastOverflowedUintDowncast(uint8 bits, uint256 value)",
  "error SafeERC20FailedOperation(address token)",
  "error TradeMoveLimit()",
  "error TradingNotOpen(bytes32 dealId, uint256 fallbackOpensAt)",
  "error Unauthorized()",
  "error UnsupportedTokenBehavior()",
  "error TermsNotAccepted(address user, uint64 requiredVersion, uint64 acceptedVersion)",
]);

/** v4-core 1.0.2: the PoolManager wraps a hook's revert in `WrappedError` (CustomRevert.sol), with `HookCallFailed` in `details` (Hooks.sol); `PoolNotInitialized` is Pool.sol's. */
export const v4CoreErrorsAbi = parseAbi([
  "error WrappedError(address target, bytes4 selector, bytes reason, bytes details)",
  "error HookCallFailed()",
  "error PoolNotInitialized()",
]);

/**
 * Standard Uniswap Universal Router and v4-periphery errors, written from Uniswap's published interfaces.
 * `UnexpectedRevertBytes` is the V4Quoter's wrapper: seen on the live quoter (0x379F..., 2026-12-15) around a sell's `InputNotInPoolManager`, with selector 0x6190b2b0.
 */
export const universalRouterErrorsAbi = parseAbi([
  "error ExecutionFailed(uint256 commandIndex, bytes message)",
  "error UnexpectedRevertBytes(bytes revertData)",
  "error TransactionDeadlinePassed()",
  "error V4TooLittleReceived(uint256 minAmountOutReceived, uint256 amountReceived)",
]);

/** The Universal Router's one entry point. */
export const universalRouterAbi = parseAbi([
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
]);

/** Permit2's allowance calls. */
export const permit2Abi = parseAbi([
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
]);

/** v4-periphery's V4Quoter: simulates the whole swap, hook included. */
export const v4QuoterAbi = parseAbi([
  "function quoteExactInputSingle(((address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 exactAmount, bytes hookData) params) returns (uint256 amountOut, uint256 gasEstimate)",
]);
