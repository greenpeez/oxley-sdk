import { DECIMAL, HEX, checkAddress, checkChain, checkFee, checkHash, checkIndex, checkNoFee, checkOptionalChain, checkOptionalHex, checkOptionalText, checkPrior, checkSlippage, checkText, checkUnits,
  integerIn, invalid, need } from "./agents-checks.js";
import type { AgentRequestOptions } from "./agents-types.js";
import type { AnyIntent, RouteContinueRequest, RoutePrepareAnswer, RoutePrepareRequest, RouteQuote, RouteQuoteRequest, RouteSignAnswer, RouteSignRequest, RouteStatus, RouteStatusRequest, RouteTokens, RouteTokensRequest,
  ZapCurves, ZapCurvesRequest, ZapIntent, ZapPrepareAnswer, ZapPrepareRequest, ZapQuote, ZapQuoteRequest, ZapStatus, ZapStatusRequest } from "./agents-route-types.js";
import type { Balances, BalancesRequest, BitcoinBalance, BitcoinBalanceRequest, BitcoinFinishAnswer, BitcoinFinishRequest, BitcoinIntent, BitcoinPrepare, BitcoinQuote, BitcoinStatus, BitcoinStatusRequest, ClaimAnswer, ClaimRequest,
  SolanaBalances, SolanaBalancesRequest, SolanaIntent, SolanaPrepare, SolanaQuote, SolanaStatus, SolanaStatusRequest } from "./agents-lane-types.js";

/** One POST of the client: the path, the JSON body and the call's options (the key and the retries are the client's). */
export type Post = <T>(path: string, body: unknown, request?: AgentRequestOptions) => Promise<T>;
const MAX_ASSETS = 8, WEIGHTS = 10_000;

/* ---------- what each lane checks before it sends ---------- */

function checkAnyIntent(intent: AnyIntent, name = "intent") {
  const ask = need(intent, `the ${name}`);
  checkText(ask.account, "account", 200); checkText(ask.recipient, "recipient", 200); checkText(ask.tokenIn, "tokenIn", 200); checkText(ask.tokenOut, "tokenOut", 200);
  checkChain(ask.sourceChainId, "sourceChainId"); checkChain(ask.destinationChainId, "destinationChainId"); checkUnits(ask.amountIn, "amountIn"); checkSlippage(ask.slippageBps as number | undefined);
  if (ask.evmAccount !== undefined) checkAddress(ask.evmAccount, "evmAccount");
  if (ask.pay !== undefined && ask.pay !== "wallet" && ask.pay !== "address") invalid("pay is wallet or address.");
}
const checkDepth = (depth: unknown) => { if (depth !== undefined && depth !== "estimate" && depth !== "full") invalid("depth is estimate or full."); };
function checkAssets<T>(list: unknown, name: string, each: (item: Record<string, unknown>) => T): T[] {
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_ASSETS) invalid(`${name} lists 1 to ${MAX_ASSETS} assets.`);
  return (list as unknown[]).map(item => each(need(item, `each of ${name}`)));
}
function checkZapIntent(intent: ZapIntent) {
  const ask = need(intent, "the zap");
  checkText(ask.account, "account", 200); checkText(ask.recipient, "recipient", 200); checkChain(ask.sourceChainId, "sourceChainId"); checkChain(ask.destinationChainId, "destinationChainId"); checkSlippage(ask.slippageBps as number | undefined);
  if (ask.evmAccount !== undefined) checkAddress(ask.evmAccount, "evmAccount");
  checkAssets(ask.sources, "sources", source => { checkText(source.token, "a source's token", 200); checkUnits(source.amountIn, "a source's amountIn"); });
  const weights = checkAssets(ask.targets, "targets", target => {
    checkText(target.token, "a target's token", 200);
    if (!integerIn(target.weightBps, 1, WEIGHTS)) invalid(`a target's weightBps is a whole number from 1 to ${WEIGHTS}.`);
    return target.weightBps as number;
  });
  if (weights.reduce((sum, weight) => sum + weight, 0) !== WEIGHTS) invalid(`the targets' weightBps sum to ${WEIGHTS}.`);
}
function checkSolanaIntent(intent: SolanaIntent, endpoint: string) {
  const ask = checkNoFee(intent, endpoint);
  checkText(ask.account, "account", 200); checkAddress(ask.recipient, "recipient"); checkChain(ask.sourceChainId, "sourceChainId"); checkChain(ask.destinationChainId, "destinationChainId");
  checkText(ask.tokenIn, "tokenIn", 200); checkAddress(ask.tokenOut, "tokenOut"); checkUnits(ask.amountIn, "amountIn"); checkSlippage(ask.slippageBps as number | undefined);
}
function checkBitcoinIntent(intent: BitcoinIntent, endpoint: string) {
  const ask = checkNoFee(intent, endpoint);
  checkText(ask.account, "account", 200); checkText(ask.recipient, "recipient", 200); checkChain(ask.sourceChainId, "sourceChainId"); checkChain(ask.destinationChainId, "destinationChainId");
  if (ask.tokenIn !== "BTC") invalid("tokenIn is BTC.");
  checkText(ask.tokenOut, "tokenOut", 200); checkUnits(ask.amountIn, "amountIn (satoshis)"); checkSlippage(ask.slippageBps as number | undefined);
  if (ask.pay !== "wallet" && ask.pay !== "address") invalid("pay is wallet or address.");
}
const checkFeeKey = (value: unknown) => { if (value !== undefined && !integerIn(value, 1, 100)) invalid("feeKey is a whole number from 1 to 100."); };

