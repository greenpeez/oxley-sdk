/**
 * The Agent API's route and zap shapes: any asset on any chain to any asset on any chain (`POST /v1/bridge/route-*`) and the zap (`zap-*`), as the API's own code answers them (the OpenAPI file
 * at `/v1/openapi.json` names the same fields). Amounts are decimal strings of base units; an address is a 0x string on an EVM chain, a base58 string on Solana and a Bitcoin address on Bitcoin.
 * A route or a zap is answered as `actions` to run in order (`RouteAction`), a swap or an Enso build as `steps`.
 */
import type { Address, AgentIntegratorFee, AgentTx, BridgeIntegratorFee, BridgeQuote, BridgeStatus, Hash } from "./agents-types.js";

/** What was asked for in a transfer of any asset on any chain to any asset on any chain. */
export type AnyIntent = Readonly<{
  /** The wallet that pays: an EVM address, a Solana account or a Bitcoin address. */
  account: string;
  /** Who receives on the destination chain, as an address of that chain's kind. */
  recipient: string;
  /** The EVM wallet that signs every step after the first, when the payer is a Solana or Bitcoin wallet. */
  evmAccount?: Address;
  /** Any chain of `bridgeConfig()`, Solana (`AGENT_SOLANA_CHAIN_ID`) and Bitcoin (`AGENT_BITCOIN_CHAIN_ID`) included. */
  sourceChainId: number; destinationChainId: number;
  /** A 0x address (the native coin is `AGENT_NATIVE_TOKEN`), a Solana token address, or `BTC`. Look a token up with `searchBridgeTokens`. */
  tokenIn: string; tokenOut: string;
  amountIn: string; slippageBps?: number;
  /** Bitcoin starts only: how the deposit is paid. */
  pay?: "wallet" | "address";
}>;

