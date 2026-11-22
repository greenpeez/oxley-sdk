/**
 * The Oxley Agent API's request and answer shapes (its OpenAPI 3.1 file is served at `/v1/openapi.json`). Amounts are decimal strings of base units; addresses are 0x strings.
 * Answers are typed by the fields the API documents; a provider's answer may carry more, which is kept as is. The route, zap, Solana, Bitcoin, balance and claim shapes are in
 * `agents-route-types.ts` and `agents-lane-types.ts` (exported from the same entry point).
 */
import type { RouteToken } from "./agents-route-types.js";

export type Address = `0x${string}`;
export type Hash = `0x${string}`;

/** A fee added on top of Oxley's, paid straight to `recipient` (whole basis points, from 1 up to the key's tier cap). */
export type AgentIntegratorFee = Readonly<{ recipient: Address; bps: number }>;

/** One unsigned transaction. The agent's own wallet signs and sends it. */
export type AgentTx = Readonly<{ chainId: number; from: Address; to: Address; data: `0x${string}`; value: string; gas?: string }>;
/** One step of a build, sent in the order the steps are returned. An integrator fee transfer is labelled `Integrator fee`. */
export type AgentStep = Readonly<{ kind: "approval" | "transaction"; label: string; tx: AgentTx;
  /** On a bridge approval: what it approves. */
  approval?: Readonly<{ token: Address; spender: Address; amount: string }> }>;

export type AgentKeyRequest = Readonly<{ address: Address; issuedAt: string; signature: `0x${string}` }>;
export type AgentKeyIssued = Readonly<{ key: string; owner: Address; tier: string }>;
/** The limits that apply to a key now. `quotes*` and `builds*` are swap calls; bridge quotes and builds have their own, per minute and per UTC day. */
export type AgentLimits = Readonly<{ quotesPerMinute: number; buildsPerMinute: number; quotesPerDay: number; readsPerMinute: number;
  bridgeQuotesPerMinute: number; bridgeQuotesPerDay: number; bridgeBuildsPerMinute: number; bridgeBuildsPerDay: number; maxIntegratorFeeBps: number }>;
export type AgentStanding = Readonly<{
  owner: Address; tier: string;
  /** All confirmed volume over 30 days, in USD. */
  volume30dUsd: number;
  /** The part that paid Oxley a fee: only this moves the key between tiers, by itself. */
  feePayingVolume30dUsd: number;
  limits: AgentLimits;
  /** Absent on the highest tier. `remainingUsd` is the fee-paying volume still missing. */
  nextTier?: Readonly<{ name: string; minVolumeUsd: number; remainingUsd: number }>;
}>;

/** A token Swap lists, on Elysium or on the chain asked for. Elysium's coin and every chain's coin use the placeholder address `0xeeee...eeee` (`AGENT_NATIVE_TOKEN`). */
export type SwapToken = Readonly<{
  address: Address; symbol: string; name: string; decimals: number;
  /** The token's artwork on the oxley site (a path), or null. */
  icon?: string | null;
  /** On Swap's own list (false for a token found by a search). */
  listed?: boolean;
  /** 0x routes it both ways with no known token tax; false when it does not, null when that was not decided. */
  verified?: boolean | null;
  /** When and where it launched, from its first mint's transaction (null when unknown). */
  launch?: Readonly<{ at: number; venue: string | null }> | null;
}>;
/**
 * `GET /v1/swap/tokens`: Swap's tokens on Elysium, or on the chain asked for (its coin, its wrapped coin and its dollar tokens). `chains` lists the chains Swap serves now (a chain not in it is
 * 400 `UNSUPPORTED_CHAIN`). `chainId` is present only off Elysium. `allowanceHolder` is the contract a 0x swap on that chain is approved to (null where 0x does not serve it); `wrappedNative` is the
 * chain's wrapped coin (null on a chain that has none to sell).
 */