/**
 * The bridge's lanes beyond quote, build and status: any asset to any asset (`route-*`), zaps (`zap-*`), Solana to Elysium (`solana-*`), Bitcoin out (`bitcoin-*`), a wallet's balances and the Orbit claim. Each call is one
 * `POST /v1/bridge/<action>` with the key's own limits; every transaction in an answer is unsigned. An integrator fee is accepted only by `quoteRoute`, `continueRoute` and `prepareRouteStep` (and by `bridgeQuote` and
 * `buildBridge`): any other call refuses one before it is sent. A lane that is switched off answers 404 `UNKNOWN_BRIDGE_OPERATION` (`bridgeConfig()` says which are open: `anyRoute`, `zap`, each chain's `origin`).
 */
export function bridgeLanes(post: Post) {
  return {
    /* ---- any asset on any chain to any asset on any chain ---- */

    /** `POST /v1/bridge/route-quote`: the cheapest route for any asset to any asset, every provider asked in parallel (a bridge quote; `depth: "estimate"` counts as an estimate and cannot be prepared). With `integratorFee` the route is quoted on what is left and the transfer to send first comes back as `integratorFee`. */
    quoteRoute(ask: RouteQuoteRequest, request?: AgentRequestOptions): Promise<RouteQuote> {
      checkAnyIntent(ask); checkDepth(ask.depth); checkFee(ask.integratorFee);
      return post("/v1/bridge/route-quote", ask, request);
    },
    /** `POST /v1/bridge/route-continue`: the race again for the one remaining step of a two-step route, on what the first step delivered (needs that step's transaction as `prior`). Send the same `integratorFee` the route was quoted with. */
    continueRoute(ask: RouteContinueRequest, request?: AgentRequestOptions): Promise<RouteQuote> {
      const body = need(ask, "the route's intent, candidateId, delivered, ticket and prior");
      checkAnyIntent(ask.intent); checkText(body.candidateId, "candidateId", 200); checkUnits(body.delivered, "delivered"); checkText(body.ticket, "ticket"); checkPrior(body.prior); checkFee(ask.integratorFee);
      return post("/v1/bridge/route-continue", ask, request);
    },
    /** `POST /v1/bridge/route-prepare`: a step of a quoted route as unsigned `actions` to run in order, from a fresh quote at the step's provider, with a `buildId` when the step has an EVM transaction to report. The first step first carries the `integratorFee` transfer. */
    prepareRouteStep(ask: RoutePrepareRequest, request?: AgentRequestOptions): Promise<RoutePrepareAnswer> {
      const body = need(ask, "the step: intent, candidateId, stepIndex, amountIn, reviewed and ticket");
      checkAnyIntent(ask.intent); checkText(body.candidateId, "candidateId", 200); checkIndex(body.stepIndex, "stepIndex", 1); checkUnits(body.amountIn, "amountIn"); checkText(body.ticket, "ticket");
      const reviewed = need(body.reviewed, "reviewed: { minAmountOut, venues }");
      if (!DECIMAL.test(String(reviewed.minAmountOut)) || !Array.isArray(reviewed.venues) || reviewed.venues.some(venue => typeof venue !== "string")) invalid("reviewed is { minAmountOut, venues }: the step's minimum out and its venues, as you reviewed them.");
      if (body.prior !== undefined) checkPrior(body.prior);
      if (body.feePaid !== undefined) checkHash(need(body.feePaid, "feePaid: { txHash }").txHash, "feePaid.txHash");
      checkFee(ask.integratorFee);
      return post("/v1/bridge/route-prepare", ask, request);
    },
    /** `POST /v1/bridge/route-sign`: posts the signature of a `signature` action (EIP-712 typed data you signed) so the provider can run the step. Send the prepared step's `quoteToken` and `follow`. */
    signRoute(ask: RouteSignRequest, request?: AgentRequestOptions): Promise<RouteSignAnswer> {
      const body = checkNoFee(ask, "route-sign");
      checkText(body.quoteToken, "quoteToken"); if (typeof body.signature !== "string" || !HEX.test(body.signature) || body.signature.length < 4) invalid("signature is 0x hex.");
      checkOptionalHex(body.approvalSignature, "approvalSignature"); checkFeeKey(body.feeKey); checkOptionalText(body.follow, "follow");
      return post("/v1/bridge/route-sign", ask, request);
    },
    /** `POST /v1/bridge/route-status`: follows one step of a route: a Ravn step by its `quoteToken`, `statusRef` and the step's `txHash`, a Relay step with `provider: "relay"`, its `requestId` and `txHash`. With `buildId` and the step's own transaction, a successful one counts toward the volume (`report`). Wait `retryAfterMs` between asks. */
    routeStatus(ask: RouteStatusRequest, request?: AgentRequestOptions): Promise<RouteStatus> {
      const body = checkNoFee(ask, "route-status");
      checkChain(body.chainId, "chainId");
      for (const name of ["quoteToken", "statusRef", "txHash", "feeTxHash", "follow", "requestId", "buildId"]) checkOptionalText(body[name], name);
      checkFeeKey(body.feeKey);
      if (body.provider !== undefined && body.provider !== "relay") invalid("provider is relay, for a Relay step.");
      return post("/v1/bridge/route-status", ask, request);
    },
    /** `POST /v1/bridge/route-tokens`: a chain's tokens from the providers' lists and the chain itself (a search): by symbol or name, or one token by its address, mint or `BTC`. A token is `verified` only when a provider or the chain confirmed its decimals; an unverified one is refused in a quote. */
    searchBridgeTokens(ask: RouteTokensRequest, request?: AgentRequestOptions): Promise<RouteTokens> {
      const body = checkNoFee(ask, "route-tokens");
      checkChain(body.chainId, "chainId"); if (body.query !== undefined && typeof body.query !== "string") invalid("query is a symbol, a name or an address.");
      return post("/v1/bridge/route-tokens", ask, request);
    },

    /* ---- zaps ---- */

    /** `POST /v1/bridge/zap-quote`: the cheapest plan to sell several assets on one chain, bridge once, and receive one asset or a weighted basket on another: its legs, targets, totals and a signed `ticket` (a full quote counts as three bridge quotes; an estimate has no ticket). One fee for the whole zap. */
    quoteZap(ask: ZapQuoteRequest, request?: AgentRequestOptions): Promise<ZapQuote> {
      checkNoFee(ask, "zap-quote"); checkZapIntent(ask); checkDepth(ask.depth);
      return post("/v1/bridge/zap-quote", ask, request);
    },
    /** `POST /v1/bridge/zap-curves`: price impact against size for each candidate target on the destination chain, to set a basket's weights (counts as a swap quote). */
    zapCurves(ask: ZapCurvesRequest, request?: AgentRequestOptions): Promise<ZapCurves> {
      const body = checkNoFee(ask, "zap-curves");
      checkChain(body.destinationChainId, "destinationChainId");
      if (!Array.isArray(body.tokens) || body.tokens.length < 1 || body.tokens.length > MAX_ASSETS) invalid(`tokens lists 1 to ${MAX_ASSETS} candidate targets.`);
      for (const token of body.tokens as unknown[]) checkText(token, "a token", 200);
      if (typeof body.maxUsd !== "number" || !Number.isFinite(body.maxUsd) || body.maxUsd <= 0) invalid("maxUsd is the largest size to sample, in dollars.");
      return post("/v1/bridge/zap-curves", ask, request);
    },
    /** `POST /v1/bridge/zap-prepare`: the unsigned actions of one leg of a quoted zap (`sell-0`..., then `bridge`, then `buy-0`...), from the zap's ticket. A buy is prepared only after the bridge's last step was sent (`prior`). The answer carries a `buildId` to report. */
    prepareZapLeg(ask: ZapPrepareRequest, request?: AgentRequestOptions): Promise<ZapPrepareAnswer> {
      const body = checkNoFee(ask, "zap-prepare");
      checkZapIntent(ask.intent); checkText(body.ticket, "ticket"); checkText(body.legId, "legId", 100); checkUnits(body.amountIn, "amountIn");
      if (body.prior !== undefined) checkPrior(body.prior);
      if (body.stepIndex !== undefined) checkIndex(body.stepIndex, "stepIndex", 1);
      return post("/v1/bridge/zap-prepare", ask, request);
    },
    /** `POST /v1/bridge/zap-status`: where each leg of a zap is: a sell or a buy by its transaction, the bridge leg by its provider (a Ravn leg with its `route` status body). */
    zapStatus(ask: ZapStatusRequest, request?: AgentRequestOptions): Promise<ZapStatus> {
      const body = checkNoFee(ask, "zap-status");
      checkText(body.ticket, "ticket");
      if (!Array.isArray(body.legs) || body.legs.length < 1 || body.legs.length > 2 * MAX_ASSETS + 1) invalid("legs lists the zap's legs: { legId, chainId, txHash?, follow?, route? }.");
      for (const item of body.legs as unknown[]) {
        const leg = need(item, "each leg");
        checkText(leg.legId, "a leg's legId", 100); checkChain(leg.chainId, "a leg's chainId"); checkOptionalText(leg.txHash, "a leg's txHash"); checkOptionalText(leg.follow, "a leg's follow");
        if (leg.route !== undefined) checkChain(need(leg.route, "a leg's route").chainId, "a leg's route.chainId");
      }
      return post("/v1/bridge/zap-status", ask, request);
    },

    /* ---- Solana to Elysium ---- */

    /** `POST /v1/bridge/solana-quote`: a transfer from Solana (SOL or a token the lane takes) to USDC or HYPE on Elysium through Relay, in the shape of a bridge quote. */
    quoteSolana(ask: SolanaIntent, request?: AgentRequestOptions): Promise<SolanaQuote> { checkSolanaIntent(ask, "solana-quote"); return post("/v1/bridge/solana-quote", ask, request); },
    /** `POST /v1/bridge/solana-prepare`: a fresh Relay quote as one unsigned base64 Solana transaction for `account` to sign and send before `expiresAt`, with Relay's `requestId` to follow it. It is not an EVM transaction: it has no `buildId`. */
    prepareSolana(ask: SolanaIntent, request?: AgentRequestOptions): Promise<SolanaPrepare> { checkSolanaIntent(ask, "solana-prepare"); return post("/v1/bridge/solana-prepare", ask, request); },
    /** `POST /v1/bridge/solana-status`: follows a Solana to Elysium transfer by Relay's `requestId` and, optionally, the deposit's `signature`. */
    solanaStatus(ask: SolanaStatusRequest, request?: AgentRequestOptions): Promise<SolanaStatus> {
      const body = checkNoFee(ask, "solana-status");
      checkHash(body.requestId, "requestId"); checkOptionalText(body.signature, "signature", 200);
      return post("/v1/bridge/solana-status", ask, request);
    },
    /** `POST /v1/bridge/solana-balances`: SOL and the lane's tokens held by a Solana account (a search). */
    solanaBalances(ask: SolanaBalancesRequest, request?: AgentRequestOptions): Promise<SolanaBalances> { checkText(checkNoFee(ask, "solana-balances").account, "account", 200); return post("/v1/bridge/solana-balances", ask, request); },

    /* ---- Bitcoin out ---- */

    /** `POST /v1/bridge/bitcoin-quote`: a transfer from Bitcoin to a token on a chain Ravn serves. A token Ravn does not deliver on Elysium has a second step (`extras.finish`): finish it with `finishBitcoin`. */
    quoteBitcoin(ask: BitcoinIntent, request?: AgentRequestOptions): Promise<BitcoinQuote> { checkBitcoinIntent(ask, "bitcoin-quote"); return post("/v1/bridge/bitcoin-quote", ask, request); },
    /** `POST /v1/bridge/bitcoin-prepare`: a fresh Ravn quote executed and checked: the deposit address and exact amount (and a PSBT for a native SegWit wallet with `pay: "wallet"`), the `quoteToken` and `statusRef` that follow it and the transfer's `ticket`. A Bitcoin deposit has no `buildId`. */
    prepareBitcoin(ask: BitcoinIntent, request?: AgentRequestOptions): Promise<BitcoinPrepare> { checkBitcoinIntent(ask, "bitcoin-prepare"); return post("/v1/bridge/bitcoin-prepare", ask, request); },
    /** `POST /v1/bridge/bitcoin-status`: follows a Bitcoin transfer by `quoteToken` and `statusRef` (and the deposit's `txid` and the transfer's `ticket`). Wait `retryAfterMs` between asks. */
    bitcoinStatus(ask: BitcoinStatusRequest, request?: AgentRequestOptions): Promise<BitcoinStatus> {
      const body = checkNoFee(ask, "bitcoin-status");
      checkText(body.quoteToken, "quoteToken"); checkText(body.statusRef, "statusRef"); checkOptionalText(body.txid, "txid", 200); checkFeeKey(body.feeKey); checkOptionalText(body.ticket, "ticket"); checkOptionalChain(body.destinationChainId, "destinationChainId");
      return post("/v1/bridge/bitcoin-status", ask, request);
    },
    /** `POST /v1/bridge/bitcoin-balance`: the confirmed and unconfirmed satoshis of a Bitcoin address (a search). */
    bitcoinBalance(ask: BitcoinBalanceRequest, request?: AgentRequestOptions): Promise<BitcoinBalance> { checkText(checkNoFee(ask, "bitcoin-balance").account, "account", 200); return post("/v1/bridge/bitcoin-balance", ask, request); },
    /** `POST /v1/bridge/bitcoin-finish`: the second step of a Bitcoin transfer into an Elysium token Ravn does not deliver: the Swap engine's fresh firm quote for `taker`, once step 1 has delivered, from the transfer's `ticket`. The answer is `{ quote }`: approve what `quote.allowance` or `quote.permit2` still asks, then send `quote.transaction`. */
    finishBitcoin(ask: BitcoinFinishRequest, request?: AgentRequestOptions): Promise<BitcoinFinishAnswer> {
      const body = checkNoFee(ask, "bitcoin-finish");
      checkAddress(body.taker, "taker"); checkAddress(body.tokenIn, "tokenIn"); checkAddress(body.tokenOut, "tokenOut"); checkUnits(body.sellAmount, "sellAmount"); checkText(body.ticket, "ticket");
      if (body.slippageBps === undefined) invalid("slippageBps is required."); checkSlippage(body.slippageBps as number);
      return post("/v1/bridge/bitcoin-finish", ask, request);
    },

    /* ---- wallets and Orbit ---- */

    /** `POST /v1/bridge/balances`: a wallet's balances on a chain for the tokens the bridge lists (a search). With `scan: true` (and the zap open) every token the wallet holds, with its dollar value and a flag on a token that looks wrong. */
    balances(ask: BalancesRequest, request?: AgentRequestOptions): Promise<Balances> {
      const body = checkNoFee(ask, "balances");
      checkAddress(body.account, "account"); checkChain(body.chainId, "chainId"); if (body.scan !== undefined && typeof body.scan !== "boolean") invalid("scan is true or false.");
      return post("/v1/bridge/balances", ask, request);
    },
    /** `POST /v1/bridge/claim`: the unsigned claim of a finished Elysium to HyperEVM withdrawal (`kind: "withdrawal"`, with the withdrawal's `hash` and `index`) or the redeem of a deposit's retryable ticket (`kind: "redeem"`), simulated. Not ready: 409 `CLAIM_NOT_READY` with `etaAt`. */
    prepareClaim(ask: ClaimRequest, request?: AgentRequestOptions): Promise<ClaimAnswer> {
      const body = checkNoFee(ask, "claim");
      checkAddress(body.account, "account"); checkHash(body.hash, "hash"); if (body.kind !== "withdrawal" && body.kind !== "redeem") invalid("kind is withdrawal or redeem.");
      if (body.index !== undefined && !integerIn(body.index, 0, Number.MAX_SAFE_INTEGER)) invalid("index is a whole number.");
      return post("/v1/bridge/claim", ask, request);
    },
  };
}
export type BridgeLanes = ReturnType<typeof bridgeLanes>;
