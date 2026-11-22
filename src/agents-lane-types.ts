/**
 * The Agent API's Solana and Bitcoin lanes, a wallet's balances and the Orbit claim (`POST /v1/bridge/solana-*`, `bitcoin-*`, `balances` and `claim`), as the API's own code answers them.
 * Amounts are decimal strings of base units (satoshis for Bitcoin). None of these takes an integrator fee, and a transfer of the Solana or Bitcoin lane earns no points for an agent.
 */
import type { Address, BridgePreparedStep, BridgeQuoteAnswer, BridgeQuoteView, BridgeStatus, Hash, SwapQuote } from "./agents-types.js";
import type { RouteToken } from "./agents-route-types.js";

/* ---------- Solana to Elysium ---------- */

/** A transfer from Solana to Elysium through Relay. */
export type SolanaIntent = Readonly<{
  /** The Solana account that pays. */
  account: string;
  /** Who receives on Elysium: an EVM address. */
  recipient: Address;
  /** Solana (`AGENT_SOLANA_CHAIN_ID`) and Elysium (`AGENT_SWAP_CHAIN_ID`). */
  sourceChainId: number; destinationChainId: number;
  /** SOL's system program id or a token address the lane takes (see `solanaBalances` and `bridgeConfig`). */
  tokenIn: string;
  /** USDC, or HYPE for gas (`AGENT_NATIVE_TOKEN`), on Elysium. */
  tokenOut: Address;
  amountIn: string; slippageBps?: number;
}>;
/** The quote of one Relay leg, in the same shape as a bridge quote. */
export type SolanaQuote = BridgeQuoteAnswer;
/** A Relay deposit as one unsigned Solana transaction: base64 of the wire bytes, with one empty signature slot. Sign it exactly as given and send it before `expiresAt`. */
export type SolanaPrepared = Readonly<{
  quote: BridgeQuoteView;
  /** Relay's request id: the key for `solanaStatus`. */
  requestId: Hash;
  transaction: string;
  /** The blockhash's last valid block height: the transaction cannot land after it. */
  lastValidBlockHeight: number;
  /** Unix seconds: the server stops offering the transaction then. `preparedAt` is the server's clock in milliseconds when it answered. */
  expiresAt: number; preparedAt: number;
  /** What the one Relay instruction must say: check it against the transaction before signing. */
  deposit: Readonly<{ program: string; kind: "native" | "token"; mint: string; amount: string }>;
}>;
export type SolanaPrepare = Readonly<{ prepared: SolanaPrepared }>;
export type SolanaStatusRequest = Readonly<{
  requestId: Hash;
  /** The deposit's Solana signature (base58): with it the transfer is reported delivered, refunded or failed only when Relay's own list of the request's deposits holds it. */
  signature?: string;
}>;
export type SolanaStatus = BridgeStatus;
export type SolanaBalancesRequest = Readonly<{ account: string }>;
/** SOL and the lane's tokens, in base units; `partial` when a read failed. */
export type SolanaBalances = Readonly<{ balances: readonly Readonly<{ mint: string; amount: string }>[]; partial: boolean }>;

/* ---------- Bitcoin out ---------- */

/** A transfer from Bitcoin to a token on a chain Ravn serves. */
export type BitcoinIntent = Readonly<{
  /** The Bitcoin address that pays and is refunded (mainnet: `bc1q…`, `bc1p…`, `3…` or `1…`). */
  account: string;
  /** Who receives on the destination chain. For a token with a second step on Elysium, the wallet that signs it. */
  recipient: string;
  /** Bitcoin (`AGENT_BITCOIN_CHAIN_ID`), and a chain Ravn serves. */
  sourceChainId: number; destinationChainId: number;
  tokenIn: "BTC";
  /** The token received (a 0x address in lower case, the exact token address on Solana). */
  tokenOut: string;
  /** In satoshis. */
  amountIn: string; slippageBps?: number;
  /** `wallet`: a connected native SegWit wallet signs the PSBT; `address`: pay the deposit address from any wallet or exchange. */
  pay: "wallet" | "address";
}>;
/** The second step of a transfer into an Elysium token Ravn does not deliver: the Swap engine's swap, `intermediate` to `tokenOut`, signed by the recipient's EVM wallet once step 1 has landed. Amounts are base units. */
export type BitcoinFinish = Readonly<{
  /** The token step 1 delivers: `hype` (native HYPE, so the wallet has gas for step 2) or `usdc`. */
  via: "hype" | "usdc";
  intermediate: Address;
  /** The HYPE (wei) step 2 does not sell, so the wallet can pay for step 2's own transactions. */
  reserve: string;
  /** What step 2 sells: Ravn's guaranteed minimum less `reserve`, and Ravn's expected output less `reserve`. */
  sellMin: string; sellEstimate: string;
  tokenOut: Address; amountOut: string; minAmountOut: string;
  venues: readonly string[]; slippageBps: number;
  /** The fee step 2 carries when Ravn's route cannot, and the Swap fee on step 2, each as an amount of the intermediate and its rate. */
  bridgeFee?: Readonly<{ amount: string; bps: number }>; swapFee?: Readonly<{ amount: string; bps: number }>;
  networkFee: string | null;
  /** About how long step 2 takes once it is signed, in seconds. */
  etaSeconds: number;
}>;
export type BitcoinQuoteExtras = Readonly<{
  /** Whether the fee rides inside Ravn's route. */
  feeCarried: boolean;
  /** Ravn's venues (step 1's); step 2's are `finish.venues`. */
  venues: readonly string[]; noMinimum: boolean;
  /** Present only for a token Ravn does not deliver: the second step. */
  finish?: BitcoinFinish;
  /** Present (true) only on a direct route that cannot carry the fee while one is due. */
  feeUncollected?: true;
}>;
/** The quote has the first leg Ravn's (and, with `extras.finish`, a second leg that is the Swap engine's). */
export type BitcoinQuote = BridgeQuoteAnswer & Readonly<{ extras: BitcoinQuoteExtras }>;
/**
 * A Bitcoin deposit: send exactly `deposit.amount` satoshis to `deposit.address` (never after `expiresAt`), and, when `fee` is present, its amount to its address as a second output of the same
 * transaction. `psbt` (base64) is Ravn's ready-made transaction for a `bc1q…` sender, present only for `pay: "wallet"`. `quoteToken` and `statusRef` follow the transfer with `bitcoinStatus`.
 */