export type RouteProvider = "enso" | "ravn" | "relay" | "relay-solana" | "swap";
/** Which flow runs a step. An `enso` or `solana-relay` step is prepared by `buildBridge` (with `route`) or `prepareSolana`, a `bitcoin` step by `prepareBitcoin`, the rest by `prepareRouteStep`. */
export type RouteFlow = "enso" | "solana-relay" | "bitcoin" | "ravn-evm" | "ravn-solana" | "relay-evm" | "relay-svm" | "swap";
/** What a swap inside a route is held to: its input and least expected value in dollars (priced independently of the venue), and how far under the input's market value it is expected to pay. */
export type RouteSwapGuard = Readonly<{
  token?: Address; minAmount?: string; inputUsd: number; minUsd: number; impactBps: number;
  prices?: readonly Readonly<{ chainId: number; token: string; usd: number; decimals: number }>[];
  /** The token the swap ends in has no independent price: `minUsd` and `impactBps` are 0 and mean nothing. */
  impactUnknown?: true;
  /** `impactBps` is the whole shortfall of the step's delivery under the input's market value, the bridge's own costs included. */
  costsIncluded?: true;
}>;
/** One step of a route: one signature, with its approvals, by one wallet on one chain. */
export type RouteStep = Readonly<{
  /** 0 or 1. */
  index: number; provider: RouteProvider; flow: RouteFlow;
  /** Who signs: `source` is the paying wallet, `evm` the EVM wallet. */
  signer: "source" | "evm";
  /** The chain the step starts on, and the one it ends on. */
  chainId: number; destinationChainId: number;
  tokenIn: string; tokenOut: string; amountIn: string; amountOut: string; minAmountOut: string;
  /** The bridges and venues the step runs through. */
  venues: readonly string[];
  etaSeconds: number | null;
  /** What the signer pays on top for this step's own transactions, in dollars (null: unknown). */
  gasUsd: number | null;
  /** Any other cost paid on top of the input (Enso's native bridge fees), in dollars; null when none. */
  extraUsd: number | null;
  /**
   * The fee this step carries: exactly one step of a route does (the one that charges it). `bps` and `amount` (base units of `tokenIn`) are the rate and the amount; `wallet` is the wallet the fee is paid
   * to, on a step whose fee is a payment of its own (a Ravn step's fee transfer, a Swap step's fee): check it against the transfer you are asked to sign.
   */
  oxleyFee?: Readonly<{ bps: number; amount: string; wallet?: string }>;
  /** Whether the provider takes the fee inside its route. When false the fee is a `fee` action of the step, or taken on the final Elysium swap. */
  feeCarried: boolean;
  /** The size-band key that quoted this step (its fee in basis points), sent back by the server with later calls of the step. */
  feeKey?: number;
  swapGuard?: RouteSwapGuard;
}>;
export type RouteKind = "direct" | "middle" | "finish" | "start";
/** One way to do the whole transfer. */
export type RouteCandidate = Readonly<{
  /** The candidate's name, sent back with `prepareRouteStep` and `continueRoute` (for example `ravn`, `enso`, `ravn>enso@8453`). */
  id: string;
  /** `direct`: one provider (or Enso's own plan); `middle`: two steps through `via`; `finish`: delivered to Elysium, then a Swap step; `start`: a Swap step on Elysium, then onward. */
  kind: RouteKind;
  via?: Readonly<{ chainId: number; token: string }>;
  steps: readonly RouteStep[];
  /** The last step's amounts. */
  amountOut: string; minAmountOut: string; etaSeconds: number | null;
  outUsd: number | null; costUsd: number | null;
  /** What the candidate is ranked on: what you end with in dollars less every cost (null when no price was known). */
  scoreUsd: number | null;
  /** Enso's full quote, when the first step is Enso's: build it with `buildBridge` and `route`. */
  enso?: BridgeQuote;
  /** The server's signed statement of this candidate, sent back unchanged with `prepareRouteStep` and `continueRoute`. Absent on an estimate. */
  ticket?: string;
}>;
export type RouteRefusal = Readonly<{ provider: RouteProvider; kind: RouteKind; code: string }>;
/** The race's answer. */
export type RouteQuote = Readonly<{
  winner: RouteCandidate;
  /** The other candidates, best first. */
  others: readonly RouteCandidate[];
  /** Who was asked and gave no route, by code. */
  refused: readonly RouteRefusal[];
  /** How the candidates were compared: by what you end with in dollars after every cost, or by the amount alone when no price was known. */
  ranking: "usd" | "amount";
  checkedAt: number;
  /** Present only on an estimate: what it rests on (`quotedAt` is when that quote was made, in milliseconds). */
  estimate?: Readonly<{ source: "recent" | "light"; quotedAt: number }>;
  /** The integrator's fee transfer to send first, when `integratorFee` was sent. */
  integratorFee?: BridgeIntegratorFee;
}>;
/** `route-quote`: the intent, how deep the race is, and an integrator fee (the route is quoted on what is left after it). */
export type RouteQuoteRequest = AnyIntent & Readonly<{
  /** `full` (the default) races every provider and signs each candidate; `estimate` answers from memory or one light race, carries no ticket and cannot be prepared. */
  depth?: "estimate" | "full";
  integratorFee?: AgentIntegratorFee;
}>;
/** The transaction that sent the step before this one: its chain, and its hash (a Solana signature or a Bitcoin transaction id for a step on those chains). */
export type RoutePrior = Readonly<{ chainId: number; txHash: string }>;
/** `route-continue`: the next step of a two-step route, once the first has landed. Send the same `integratorFee` the route was quoted with. */
export type RouteContinueRequest = Readonly<{
  intent: AnyIntent; candidateId: string;
  /** What the first step delivered. */
  delivered: string;
  ticket: string; prior: RoutePrior; integratorFee?: AgentIntegratorFee;
}>;
/** What the wallet does, in order: `reset`, `approval`, `transaction`, `transfer` (a deposit) and `fee` carry a `tx` to send; `signature` is EIP-712 typed data to sign and post with `signRoute`; `solana` is one unsigned base64 transaction. */
export type RouteAction =
  | Readonly<{ kind: "reset" | "approval" | "transaction" | "transfer" | "fee"; label: string; tx: AgentTx; approval?: Readonly<{ token: Address; spender: Address; amount: string }> }>
  | Readonly<{ kind: "signature"; label: string; chainId: number; typedData: Readonly<{ domain: Readonly<Record<string, unknown>>; types: Readonly<Record<string, readonly Readonly<{ name: string; type: string }>[]>>; primaryType: string; message: Readonly<Record<string, unknown>> }> }>
  | Readonly<{ kind: "solana"; label: string; transaction: string }>;