export type SwapTokenList = Readonly<{
  enabled: boolean; ready: boolean; reason: string | null;
  tokens: readonly SwapToken[]; slippageBps: number;
  chainId?: number; chains?: readonly number[];
  allowanceHolder: Address | null; wrappedNative: Address | null;
}>;
/** The tokens `GET /v1/swap/search` found: on Elysium Swap's own search (`SwapToken`), on another chain the bridge's token search (`RouteToken`, with `chainId`, `kind` and `verified`; `partial` when a source did not answer). */
export type SwapSearch = Readonly<{ tokens: readonly (SwapToken | RouteToken)[]; chainId?: number; partial?: boolean }>;
export type SwapSearchQuery = Readonly<{
  /** A name or symbol, or a contract address (at most 64 characters). */
  q: string;
  /** The chain to search: one of `swapTokens().chains`. Elysium (99901) when left out. */
  chainId?: number;
}>;
export type SwapPriceQuery = Readonly<{
  /** The chain of the swap: one of `swapTokens().chains`. Elysium (99901) when left out; a chain Swap does not serve is 400 `UNSUPPORTED_CHAIN`. */
  chainId?: number;
  sellToken: Address; buyToken: Address; sellAmount: string; taker?: Address; slippageBps?: number;
  /** On Elysium through 0x it is taken inside the swap; through a Nest pool and on every other chain it is a transfer of its share of `sellAmount`, sent first, and the swap is for what is left. */
  integratorFee?: AgentIntegratorFee;
}>;
/** The integrator's fee on a swap answer. `method` is `0x` when 0x takes it inside the swap, and `transfer` when it is a separate `Integrator fee` step, sent first (a Nest pool route, and every swap off Elysium). */
export type SwapPartnerFee = Readonly<{ recipient: Address; bps: number; amount: string; token: Address; method: "0x" | "transfer" }>;
export type SwapVenueQuote = Readonly<{ venue: "zeroex" | "nest" | "enso"; buyAmount: string; sources?: readonly string[] }>;
export type SwapPrice = Readonly<{
  /** The chain of the swap, when it is not Elysium. */
  chainId?: number;
  sellToken: Address; buyToken: Address; sellAmount: string;
  /** What arrives, in base units of the buy token, after every fee. */
  buyAmount: string; minBuyAmount?: string; liquidityAvailable?: boolean; sources?: readonly string[];
  /** Oxley's own fee, when one is set: always inside the swap (0x's fee, or on a Nest pool route the swap transaction's own transfer to `recipient`). */
  fee?: Readonly<{ amount: string; bps: number; token: Address; recipient?: Address }>; partnerFee?: SwapPartnerFee;
  /** The network fee estimate in the smallest unit of the chain's coin (HYPE wei on Elysium), when known. */
  networkFee?: string | null;
  /** Every venue compared, best first, when two or more answered. */
  quotes?: readonly SwapVenueQuote[];
  /** Present when the taker's allowance for the sell token is short: the contract to approve and the current allowance. */
  allowance?: Readonly<{ spender: Address; actual: string; resetFirst?: boolean }> | null;
  /** 0x's token tax that applies to this swap, in basis points (null: could not be determined). */
  tax?: Readonly<{ sellBps: number | null; buyBps: number | null }>;
}> & Readonly<Record<string, unknown>>;
export type SwapQuote = SwapPrice & Readonly<{
  /** `pool` is a swap through Nest's pools (Elysium); `enso` is Enso's router on a chain 0x does not serve; `wrap` and `unwrap` are a chain's coin and its wrapped coin. */
  kind?: "swap" | "wrap" | "unwrap" | "pool" | "enso";
  transaction: Readonly<{ to: Address; data: `0x${string}`; value: string; gas: string | null }>;
  /** Unix seconds after which the build must be made again before sending. */
  expiresAt?: number;
  /** Whether Enso's Quoter or the chain's node ran the swap before it was offered (an `enso` quote). */
  simulated?: boolean;
  /** On a `pool` quote: Permit2's allowance of the router for the sell token. */
  permit2?: Readonly<{ router: Address; amount: string; expiration: number; approveUntil: number }>;
}>;
export type SwapBuildRequest = Readonly<{
  /** The chain of the swap. Elysium (99901) when left out. */
  chainId?: number;
  sellToken: Address; buyToken: Address; sellAmount: string; taker: Address; slippageBps?: number; integratorFee?: AgentIntegratorFee;
}>;
/** An unsigned swap. Every step is on the swap's chain (`tx.chainId`): the `Integrator fee` transfer first when there is one as a transfer, then the approvals still needed, then the swap. */
export type SwapBuild = Readonly<{ buildId: string; quote: SwapQuote; steps: readonly AgentStep[] }>;
export type ReportOutcome = "counted" | "pending" | "failed" | "mismatch" | "expired" | "duplicate";
export type SwapStatus = Readonly<{ status: "pending" | "success" | "reverted"; report?: ReportOutcome | "unknown" | "invalid" }> & Readonly<Record<string, unknown>>;
/** `GET /v1/swap/status`: the transaction's outcome on its chain (Elysium when none is named; with only a buildId, the build's own chain). */
export type SwapStatusQuery = Readonly<{ hash: Hash; chainId?: number; buildId?: string }>;