export type BitcoinPrepared = Readonly<{
  quote: BridgeQuoteView; extras: BitcoinQuoteExtras; quoteToken: string; statusRef: string; swapId: string | null;
  /** The second step, priced again with the fresh quote; absent for a token Ravn delivers. */
  finish?: BitcoinFinish;
  deposit: Readonly<{ address: string; amount: string; expiresAt: number | null }>;
  fee: Readonly<{ address: string; amount: string }> | null;
  psbt: string | null;
  /** Unix seconds, and the server's clock in milliseconds when it answered. */
  expiresAt: number; preparedAt: number;
  /** The size-band key that opened this swap (its fee in basis points), sent back with `bitcoinStatus`. */
  feeKey?: number;
}>;
export type BitcoinPrepare = Readonly<{
  prepared: BitcoinPrepared;
  /** The transfer's signed statement: sent back with `bitcoinStatus` and `finishBitcoin`. */
  ticket?: string;
}>;
export type BitcoinStatusRequest = Readonly<{
  quoteToken: string; statusRef: string;
  /** The deposit's Bitcoin transaction id. */
  txid?: string; feeKey?: number; ticket?: string;
  /** The chain the transfer delivers on (Elysium when left out). */
  destinationChainId?: number;
}>;
export type BitcoinStatus = BridgeStatus & Readonly<{
  /** What Ravn says it delivered, in base units of the token it delivered, once it did. */
  deliveredAmount?: string;
  /** The Bitcoin transaction that paid the deposit address, once it is seen. */
  txid?: string;
}>;
export type BitcoinBalanceRequest = Readonly<{ account: string }>;
/** In satoshis. `unconfirmed` is the net change still in the mempool and is negative while an unconfirmed spend is waiting. */
export type BitcoinBalance = Readonly<{ account: string; confirmed: string; unconfirmed: string }>;
/** The second step of a Bitcoin transfer: a fresh firm swap quote for `taker`, once step 1 has delivered. `tokenIn` is native HYPE or Elysium USDC. */
export type BitcoinFinishRequest = Readonly<{
  taker: Address; tokenIn: Address; tokenOut: Address;
  /** What step 1 delivered, less the reviewed `finish.reserve`. */
  sellAmount: string; slippageBps: number;
  /** The `ticket` of `prepareBitcoin`. */
  ticket: string;
}>;
/** The Swap API's own quote of step 2, unchanged (`transaction`, and the allowance or Permit2 approval it still needs), with the bridge fee on its price when one is taken. */
export type BitcoinFinishAnswer = Readonly<{ quote: SwapQuote & Readonly<{ bridgeFee?: Readonly<{ amount: string; bps: number; token: Address; recipient?: Address }> }> }>;

/* ---------- balances and claims ---------- */

export type BalancesRequest = Readonly<{
  account: Address; chainId: number;
  /** List every token the wallet holds, with dollar values and flags (the zap must be open). */
  scan?: boolean;
}>;
/** `usd`, `token` and `flag` come with a scan. `flag` is `unpriced` (no price anywhere) or `suspicious` (a name or symbol made to lure): a flagged token is listed, never hidden. */
export type BalanceRow = Readonly<{ address: Address; amount: string; usd?: number | null; token?: RouteToken; flag?: "unpriced" | "suspicious" }>;
export type Balances = Readonly<{ chainId: number; balances: readonly BalanceRow[]; partial: boolean }>;
/** The claim of a finished Elysium to HyperEVM withdrawal (`withdrawal`, with its transaction `hash` and `index`), or the redeem of a deposit's retryable ticket (`redeem`). */
export type ClaimRequest = Readonly<{ account: Address; hash: Hash; kind: "withdrawal" | "redeem"; index?: number }>;
export type ClaimAnswer = Readonly<{
  prepared: Readonly<{
    action: "claim" | "redeem"; chainId: number;
    steps: readonly BridgePreparedStep[];
    simulated: boolean; simulation?: "quoter" | "rpc" | "route";
    amount: string | null; token: Address | null; recipient: Address | null; ticketId?: string;
  }>;
}>;