/** A route action that carries a transaction to send. */
export type RouteTxAction = Extract<RouteAction, { tx: AgentTx }>;
/** A step prepared, unsigned. */
export type RoutePrepared = Readonly<{
  step: RouteStep; actions: readonly RouteAction[];
  /** Whether the EVM actions may go to the wallet as one atomic batch (EIP-5792). */
  batch: boolean;
  /** Keys for `signRoute` and `routeStatus` (a Relay step has no token: ""). */
  quoteToken: string;
  /** A Ravn step's reference, or a Relay step's request id; replaced by the answer of `signRoute` when it gives one. */
  statusRef: string | null; swapId: string | null;
  feeKey?: number;
  /** The server's signed follow token, sent back with every `signRoute` and `routeStatus` of the step. Absent for a Swap step. */
  follow?: string;
  /** Unix seconds: ask again after it. */
  expiresAt: number;
  /** The server's clock in milliseconds when it answered. */
  preparedAt: number;
}>;
export type RoutePrepareRequest = Readonly<{
  intent: AnyIntent; candidateId: string;
  /** 0 or 1. */
  stepIndex: number;
  /** What the step spends: the step's own `amountIn` from the quote (for the second step, from `continueRoute`). */
  amountIn: string;
  /** What you reviewed: a fresh quote that delivers less than `minAmountOut` is refused (`PRICE_MOVED`). */
  reviewed: Readonly<{ minAmountOut: string; venues: readonly string[] }>;
  ticket: string;
  /** The transaction that sent the step before: required on a step that carries no fee (the second of two). */
  prior?: RoutePrior;
  /** The transaction that already paid oxley's fee for this step, when a route that cannot carry the fee was paid first. */
  feePaid?: Readonly<{ txHash: Hash }>;
  /** On the first step its transfer is the first action. Send the same one the route was quoted with. */
  integratorFee?: AgentIntegratorFee;
}>;
export type RoutePrepareAnswer = Readonly<{
  /** Present when the step has an EVM transaction a report can confirm: report the main transaction with it. */
  buildId?: string;
  prepared: RoutePrepared;
  integratorFee?: BridgeIntegratorFee;
}>;
/** `route-sign`: the signature of a `signature` action. */
export type RouteSignRequest = Readonly<{ quoteToken: string; signature: `0x${string}`; approvalSignature?: `0x${string}`; feeKey?: number; follow?: string }>;
export type RouteSignAnswer = Readonly<{ accepted: true; statusRef: string | null }>;
/** `route-status` for a Ravn step: its keys, and the step's own source transaction when there is one. `feeTxHash` is the transaction that carried a fee Ravn collects beside the swap. */
export type RouteRavnStatusBody = Readonly<{ chainId: number; quoteToken: string; statusRef?: string; txHash?: string; feeTxHash?: string; feeKey?: number; follow?: string }>;
/** `route-status` for a Relay step: Relay's request id (`prepared.statusRef`) and the step's own source transaction (an EVM hash or a Solana signature). */
export type RouteRelayStatusBody = Readonly<{ provider: "relay"; chainId: number; requestId: string; txHash?: string; follow?: string }>;
export type RouteStatusBody = RouteRavnStatusBody | RouteRelayStatusBody;
/** `route-status`: a step's keys, and with `buildId` and the step's own `txHash` a successful transaction also counts toward the volume. */
export type RouteStatusRequest = RouteStatusBody & Readonly<{ buildId?: string }>;
export type RouteStatus = BridgeStatus & Readonly<{
  /** What the destination delivered, in base units of the token delivered, once it did. */
  deliveredAmount?: string;
}>;
/** One token of a chain as the bridge's token search lists it. `verified` is true only when a provider or the chain confirmed its decimals; `listed: false` means only a market list or a read of the chain knows it. */
export type RouteToken = Readonly<{
  chainId: number; address: string; symbol: string; name: string; decimals: number; kind: "native" | "erc20";
  icon: "usdc" | "hype" | "eth" | "bnb" | "sol" | null; verified: boolean; listed?: boolean;
  /** A path of the oxley site's token-image route. */
  logo?: string;
  /** The token's route when it is an EQX token. */
  eq: Readonly<{ ticker: string; poolId: string; mode: "single" | "two-leg-v4" | "two-leg-enso" | "off"; available: boolean; reason: string | null }> | null;
}>;
export type RouteTokensRequest = Readonly<{
  chainId: number;
  /** A symbol or a name to search, or one token's address or mint to look up. */
  query?: string;
}>;
export type RouteTokens = Readonly<{ chainId: number; tokens: readonly RouteToken[]; partial: boolean }>;

/* ---------- zaps ---------- */