/** A chain of the bridge. `kind` is `evm`, `svm` (Solana) or `btc` (Bitcoin); `origin` and `destination` say whether a transfer may start or end there (absent: both). */
export type BridgeChain = Readonly<{
  id: number; key: string; name: string; available: boolean; reason: string | null;
  kind?: "evm" | "svm" | "btc"; role?: "endpoint" | "hop"; order?: number; icon?: string | null; nativeSymbol?: string | null; explorer?: string | null; walletRpc?: string | null;
  elysium?: boolean; live?: boolean | null; origin?: boolean; destination?: boolean; originReason?: string | null;
}>;
export type BridgeToken = Readonly<{ chainId: number; address: string; symbol: string; name: string; decimals: number }>;
/** One directed lane between two chains. `route` says how it runs (`race`: more than one provider serves it directly and the quote takes the cheapest, `stop`: two steps through `via`). */
export type BridgeLane = Readonly<{
  from: number; to: number; available: boolean; reason: string | null;
  route?: "enso" | "relay" | "ravn" | "canonical-deposit" | "via-hyperevm" | "canonical-withdraw" | "withdraw-via-hyperevm" | "race" | "stop" | null;
  slow?: boolean; etaSeconds?: number | null; providers?: readonly ("enso" | "ravn" | "relay")[]; via?: number;
}>;
/** What the bridge offers. `anyRoute` is true when the `route-*` actions are open, and `zap` is present when the zap is open (with the most assets it sells and receives). */
export type BridgeConfig = Readonly<{
  chains: readonly BridgeChain[]; tokens: readonly BridgeToken[]; lanes: readonly BridgeLane[];
  anyRoute?: boolean; zap?: Readonly<{ maxSources: number; maxTargets: number }>;
  enabled?: boolean; ready?: boolean; blockers?: readonly string[]; placeholders?: readonly string[];
  providers?: Readonly<{ enso: boolean; v4: boolean; orbit: boolean; orbitWithdraw?: boolean }>;
  intoElysium?: "auto" | "direct" | "via-hyperevm"; outOfElysium?: "auto" | "direct" | "via-hyperevm";
  orbit?: Readonly<{ deposit: boolean; withdraw: boolean; claim: boolean; feeMode: "native" | "fee-token"; confirmPeriodBlocks: number; withdrawalEtaSeconds: number; reason: string | null }>;
  limits?: Readonly<{ maxUsd: number | null; slippageBps: Readonly<{ default: number; min: number; max: number }> }>;
  /** The lower-case Elysium token addresses a Bitcoin sell can end in directly (the Bitcoin lane's one-step tokens). */
  ravnElysiumTokens?: readonly string[];
  /** The same tokens with their symbol and decimals. */
  bitcoinDestinations?: readonly RouteToken[];
  /** Whether a Bitcoin sell may end in any Elysium token with a pool (a second step through `bitcoinFinish`). */
  bitcoinFinish?: boolean;
}> & Readonly<Record<string, unknown>>;
/** A transfer. It starts on an EVM chain; `recipient` is a Solana address when the destination is Solana. */
export type BridgeIntent = Readonly<{
  account: Address; recipient: string; sourceChainId: number; destinationChainId: number; tokenIn: Address; tokenOut: string; amountIn: string;
  slippageBps?: number;
  /** Also deliver a little HYPE for gas on Elysium (USDC into Elysium only). */
  gasTopUp?: boolean;
  integratorFee?: AgentIntegratorFee;
  /** An Enso step of a route quoted with `quoteRoute`: its ticket, which step, and (after the first) the transaction of the step before. The step's fee role comes from the ticket. */
  route?: BridgeRouteRef;
}>;
/** `route` of a bridge quote or build: the route the Enso step is of. */
export type BridgeRouteRef = Readonly<{ ticket: string; stepIndex: 0 | 1; prior?: Readonly<{ chainId: number; txHash: string }> }>;
export type BridgeBuildRequest = BridgeIntent & Readonly<{
  /** The provider that quoted the first leg (`legs[0].quote.provider`), so the build uses the same one. */
  via?: string;
}>;
export type BridgeIntegratorFee = Readonly<{ recipient: Address; bps: number; amount: string; token: string; chainId: number }>;
/** The fees of a hop: the bridge's and the network's in dollars, and the fee of oxley's own (`oxleyFee`, base units of `tokenIn`) when one applies. */
export type BridgeFees = Readonly<{
  bridgeFeeUsd?: string | null; networkCostUsd?: string | null;
  oxleyFee?: Readonly<{ amount: string; bps: number }>;
  /** The Swap fee on a swap step that also carries the bridge fee (the Bitcoin lane's second step). */
  swapFee?: Readonly<{ amount: string; bps: number }>;
}>;
export type BridgeQuoteView = Readonly<{
  provider: string; sourceChainId: number; destinationChainId: number; tokenIn: string; tokenOut: string; amountIn: string;
  /** What arrives, in base units, after every fee. */
  amountOut: string; minAmountOut?: string; validUntil?: number; etaSeconds?: number | null; fees?: BridgeFees;
}> & Readonly<Record<string, unknown>>;
export type BridgeLegQuote = Readonly<{
  index: number; kind: string; provider: string; chainId: number; destinationChainId: number; status: "quoted" | "indicative" | "unavailable"; reason?: string; quote?: BridgeQuoteView;
}> & Readonly<Record<string, unknown>>;
export type BridgePlan = Readonly<{ ok: boolean; mode: string; legs: readonly unknown[] }> & Readonly<Record<string, unknown>>;
/** A quote's own fields: the plan, the quote of every hop and when it was made (Unix milliseconds). */
export type BridgeQuoteAnswer = Readonly<{ plan: BridgePlan; legs: readonly BridgeLegQuote[]; checkedAt: number }>;
export type BridgeQuote = BridgeQuoteAnswer & Readonly<{ integratorFee?: BridgeIntegratorFee }> & Readonly<Record<string, unknown>>;
/** One step as the bridge prepares it: `fee` is the site's own fee transfer (a canonical deposit's), which an agent sends in order like any other transaction. */
export type BridgePreparedStep = Readonly<{ kind: "approval" | "fee" | "transaction"; label: string; tx: AgentTx; approval?: Readonly<{ token: Address; spender: Address; amount: string }> }>;
/** One leg of a plan. `bridge` is a deposit or a bridge leg, `swap` a swap hop, `withdraw` the Orbit withdrawal from Elysium (slow) and `claim` its claim after the challenge period. */
export type BridgePlanLeg = Readonly<{
  index: number; kind: "bridge" | "swap" | "withdraw" | "claim"; provider: "enso" | "relay" | "v4" | "orbit" | "ravn" | "swap";
  chainId: number; destinationChainId: number; tokenIn: Address; tokenOut: string; slow?: boolean; etaSeconds?: number | null;
  /** The leg only carries the transfer to a hop chain: it is quoted without oxley's fee, which the next leg pays. */
  hop?: boolean;
}>;
/** A leg as prepared: the leg, its quote, its steps, whether it was simulated and when it expires (Unix seconds). */
export type BridgePrepared = Readonly<{
  leg: BridgePlanLeg; quote: BridgeQuoteView; steps: readonly BridgePreparedStep[]; simulated: boolean; expiresAt: number; preparedAt?: number;
  /** Who proved the transaction executes now: Enso's Quoter, the chain's node, or only the route's own gas figure. */
  simulation?: "quoter" | "rpc" | "route";
}>;
export type BridgeBuild = Readonly<{
  buildId: string; plan: BridgePlan;
  /** The first leg as prepared: its leg, quote, steps, `simulated` and `expiresAt`. */
  prepared: BridgePrepared & Readonly<Record<string, unknown>>;
  steps: readonly AgentStep[]; integratorFee?: BridgeIntegratorFee;
}> & Readonly<Record<string, unknown>>;
export type BridgeStatusKind = "bridge" | "relay" | "swap" | "orbit-deposit" | "orbit-withdrawal";
export type BridgeStatusRequest = Readonly<{ chainId: number; txHash: Hash; kind?: BridgeStatusKind; buildId?: string }>;
/** The delivery's progress. On a failed transfer `refundChainId` and `refundTxHash` say where the input came back, when they are known. */
export type BridgeDelivery = Readonly<{
  state: "pending" | "inflight" | "delivered" | "failed" | "manual" | "unknown"; phase: string | null; destinationChainId: number | null; destinationTxHash: string | null;
  executionTxHash?: string | null; refundChainId?: number | null; refundTxHash?: string | null; deadline?: string | null;
  /** A canonical (Orbit) transfer only: when the next step is expected (Unix seconds) and, for a withdrawal, whether its claim can be prepared now. */
  etaAt?: number | null; claimable?: boolean;
}>;
export type BridgeStatus = Readonly<{
  source: "pending" | "success" | "reverted" | "unknown";
  delivery: BridgeDelivery | null;
  stale?: boolean; retryAfterMs?: number; report?: ReportOutcome | "unknown" | "invalid";
}> & Readonly<Record<string, unknown>>;
export type ReportResult = Readonly<{ outcome: ReportOutcome; volume30dUsd: number; feePayingVolume30dUsd: number }>;

export type AgentRequestOptions = Readonly<{ signal?: AbortSignal }>;