/** One asset sold on the source chain: an exact amount in base units. */
export type ZapSource = Readonly<{ token: string; amountIn: string }>;
/** One asset received on the destination chain and its share, in basis points of what arrives. A single-asset zap is one target at 10,000. */
export type ZapTarget = Readonly<{ token: string; weightBps: number }>;
/** A zap: sell several assets on one chain, bridge once, receive one asset or a weighted basket. */
export type ZapIntent = Readonly<{
  /** The source chain's signer. */
  account: string;
  /** The EVM wallet that signs any EVM leg after the first, when the payer is not an EVM wallet. */
  evmAccount?: Address;
  recipient: string; sourceChainId: number; destinationChainId: number;
  /** At most 8. */
  sources: readonly ZapSource[];
  /** At most 8; the weights sum to 10,000. */
  targets: readonly ZapTarget[];
  slippageBps?: number;
}>;
/** One leg of a zap, in the order it runs: `sell` (a swap on the source chain into the bridge currency), `bridge` (one route candidate) and `buy` (a swap on the destination chain into one target). */
export type ZapLeg = Readonly<{
  /** `sell-0`, `sell-1`..., `bridge`, `buy-0`... */
  id: string; kind: "sell" | "bridge" | "buy"; chainId: number; destinationChainId: number; tokenIn: string; tokenOut: string;
  amountIn: string; amountOut: string; minAmountOut: string;
  /** The leg's price impact against an independent price, in basis points (null when unknown). */
  impactBps: number | null;
  costUsd: number | null; feesUsd: number | null; gasUsd: number | null;
  venues: readonly string[];
  /** For a `bridge` leg: the route candidate it runs, unchanged. */
  route?: Readonly<{ candidateId: string; ticket?: string; intent: AnyIntent; steps?: readonly RouteStep[]; enso?: BridgeQuote }>;
}>;
export type ZapTargetOut = Readonly<{ token: string; weightBps: number; amountOut: string; minAmountOut: string; usd: number | null; impactBps: number | null }>;
export type ZapQuoteRequest = ZapIntent & Readonly<{
  /** `full` (the default) races the bridge and signs the plan; `estimate` carries no ticket and cannot be prepared. */
  depth?: "estimate" | "full";
}>;
/** The cheapest plan for a zap. The totals are in dollars (null when unpriced); `lostUsd` is `sendUsd` less `receiveUsd`. One fee is taken for the whole zap, on the bridge leg. */
export type ZapQuote = Readonly<{
  intent: ZapIntent; depth: "estimate" | "full"; legs: readonly ZapLeg[]; targets: readonly ZapTargetOut[];
  sendUsd: number | null; receiveUsd: number | null; lostUsd: number | null; feesUsd: number | null; impactUsd: number | null; gasUsd: number | null;
  /** The wallet prompts the run needs, with batching and without it. */
  prompts: Readonly<{ batched: number; unbatched: number }>;
  /** The server's signed statement of the zap, sent back with `prepareZapLeg` and `zapStatus`. Absent on an estimate. */
  ticket?: string;
  checkedAt: number;
}>;
export type ZapCurvesRequest = Readonly<{
  destinationChainId: number;
  /** The candidate targets (at most 8). */
  tokens: readonly string[];
  /** The largest size sampled, in dollars. */
  maxUsd: number;
}>;
/** Price impact against size for each candidate target; `points` ascend by `usd`. */
export type ZapCurves = Readonly<{ curves: readonly Readonly<{ token: string; points: readonly Readonly<{ usd: number; impactBps: number }>[] }>[]; checkedAt: number }>;
export type ZapPrepareRequest = Readonly<{
  intent: ZapIntent; ticket: string; legId: string;
  /** What the leg spends now: at most what the quote said (a buy: at most 125% of it, what the bridge really delivered). */
  amountIn: string;
  /** The transaction that sent the bridge's last step: a buy is prepared only after it. */
  prior?: RoutePrior;
  /** The bridge leg's own step (0 or 1) when its route has two. */
  stepIndex?: 0 | 1;
}>;
export type ZapStatusRequest = Readonly<{
  ticket: string;
  legs: readonly Readonly<{ legId: string; chainId: number; txHash?: string; follow?: string; route?: RouteStatusBody }>[];
}>;
export type ZapStatus = Readonly<{ legs: readonly (Readonly<{ legId: string }> & RouteStatus)[]; checkedAt: number }>;
export type ZapPrepareAnswer = RoutePrepareAnswer;
