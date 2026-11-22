import assert from "node:assert/strict";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import { AGENT_BITCOIN_CHAIN_ID, AGENT_NATIVE_TOKEN, AGENT_SOLANA_CHAIN_ID, AGENT_SWAP_CHAIN_ID, AgentApiError, agentTransaction, checkAgentSteps, checkRouteActions, createOxleyAgentClient,
  type AnyIntent, type BalancesRequest, type BitcoinIntent, type BitcoinPrepare, type BitcoinQuote, type ClaimAnswer, type RouteAction, type RoutePrepareAnswer, type RouteQuote, type RouteStatus,
  type RouteStep, type RouteTxAction, type SolanaIntent, type SolanaPrepare, type SolanaQuote, type SwapBuild, type SwapPrice, type SwapSearch, type SwapTokenList, type ZapIntent, type ZapQuote, type ZapStatus } from "../src/agents.js";

/**
 * The Agent API client's calls beyond the original swap and bridge ones (owner, 2026-11-22: the updated Agent API: swaps on every chain, and every bridge action): each call's method, path, query and body,
 * the answers as the API's own code builds them (the fixtures are typed with the client's answer types, so a shape that stops matching fails the type check), the integrator fee where it is allowed and
 * nowhere else, and the API's refusals as the client's own error.
 */
const account = privateKeyToAccount(`0x${"7".repeat(64)}`), apiKey = `oxk_${"A".repeat(43)}`;
const BASE = 8453, ARBITRUM = 42161, ELYSIUM = AGENT_SWAP_CHAIN_ID;
const baseUsdc = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913" as const, arbitrumUsdc = "0xaf88d065e77c8cc2239327c5edb3a432268e5831" as const, elysiumUsdc = "0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65" as const;
const weth = "0x4200000000000000000000000000000000000006" as const, allowanceHolder = "0x0000000000001ff3684f28c67538d4d072c22734" as const, feeWallet = `0x${"f".repeat(40)}` as const;
const fee = { recipient: `0x${"9".repeat(40)}` as const, bps: 50 };
const hash = `0x${"a".repeat(64)}` as const, otherHash = `0x${"b".repeat(64)}` as const, wallet = account.address;
const solanaAccount = "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin", bitcoinAccount = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";

type Seen = { url: URL; method: string; headers: Record<string, string>; body?: unknown };
type Answer = { status?: number; body: unknown; headers?: Record<string, string> };
function transport(answers: Answer[], seen: Seen[] = []): typeof fetch {
  return (async (input: URL | RequestInfo, init?: RequestInit) => {
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([name, value]) => [name.toLowerCase(), value]));
    seen.push({ url: new URL(String(input)), method: init?.method ?? "GET", headers, ...init?.body ? { body: JSON.parse(String(init.body)) } : {} });
    const answer = answers.shift() ?? { body: {} };
    return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { "content-type": "application/json", ...answer.headers } });
  }) as typeof fetch;
}
const clientOf = (answers: Answer[] = [], seen: Seen[] = []) => createOxleyAgentClient({ apiKey, fetch: transport(answers, seen) });
const code = (expected: string, status?: number) => (error: unknown) => error instanceof AgentApiError && error.code === expected && (status === undefined || error.status === status);
/** The client's own refusal, before anything is sent: code INVALID_REQUEST, status 0. */
const refused = code("INVALID_REQUEST", 0);

/* ---------- what is asked ---------- */

const routeIntent: AnyIntent = { account: wallet, recipient: wallet, sourceChainId: BASE, destinationChainId: ELYSIUM, tokenIn: baseUsdc, tokenOut: elysiumUsdc, amountIn: "10000000", slippageBps: 50 };
const zapIntent: ZapIntent = { account: wallet, recipient: wallet, sourceChainId: BASE, destinationChainId: ELYSIUM,
  sources: [{ token: baseUsdc, amountIn: "20000000" }, { token: AGENT_NATIVE_TOKEN, amountIn: "5000000000000000" }],
  targets: [{ token: elysiumUsdc, weightBps: 6000 }, { token: AGENT_NATIVE_TOKEN, weightBps: 4000 }], slippageBps: 50 };
const solanaIntent: SolanaIntent = { account: solanaAccount, recipient: wallet, sourceChainId: AGENT_SOLANA_CHAIN_ID, destinationChainId: ELYSIUM, tokenIn: "11111111111111111111111111111111", tokenOut: elysiumUsdc,
  amountIn: "100000000", slippageBps: 50 };
const bitcoinIntent: BitcoinIntent = { account: bitcoinAccount, recipient: wallet, sourceChainId: AGENT_BITCOIN_CHAIN_ID, destinationChainId: ELYSIUM, tokenIn: "BTC", tokenOut: elysiumUsdc, amountIn: "100000", slippageBps: 50, pay: "address" };
const balancesAsk: BalancesRequest = { account: wallet, chainId: BASE, scan: true };
const prior = { chainId: BASE, txHash: hash };
const reviewed = { minAmountOut: "9900000", venues: ["across"] };

/* ---------- what is answered (typed as the client says: a field the type lacks fails the type check) ---------- */

const step: RouteStep = { index: 0, provider: "ravn", flow: "ravn-evm", signer: "source", chainId: BASE, destinationChainId: ELYSIUM, tokenIn: baseUsdc, tokenOut: elysiumUsdc, amountIn: "10000000",
  amountOut: "9970000", minAmountOut: "9920000", venues: ["across"], etaSeconds: 40, gasUsd: 0.02, extraUsd: null, oxleyFee: { bps: 25, amount: "25000", wallet: feeWallet }, feeCarried: false, feeKey: 25 };
const routeQuote: RouteQuote = {
  winner: { id: "ravn", kind: "direct", steps: [step], amountOut: "9970000", minAmountOut: "9920000", etaSeconds: 40, outUsd: 9.97, costUsd: 0.02, scoreUsd: 9.95, ticket: "ticket.ravn" },
  others: [{ id: "ravn>enso@8453", kind: "middle", via: { chainId: BASE, token: baseUsdc }, steps: [step, { ...step, index: 1, provider: "enso", flow: "enso", signer: "evm", oxleyFee: undefined, feeCarried: true }],
    amountOut: "9900000", minAmountOut: "9850000", etaSeconds: 120, outUsd: 9.9, costUsd: 0.05, scoreUsd: 9.85, ticket: "ticket.middle" }],
  refused: [{ provider: "relay", kind: "direct", code: "NO_LIQUIDITY" }], ranking: "usd", checkedAt: 1_795_000_000_000,
  integratorFee: { recipient: fee.recipient, bps: 50, amount: "50000", token: baseUsdc, chainId: BASE },
};
const approve: RouteTxAction = { kind: "approval", label: "Approve", tx: { chainId: BASE, from: wallet, to: baseUsdc, data: "0x095ea7b3", value: "0" }, approval: { token: baseUsdc, spender: allowanceHolder, amount: "9975000" } };
const prepared: RoutePrepareAnswer = {
  buildId: "b-route-0",
  prepared: { step, actions: [
    { kind: "transaction", label: "Integrator fee", tx: { chainId: BASE, from: wallet, to: baseUsdc, data: "0xa9059cbb", value: "0" } }, approve,
    { kind: "fee", label: "Fee", tx: { chainId: BASE, from: wallet, to: baseUsdc, data: "0xa9059cbb", value: "0" } },
    { kind: "transaction", label: "Bridge", tx: { chainId: BASE, from: wallet, to: allowanceHolder, data: "0x1234", value: "0", gas: "260000" } }],
  batch: false, quoteToken: "qt-1", statusRef: "ref-1", swapId: null, feeKey: 25, follow: "follow.1", expiresAt: 1_795_000_090, preparedAt: 1_795_000_000_000 },
  integratorFee: routeQuote.integratorFee,
};
const routeStatus: RouteStatus = { source: "success", delivery: { state: "delivered", phase: null, destinationChainId: ELYSIUM, destinationTxHash: otherHash }, stale: false, retryAfterMs: 12_000, deliveredAmount: "9970000", report: "counted" };
const zapQuote: ZapQuote = {
  intent: zapIntent, depth: "full",
  legs: [
    { id: "sell-0", kind: "sell", chainId: BASE, destinationChainId: BASE, tokenIn: AGENT_NATIVE_TOKEN, tokenOut: baseUsdc, amountIn: "5000000000000000", amountOut: "9990000", minAmountOut: "9940000", impactBps: 3, costUsd: 0.01, feesUsd: 0, gasUsd: 0.01, venues: ["Aerodrome"] },
    { id: "bridge", kind: "bridge", chainId: BASE, destinationChainId: ELYSIUM, tokenIn: baseUsdc, tokenOut: elysiumUsdc, amountIn: "29990000", amountOut: "29900000", minAmountOut: "29700000", impactBps: null, costUsd: 0.1, feesUsd: 0.07, gasUsd: 0.03, venues: ["across"],
      route: { candidateId: "ravn", ticket: "ticket.zap-bridge", intent: { ...routeIntent, amountIn: "29990000" }, steps: [step] } },
    { id: "buy-1", kind: "buy", chainId: ELYSIUM, destinationChainId: ELYSIUM, tokenIn: elysiumUsdc, tokenOut: AGENT_NATIVE_TOKEN, amountIn: "11960000", amountOut: "310000000000000000", minAmountOut: "300000000000000000", impactBps: 8, costUsd: 0.02, feesUsd: 0, gasUsd: 0.02, venues: ["Nest"] }],
  targets: [{ token: elysiumUsdc, weightBps: 6000, amountOut: "17940000", minAmountOut: "17800000", usd: 17.94, impactBps: null }, { token: AGENT_NATIVE_TOKEN, weightBps: 4000, amountOut: "310000000000000000", minAmountOut: "300000000000000000", usd: 11.96, impactBps: 8 }],
  sendUsd: 30, receiveUsd: 29.9, lostUsd: 0.1, feesUsd: 0.07, impactUsd: 0.02, gasUsd: 0.06, prompts: { batched: 3, unbatched: 4 }, ticket: "ticket.zap", checkedAt: 1_795_000_000_000,
};
const zapStatus: ZapStatus = { legs: [{ legId: "sell-0", source: "success", delivery: null, stale: false, retryAfterMs: 0 }], checkedAt: 1_795_000_000_100 };

/* ---------- swaps on every chain ---------- */

test("a swap on Base: chainId rides on the tokens list, the price query, the build body, the status and the search; the answers carry chains, allowanceHolder, wrappedNative and the integrator fee as a transfer sent first", async () => {
  const list: SwapTokenList = { enabled: true, ready: true, reason: null, slippageBps: 50, chainId: BASE, chains: [ELYSIUM, 1, BASE, ARBITRUM], allowanceHolder, wrappedNative: weth,
    tokens: [{ address: AGENT_NATIVE_TOKEN, symbol: "ETH", name: "Ether", decimals: 18, icon: "/tokens/eth.png", listed: true, verified: true }, { address: baseUsdc, symbol: "USDC", name: "USD Coin", decimals: 6, icon: "/usdc-token.svg", listed: true, verified: true }] };
  const partnerFee = { recipient: fee.recipient, bps: 50, amount: "500000", token: baseUsdc, method: "transfer" } as const;
  const price: SwapPrice = { chainId: BASE, sellToken: baseUsdc, buyToken: AGENT_NATIVE_TOKEN, sellAmount: "99500000", buyAmount: "30000000000", minBuyAmount: "29700000000", liquidityAvailable: true, sources: ["Aerodrome"], partnerFee, networkFee: "20000000000000" };
  const build: SwapBuild = { buildId: "b-swap-1", quote: { ...price, kind: "swap", transaction: { to: allowanceHolder, data: "0x2213bc0b", value: "0", gas: "260000" }, expiresAt: 1_795_000_030,
    allowance: { spender: allowanceHolder, actual: "0" } }, steps: [
    { kind: "transaction", label: "Integrator fee", tx: { chainId: BASE, from: wallet, to: baseUsdc, data: "0xa9059cbb", value: "0" } },
    { kind: "approval", label: "Approve", tx: { chainId: BASE, from: wallet, to: baseUsdc, data: "0x095ea7b3", value: "0" } },
    { kind: "transaction", label: "Swap", tx: { chainId: BASE, from: wallet, to: allowanceHolder, data: "0x2213bc0b", value: "0", gas: "260000" } }] };
  const search: SwapSearch = { chainId: BASE, partial: false, tokens: [{ chainId: BASE, address: "0xabc0000000000000000000000000000000000001", symbol: "ABC", name: "Abc", decimals: 18, kind: "erc20", icon: null, verified: false, listed: false, eq: null }] };
  const seen: Seen[] = [], client = clientOf([{ body: list }, { body: price }, { body: build }, { body: { status: "success", report: "counted" } }, { body: search }], seen);
  const ask = { chainId: BASE, sellToken: baseUsdc, buyToken: AGENT_NATIVE_TOKEN, sellAmount: "100000000" } as const;

  const tokens = await client.swapTokens({ chainId: BASE });
  assert.deepEqual([tokens.chainId, tokens.chains, tokens.allowanceHolder, tokens.wrappedNative, tokens.tokens[1]!.symbol], [BASE, [ELYSIUM, 1, BASE, ARBITRUM], allowanceHolder, weth, "USDC"]);
  const priced = await client.swapPrice({ ...ask, taker: wallet, slippageBps: 50, integratorFee: fee });
  assert.deepEqual([priced.chainId, priced.sellAmount, priced.partnerFee?.method], [BASE, "99500000", "transfer"], "the price is for what is left after the fee transfer");
  const built = await client.buildSwap({ ...ask, taker: wallet, slippageBps: 50, integratorFee: fee });
  assert.deepEqual(built.steps.map(item => [item.label, item.tx.chainId]), [["Integrator fee", BASE], ["Approve", BASE], ["Swap", BASE]], "every step is on Base, the fee transfer first");
  assert.equal(built.quote.partnerFee?.method, "transfer");
  assert.equal(checkAgentSteps(built.steps, { account: wallet, chainId: BASE }), built.steps, "the pre-signing check holds on any chain");
  const status = await client.swapStatus({ hash, chainId: BASE, buildId: built.buildId });
  assert.deepEqual([status.status, status.report], ["success", "counted"]);
  const found = await client.searchSwapTokens({ q: "abc", chainId: BASE });
  assert.deepEqual([found.chainId, found.tokens.length], [BASE, 1]);

  assert.deepEqual(seen.map(call => `${call.method} ${call.url.pathname}`), ["GET /v1/swap/tokens", "GET /v1/swap/price", "POST /v1/swap/build", "GET /v1/swap/status", "GET /v1/swap/search"]);
  assert.ok(seen.every(call => call.headers.authorization === `Bearer ${apiKey}`));
  assert.deepEqual(Object.fromEntries(seen[0]!.url.searchParams), { chainId: "8453" });
  assert.deepEqual(Object.fromEntries(seen[1]!.url.searchParams), { chainId: "8453", sellToken: baseUsdc, buyToken: AGENT_NATIVE_TOKEN, sellAmount: "100000000", taker: wallet, slippageBps: "50", integratorFeeRecipient: fee.recipient, integratorFeeBps: "50" });
  assert.deepEqual(seen[2]!.body, { ...ask, taker: wallet, slippageBps: 50, integratorFee: fee });
  assert.deepEqual(Object.fromEntries(seen[3]!.url.searchParams), { hash, chainId: "8453", buildId: "b-swap-1" });
  assert.deepEqual(Object.fromEntries(seen[4]!.url.searchParams), { q: "abc", chainId: "8453" });
});

test("a swap with no chainId is as it was: no chainId anywhere on the wire, and a signal passed as the tokens call's only argument still works", async () => {
  const seen: Seen[] = [], client = clientOf([], seen), controller = new AbortController();
  await client.swapTokens(); await client.swapTokens({ signal: controller.signal });
  await client.swapPrice({ sellToken: baseUsdc, buyToken: weth, sellAmount: "1" }); await client.buildSwap({ sellToken: baseUsdc, buyToken: weth, sellAmount: "1", taker: wallet });
  await client.swapStatus({ hash }); await client.searchSwapTokens({ q: "hype" });
  assert.ok(seen.every(call => !call.url.searchParams.has("chainId") && !JSON.stringify(call.body ?? {}).includes("chainId")));
  assert.equal(seen[0]!.url.search, ""); assert.deepEqual(Object.fromEntries(seen[5]!.url.searchParams), { q: "hype" });
});

test("swap calls refuse a chainId that is none, and a search with no text, before sending", () => {
  const seen: Seen[] = [], client = clientOf([], seen);
  for (const chainId of [0, -1, 1.5, Number.NaN, "8453" as unknown as number]) {
    assert.throws(() => client.swapTokens({ chainId }), refused, String(chainId));
    assert.throws(() => client.swapPrice({ chainId, sellToken: baseUsdc, buyToken: weth, sellAmount: "1" }), refused);
    assert.throws(() => client.buildSwap({ chainId, sellToken: baseUsdc, buyToken: weth, sellAmount: "1", taker: wallet }), refused);
    assert.throws(() => client.swapStatus({ hash, chainId }), refused);
    assert.throws(() => client.searchSwapTokens({ q: "usdc", chainId }), refused);
  }
  assert.throws(() => client.searchSwapTokens({ q: "" }), refused); assert.throws(() => client.searchSwapTokens({ q: "x".repeat(65) }), refused);
  assert.throws(() => client.searchSwapTokens({ q: 5 as unknown as string }), refused); assert.throws(() => client.swapStatus({ hash: "0x12" as `0x${string}` }), refused);
  assert.equal(seen.length, 0);
});

test("the API's refusals of a swap on another chain are the client's own typed error: UNSUPPORTED_CHAIN names the chains served, INVALID_REQUEST is the API's (status 400), a fee over the cap is INVALID_INTEGRATOR_FEE", async () => {
  const unsupported = { error: "UNSUPPORTED_CHAIN", reason: "Swap does not serve chain 1329 here. It serves: 99901, 1, 8453.", chains: [99901, 1, 8453] };
  const client = clientOf([{ status: 400, body: unsupported }, { status: 400, body: { error: "INVALID_REQUEST", reason: "chainId is the id of a chain Swap serves: see GET /v1/swap/tokens." } },
    { status: 400, body: { error: "INVALID_INTEGRATOR_FEE", reason: "integratorFee is { recipient, bps }: an address and whole basis points from 1 to 200 (this key's tier)." } },
    { status: 422, body: { error: "NO_ROUTE", reason: "No route for this swap right now." } }]);
  await assert.rejects(client.swapPrice({ chainId: 1329, sellToken: baseUsdc, buyToken: weth, sellAmount: "1" }), (error: unknown) => code("UNSUPPORTED_CHAIN", 400)(error)
    && JSON.stringify((error as AgentApiError).body) === JSON.stringify(unsupported) && /It serves: 99901/.test((error as AgentApiError).reason!));
  await assert.rejects(client.swapTokens({ chainId: 999_999 }), code("INVALID_REQUEST", 400));
  await assert.rejects(client.buildSwap({ chainId: BASE, sellToken: baseUsdc, buyToken: weth, sellAmount: "1", taker: wallet, integratorFee: { ...fee, bps: 201 } }), code("INVALID_INTEGRATOR_FEE", 400));
  await assert.rejects(client.buildSwap({ chainId: BASE, sellToken: baseUsdc, buyToken: weth, sellAmount: "1", taker: wallet }), code("NO_ROUTE", 422));
});

/* ---------- every bridge action: its method, its path, its body ---------- */

test("every bridge action is one POST of its own path with the request as the body and the key as Bearer: routes, zaps, Solana, Bitcoin, balances and claims", async () => {
  const seen: Seen[] = [], client = clientOf([], seen);
  const sign = { quoteToken: "qt-1", signature: `0x${"1b".repeat(65)}` as const, approvalSignature: `0x${"2c".repeat(65)}` as const, feeKey: 25, follow: "follow.1" };
  const ravnStatus = { chainId: BASE, quoteToken: "qt-1", statusRef: "ref-1", txHash: hash, feeTxHash: otherHash, feeKey: 25, follow: "follow.1", buildId: "b-route-0" };
  const prepare = { intent: routeIntent, candidateId: "ravn", stepIndex: 0, amountIn: "10000000", reviewed, ticket: "ticket.ravn", feePaid: { txHash: otherHash }, integratorFee: fee };
  const table: readonly (readonly [string, () => Promise<unknown>, string, unknown])[] = [
    ["quoteRoute", () => client.quoteRoute({ ...routeIntent, depth: "full", integratorFee: fee }), "route-quote", { ...routeIntent, depth: "full", integratorFee: fee }],
    ["continueRoute", () => client.continueRoute({ intent: routeIntent, candidateId: "ravn>enso@8453", delivered: "9970000", ticket: "ticket.middle", prior, integratorFee: fee }), "route-continue",
      { intent: routeIntent, candidateId: "ravn>enso@8453", delivered: "9970000", ticket: "ticket.middle", prior, integratorFee: fee }],
    ["prepareRouteStep", () => client.prepareRouteStep(prepare), "route-prepare", prepare],
    ["signRoute", () => client.signRoute(sign), "route-sign", sign],
    ["routeStatus (Ravn)", () => client.routeStatus(ravnStatus), "route-status", ravnStatus],
    ["routeStatus (Relay)", () => client.routeStatus({ provider: "relay", chainId: BASE, requestId: "0xreq", txHash: hash }), "route-status", { provider: "relay", chainId: BASE, requestId: "0xreq", txHash: hash }],
    ["searchBridgeTokens", () => client.searchBridgeTokens({ chainId: BASE, query: "usdc" }), "route-tokens", { chainId: BASE, query: "usdc" }],
    ["quoteZap", () => client.quoteZap({ ...zapIntent, depth: "estimate" }), "zap-quote", { ...zapIntent, depth: "estimate" }],
    ["zapCurves", () => client.zapCurves({ destinationChainId: ELYSIUM, tokens: [elysiumUsdc, AGENT_NATIVE_TOKEN], maxUsd: 10_000 }), "zap-curves", { destinationChainId: ELYSIUM, tokens: [elysiumUsdc, AGENT_NATIVE_TOKEN], maxUsd: 10_000 }],
    ["prepareZapLeg", () => client.prepareZapLeg({ intent: zapIntent, ticket: "ticket.zap", legId: "buy-0", amountIn: "17940000", prior, stepIndex: 1 }), "zap-prepare",
      { intent: zapIntent, ticket: "ticket.zap", legId: "buy-0", amountIn: "17940000", prior, stepIndex: 1 }],
    ["zapStatus", () => client.zapStatus({ ticket: "ticket.zap", legs: [{ legId: "sell-0", chainId: BASE, txHash: hash }, { legId: "bridge", chainId: BASE, route: { provider: "relay", chainId: BASE, requestId: "0xreq" } }] }), "zap-status",
      { ticket: "ticket.zap", legs: [{ legId: "sell-0", chainId: BASE, txHash: hash }, { legId: "bridge", chainId: BASE, route: { provider: "relay", chainId: BASE, requestId: "0xreq" } }] }],
    ["quoteSolana", () => client.quoteSolana(solanaIntent), "solana-quote", solanaIntent],
    ["prepareSolana", () => client.prepareSolana(solanaIntent), "solana-prepare", solanaIntent],
    ["solanaStatus", () => client.solanaStatus({ requestId: hash, signature: "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW" }), "solana-status",
      { requestId: hash, signature: "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW" }],
    ["solanaBalances", () => client.solanaBalances({ account: solanaAccount }), "solana-balances", { account: solanaAccount }],
    ["quoteBitcoin", () => client.quoteBitcoin(bitcoinIntent), "bitcoin-quote", bitcoinIntent],
    ["prepareBitcoin", () => client.prepareBitcoin({ ...bitcoinIntent, pay: "wallet" }), "bitcoin-prepare", { ...bitcoinIntent, pay: "wallet" }],
    ["bitcoinStatus", () => client.bitcoinStatus({ quoteToken: "qt-b", statusRef: "ref-b", txid: "f".repeat(64), feeKey: 10, ticket: "ticket.btc", destinationChainId: ELYSIUM }), "bitcoin-status",
      { quoteToken: "qt-b", statusRef: "ref-b", txid: "f".repeat(64), feeKey: 10, ticket: "ticket.btc", destinationChainId: ELYSIUM }],
    ["bitcoinBalance", () => client.bitcoinBalance({ account: bitcoinAccount }), "bitcoin-balance", { account: bitcoinAccount }],
    ["finishBitcoin", () => client.finishBitcoin({ taker: wallet, tokenIn: AGENT_NATIVE_TOKEN, tokenOut: allowanceHolder, sellAmount: "1000000000000000000", slippageBps: 50, ticket: "ticket.btc" }), "bitcoin-finish",
      { taker: wallet, tokenIn: AGENT_NATIVE_TOKEN, tokenOut: allowanceHolder, sellAmount: "1000000000000000000", slippageBps: 50, ticket: "ticket.btc" }],
    ["balances", () => client.balances(balancesAsk), "balances", balancesAsk],
    ["prepareClaim", () => client.prepareClaim({ account: wallet, hash, kind: "withdrawal", index: 0 }), "claim", { account: wallet, hash, kind: "withdrawal", index: 0 }],
  ];
  for (const [name, run, action, body] of table) {
    seen.length = 0; await run();
    assert.equal(seen.length, 1, name);
    assert.deepEqual([seen[0]!.method, seen[0]!.url.pathname, seen[0]!.url.search, seen[0]!.headers.authorization, seen[0]!.headers["content-type"]], ["POST", `/v1/bridge/${action}`, "", `Bearer ${apiKey}`, "application/json"], name);
    assert.deepEqual(seen[0]!.body, body, name);
  }
  assert.equal(table.length, 22, "route (6) + route status twice, zap (4), Solana (4), Bitcoin (5), balances and claim");
  // Every one of the 21 bridge actions beyond quote, build and status, once: nothing missing, nothing twice.
  assert.deepEqual([...new Set(table.map(row => row[2]))].sort(), ["balances", "bitcoin-balance", "bitcoin-finish", "bitcoin-prepare", "bitcoin-quote", "bitcoin-status", "claim", "route-continue", "route-prepare", "route-quote", "route-sign",
    "route-status", "route-tokens", "solana-balances", "solana-prepare", "solana-quote", "solana-status", "zap-curves", "zap-prepare", "zap-quote", "zap-status"]);
});

/* ---------- a route, from the quote to the status ---------- */

test("a route from Base USDC to Elysium: quote, prepare with the quote's ticket, post a signature, follow the step; every answer is typed, the integrator's fee comes back as the transfer to send first, and the fee wallet is on the step", async () => {
  const seen: Seen[] = [];
  const client = clientOf([{ body: routeQuote }, { body: prepared }, { body: { accepted: true, statusRef: "ref-2" } }, { body: routeStatus }, { body: { ...routeQuote, winner: { ...routeQuote.winner, id: "ravn>enso@8453:enso" } } }], seen);
  const quote = await client.quoteRoute({ ...routeIntent, integratorFee: fee });
  assert.deepEqual([quote.winner.id, quote.winner.kind, quote.ranking, quote.others[0]!.via, quote.refused[0]!.code, quote.integratorFee?.amount], ["ravn", "direct", "usd", { chainId: BASE, token: baseUsdc }, "NO_LIQUIDITY", "50000"]);
  const winner = quote.winner, first = winner.steps[0]!;
  assert.equal(first.oxleyFee?.wallet, feeWallet, "the wallet the step's fee is paid to, to check against the transfer");
  assert.deepEqual([first.provider, first.signer, first.feeCarried], ["ravn", "source", false]);

  const step0 = await client.prepareRouteStep({ intent: routeIntent, candidateId: winner.id, stepIndex: 0, amountIn: first.amountIn, reviewed: { minAmountOut: first.minAmountOut, venues: first.venues }, ticket: winner.ticket!, integratorFee: fee });
  assert.equal(step0.prepared.actions[0]!.label, "Integrator fee", "the integrator's transfer is the first action");
  assert.deepEqual(step0.prepared.actions.map(action => action.kind), ["transaction", "approval", "fee", "transaction"]);
  assert.equal(checkRouteActions(step0.prepared.actions, { account: wallet, chainId: BASE }), step0.prepared.actions);
  assert.deepEqual(agentTransaction(step0.prepared.actions.at(-1) as RouteTxAction), { chainId: BASE, to: allowanceHolder, data: "0x1234", value: 0n, gas: 260000n });

  const signed = await client.signRoute({ quoteToken: step0.prepared.quoteToken, signature: `0x${"1b".repeat(65)}`, follow: step0.prepared.follow });
  const followed = await client.routeStatus({ chainId: BASE, quoteToken: step0.prepared.quoteToken, statusRef: signed.statusRef ?? undefined, txHash: hash, follow: step0.prepared.follow, buildId: step0.buildId });
  assert.deepEqual([signed.accepted, followed.source, followed.delivery?.state, followed.deliveredAmount, followed.report], [true, "success", "delivered", "9970000", "counted"]);
  const next = await client.continueRoute({ intent: routeIntent, candidateId: quote.others[0]!.id, delivered: followed.deliveredAmount!, ticket: quote.others[0]!.ticket!, prior, integratorFee: fee });
  assert.equal(next.winner.id, "ravn>enso@8453:enso");

  assert.deepEqual(seen.map(call => call.url.pathname), ["route-quote", "route-prepare", "route-sign", "route-status", "route-continue"].map(action => `/v1/bridge/${action}`));
  assert.deepEqual(seen[1]!.body, { intent: routeIntent, candidateId: "ravn", stepIndex: 0, amountIn: "10000000", reviewed: { minAmountOut: "9920000", venues: ["across"] }, ticket: "ticket.ravn", integratorFee: fee });
  assert.deepEqual(seen[2]!.body, { quoteToken: "qt-1", signature: `0x${"1b".repeat(65)}`, follow: "follow.1" });
  assert.deepEqual(seen[3]!.body, { chainId: BASE, quoteToken: "qt-1", statusRef: "ref-2", txHash: hash, follow: "follow.1", buildId: "b-route-0" });
});

test("route actions: the pre-signing check (well-formed, from the signer, on one chain, ending in the step's own call), the viem request of an action, signatures and Solana transactions that carry no transaction", () => {
  const actions = prepared.prepared.actions;
  assert.equal(checkRouteActions(actions, { account: wallet }), actions, "the chain defaults to the first transaction's");
  const typed: RouteAction = { kind: "signature", label: "Sign the order", chainId: BASE, typedData: { domain: { name: "Order", chainId: BASE }, types: { Order: [{ name: "amount", type: "uint256" }] }, primaryType: "Order", message: { amount: "1" } } };
  const deposit: RouteTxAction = { kind: "transfer", label: "Deposit", tx: { chainId: BASE, from: wallet, to: `0x${"d".repeat(40)}`, data: "0x", value: "10000000000000000" } };
  assert.equal(checkRouteActions([typed, deposit], { account: wallet, chainId: BASE }).length, 2, "a deposit is the step's own transfer");
  assert.equal(checkRouteActions([{ kind: "solana", label: "Deposit", transaction: "AQAB" }], { account: wallet }).length, 1, "a Solana transaction is the Solana wallet's to check");
  const fails = (list: readonly RouteAction[], expected: Parameters<typeof checkRouteActions>[1]) => assert.throws(() => checkRouteActions(list, expected), code("UNEXPECTED_STEPS", 0));
  fails([], { account: wallet }); fails(actions, { account: `0x${"2".repeat(40)}` }); fails(actions, { account: wallet, chainId: ELYSIUM });
  fails([approve], { account: wallet });
  fails([{ ...approve, kind: "transaction", tx: { ...approve.tx, data: "0xzz" } }], { account: wallet });
  fails([{ kind: "signature", label: "x", chainId: BASE } as unknown as RouteAction], { account: wallet });
  assert.deepEqual(agentTransaction(deposit), { chainId: BASE, to: `0x${"d".repeat(40)}`, data: "0x", value: 10_000_000_000_000_000n });
});

test("a route's refusals: a lane that is off, a route that is not available (the lane's own `code` is in the body: NO_LIQUIDITY, PRICE_MOVED), a lane that is not configured, a fee refused and a key's limit are the client's own typed error with the API's code, reason and body", async () => {
  const client = clientOf([
    { status: 404, body: { error: "UNKNOWN_BRIDGE_OPERATION" } },
    { status: 422, body: { error: "ROUTE_NOT_AVAILABLE", code: "NO_LIQUIDITY", reason: "No route is available for this amount right now. Try a different amount." } },
    { status: 422, body: { error: "ROUTE_NOT_AVAILABLE", code: "PRICE_MOVED", reason: "The price moved since you reviewed it. Get a fresh quote." } },
    { status: 503, body: { error: "NOT_CONFIGURED" } },
    { status: 400, body: { error: "INVALID_INTEGRATOR_FEE", reason: "An integrator fee needs a transfer that starts on an EVM chain, from an EVM wallet." } },
    { status: 429, body: { error: "RATE_LIMITED", reason: "Over this key's per-minute estimate limit (starter tier)." }, headers: { "retry-after": "60" } },
    { status: 409, body: { error: "CLAIM_NOT_READY", etaAt: 1_795_086_400 } },
  ]);
  await assert.rejects(client.quoteRoute(routeIntent), code("UNKNOWN_BRIDGE_OPERATION", 404));
  await assert.rejects(client.quoteRoute(routeIntent), (error: unknown) => code("ROUTE_NOT_AVAILABLE", 422)(error) && (error as AgentApiError).reason!.startsWith("No route") && (error as AgentApiError & { body: { code: string } }).body.code === "NO_LIQUIDITY");
  await assert.rejects(client.prepareRouteStep({ intent: routeIntent, candidateId: "ravn", stepIndex: 0, amountIn: "1", reviewed, ticket: "t" }),
    (error: unknown) => code("ROUTE_NOT_AVAILABLE", 422)(error) && (error as AgentApiError & { body: { code: string } }).body.code === "PRICE_MOVED");
  await assert.rejects(client.quoteZap(zapIntent), code("NOT_CONFIGURED", 503));
  await assert.rejects(client.quoteRoute({ ...routeIntent, account: solanaAccount, integratorFee: fee }), code("INVALID_INTEGRATOR_FEE", 400));
  await assert.rejects(client.quoteRoute({ ...routeIntent, depth: "estimate" }), (error: unknown) => code("RATE_LIMITED", 429)(error) && (error as AgentApiError).retryAfterMs === 60_000);
  await assert.rejects(client.prepareClaim({ account: wallet, hash, kind: "withdrawal", index: 0 }), (error: unknown) => code("CLAIM_NOT_READY", 409)(error) && (error as AgentApiError & { body: { etaAt: number } }).body.etaAt === 1_795_086_400);
});

/* ---------- a zap ---------- */

test("a zap with two sources and a basket of two targets: the quote's legs and ticket, a leg prepared, the zap followed; the weights, the assets and the fee are checked before anything is sent", async () => {
  const sellPrepared: RoutePrepareAnswer = { buildId: "b-sell-0", prepared: { ...prepared.prepared, actions: [approve, { kind: "transaction", label: "Swap", tx: { chainId: BASE, from: wallet, to: allowanceHolder, data: "0x2213bc0b", value: "0" } }] } };
  const seen: Seen[] = [], client = clientOf([{ body: zapQuote }, { body: sellPrepared }, { body: zapStatus }], seen);
  const quote = await client.quoteZap(zapIntent);
  assert.deepEqual([quote.legs.map(leg => leg.id), quote.targets.map(target => target.weightBps), quote.prompts, quote.lostUsd, typeof quote.ticket], [["sell-0", "bridge", "buy-1"], [6000, 4000], { batched: 3, unbatched: 4 }, 0.1, "string"]);
  assert.equal(quote.legs[1]!.route?.candidateId, "ravn");
  const leg = await client.prepareZapLeg({ intent: zapIntent, ticket: quote.ticket!, legId: quote.legs[0]!.id, amountIn: quote.legs[0]!.amountIn });
  assert.equal(leg.buildId, "b-sell-0"); assert.equal(checkRouteActions(leg.prepared.actions, { account: wallet, chainId: BASE }).length, 2);
  const status = await client.zapStatus({ ticket: quote.ticket!, legs: [{ legId: "sell-0", chainId: BASE, txHash: hash }] });
  assert.deepEqual([status.legs[0]!.legId, status.legs[0]!.source], ["sell-0", "success"]);
  assert.deepEqual(seen.map(call => call.url.pathname), ["/v1/bridge/zap-quote", "/v1/bridge/zap-prepare", "/v1/bridge/zap-status"]);
  assert.deepEqual(seen[1]!.body, { intent: zapIntent, ticket: "ticket.zap", legId: "sell-0", amountIn: "5000000000000000" });

  const curves = await clientOf([{ body: { curves: [{ token: elysiumUsdc, points: [{ usd: 100, impactBps: 1 }, { usd: 1000, impactBps: 9 }] }], checkedAt: 1 } }]).zapCurves({ destinationChainId: ELYSIUM, tokens: [elysiumUsdc], maxUsd: 1000 });
  assert.deepEqual(curves.curves[0]!.points.map(point => point.impactBps), [1, 9]);

  const untouched: Seen[] = [], local = clientOf([], untouched), targets = (...weights: number[]) => weights.map((weightBps, index) => ({ token: `0x${String(index + 1).repeat(40)}`, weightBps }));
  assert.throws(() => local.quoteZap({ ...zapIntent, targets: targets(6000, 3000) }), refused, "the weights sum to 10,000");
  assert.throws(() => local.quoteZap({ ...zapIntent, targets: targets(10_001) }), refused);
  assert.throws(() => local.quoteZap({ ...zapIntent, targets: targets(10_000, 0) }), refused, "a weight is from 1");
  assert.throws(() => local.quoteZap({ ...zapIntent, targets: [] }), refused); assert.throws(() => local.quoteZap({ ...zapIntent, sources: [] }), refused);
  assert.throws(() => local.quoteZap({ ...zapIntent, sources: Array.from({ length: 9 }, () => ({ token: baseUsdc, amountIn: "1" })) }), refused, "at most 8 sources");
  assert.throws(() => local.quoteZap({ ...zapIntent, sources: [{ token: baseUsdc, amountIn: "0" }] }), refused); assert.throws(() => local.quoteZap({ ...zapIntent, depth: "deep" as "full" }), refused);
  assert.throws(() => local.zapCurves({ destinationChainId: ELYSIUM, tokens: [], maxUsd: 1 }), refused); assert.throws(() => local.zapCurves({ destinationChainId: ELYSIUM, tokens: [elysiumUsdc], maxUsd: 0 }), refused);
  assert.throws(() => local.prepareZapLeg({ intent: zapIntent, ticket: "", legId: "sell-0", amountIn: "1" }), refused); assert.throws(() => local.prepareZapLeg({ intent: zapIntent, ticket: "t", legId: "buy-0", amountIn: "1", stepIndex: 2 as 1 }), refused);
  assert.throws(() => local.zapStatus({ ticket: "t", legs: [] }), refused);
  assert.equal(untouched.length, 0);
});

/* ---------- Solana and Bitcoin ---------- */

test("Solana to Elysium: a quote, one unsigned Solana transaction with Relay's request id, its status and the account's balances", async () => {
  const quote: SolanaQuote = { plan: { ok: true, mode: "bridge", legs: [] }, legs: [{ index: 0, kind: "bridge", provider: "relay", chainId: AGENT_SOLANA_CHAIN_ID, destinationChainId: ELYSIUM, status: "quoted",
    quote: { provider: "relay", sourceChainId: AGENT_SOLANA_CHAIN_ID, destinationChainId: ELYSIUM, tokenIn: solanaIntent.tokenIn, tokenOut: elysiumUsdc, amountIn: "100000000", amountOut: "14000000", minAmountOut: "13800000", fees: { oxleyFee: { amount: "250000", bps: 25 } } } }], checkedAt: 1 };
  const solana: SolanaPrepare = { prepared: { quote: quote.legs[0]!.quote!, requestId: hash, transaction: "AQAB", lastValidBlockHeight: 300_000_000, expiresAt: 1_795_000_040, preparedAt: 1_795_000_000_000,
    deposit: { program: "99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2", kind: "native", mint: solanaIntent.tokenIn, amount: "100000000" } } };
  const client = clientOf([{ body: quote }, { body: solana }, { body: { source: "success", delivery: { state: "inflight", phase: "filling", destinationChainId: ELYSIUM, destinationTxHash: null }, stale: false, retryAfterMs: 5000 } },
    { body: { balances: [{ mint: solanaIntent.tokenIn, amount: "2000000000" }], partial: false } }]);
  const quoted = await client.quoteSolana(solanaIntent), made = await client.prepareSolana(solanaIntent);
  assert.deepEqual([quoted.legs[0]!.provider, quoted.legs[0]!.quote?.fees?.oxleyFee?.bps, made.prepared.requestId, made.prepared.deposit.kind, made.prepared.transaction], ["relay", 25, hash, "native", "AQAB"]);
  const status = await client.solanaStatus({ requestId: made.prepared.requestId });
  assert.deepEqual([status.source, status.delivery?.state, status.retryAfterMs], ["success", "inflight", 5000]);
  assert.deepEqual((await client.solanaBalances({ account: solanaAccount })).balances, [{ mint: solanaIntent.tokenIn, amount: "2000000000" }]);
});

test("Bitcoin out: a quote with a second step on Elysium, the deposit and its ticket, the status, the balance and the finish; a Bitcoin deposit is not an EVM transaction, so it has no buildId", async () => {
  const finishStep = { via: "hype", intermediate: AGENT_NATIVE_TOKEN, reserve: "30000000000000000", sellMin: "970000000000000000", sellEstimate: "980000000000000000", tokenOut: allowanceHolder, amountOut: "5000", minAmountOut: "4900",
    venues: ["Nest"], slippageBps: 50, networkFee: null, etaSeconds: 15 } as const;
  const quote: BitcoinQuote = { plan: { ok: true, mode: "bridge", legs: [] }, legs: [], checkedAt: 1, extras: { feeCarried: true, venues: ["near_intents"], noMinimum: false, finish: finishStep } };
  const prepare: BitcoinPrepare = { ticket: "ticket.btc", prepared: { quote: { provider: "ravn", sourceChainId: AGENT_BITCOIN_CHAIN_ID, destinationChainId: ELYSIUM, tokenIn: "BTC", tokenOut: AGENT_NATIVE_TOKEN, amountIn: "100000", amountOut: "980000000000000000" },
    extras: quote.extras, quoteToken: "qt-b", statusRef: "ref-b", swapId: null, finish: finishStep, deposit: { address: bitcoinAccount, amount: "99750", expiresAt: 1_795_000_900 }, fee: { address: bitcoinAccount, amount: "250" }, psbt: null,
    expiresAt: 1_795_000_900, preparedAt: 1_795_000_000_000 } };
  const finish = { quote: { sellToken: AGENT_NATIVE_TOKEN, buyToken: allowanceHolder, sellAmount: "950000000000000000", buyAmount: "5000", minBuyAmount: "4900", liquidityAvailable: true, kind: "pool", transaction: { to: allowanceHolder, data: "0x1234", value: "950000000000000000", gas: "250000" },
    expiresAt: 1_795_000_030, allowance: null, permit2: { router: allowanceHolder, amount: "0", expiration: 0, approveUntil: 1_795_001_800 }, bridgeFee: { amount: "1000", bps: 25, token: AGENT_NATIVE_TOKEN, recipient: feeWallet } } };
  const client = clientOf([{ body: quote }, { body: prepare }, { body: { source: "success", delivery: { state: "delivered", phase: null, destinationChainId: ELYSIUM, destinationTxHash: otherHash }, stale: false, retryAfterMs: 12_000, deliveredAmount: "980000000000000000", txid: "f".repeat(64) } },
    { body: { account: bitcoinAccount, confirmed: "250000", unconfirmed: "-1000" } }, { body: finish }]);
  const quoted = await client.quoteBitcoin(bitcoinIntent), made = await client.prepareBitcoin({ ...bitcoinIntent, pay: "wallet" });
  assert.deepEqual([quoted.extras.finish?.via, made.ticket, made.prepared.deposit.amount, made.prepared.fee?.amount, made.prepared.psbt, "buildId" in made], ["hype", "ticket.btc", "99750", "250", null, false]);
  const status = await client.bitcoinStatus({ quoteToken: made.prepared.quoteToken, statusRef: made.prepared.statusRef, ticket: made.ticket, destinationChainId: ELYSIUM });
  assert.deepEqual([status.delivery?.state, status.deliveredAmount, status.txid], ["delivered", "980000000000000000", "f".repeat(64)]);
  assert.deepEqual(await client.bitcoinBalance({ account: bitcoinAccount }), { account: bitcoinAccount, confirmed: "250000", unconfirmed: "-1000" });
  const finished = await client.finishBitcoin({ taker: wallet, tokenIn: AGENT_NATIVE_TOKEN, tokenOut: allowanceHolder, sellAmount: "950000000000000000", slippageBps: 50, ticket: made.ticket! });
  assert.deepEqual([finished.quote.kind, finished.quote.transaction.gas, finished.quote.permit2?.approveUntil, finished.quote.bridgeFee?.bps], ["pool", "250000", 1_795_001_800, 25]);
});

test("balances and claims: a wallet's balances with a scan (dollar values and flags), and the unsigned claim of a withdrawal", async () => {
  const claim: ClaimAnswer = { prepared: { action: "claim", chainId: 999, steps: [{ kind: "transaction", label: "Claim", tx: { chainId: 999, from: wallet, to: `0x${"c".repeat(40)}`, data: "0x08635a95", value: "0" } }], simulated: true, simulation: "rpc",
    amount: "5000000", token: elysiumUsdc, recipient: wallet } };
  const client = clientOf([{ body: { chainId: BASE, partial: false, balances: [{ address: baseUsdc, amount: "1500000", usd: 1.5 }, { address: `0x${"5".repeat(40)}`, amount: "9", usd: null, flag: "suspicious" }] } }, { body: claim }]);
  const balances = await client.balances(balancesAsk);
  assert.deepEqual(balances.balances.map(row => [row.usd, row.flag]), [[1.5, undefined], [null, "suspicious"]]);
  const prepared = await client.prepareClaim({ account: wallet, hash, kind: "withdrawal", index: 0 });
  assert.deepEqual([prepared.prepared.action, prepared.prepared.steps[0]!.label, prepared.prepared.simulated], ["claim", "Claim", true]);
  assert.equal(checkAgentSteps(prepared.prepared.steps.map(item => ({ ...item, kind: "transaction" as const })), { account: wallet, chainId: 999 }).length, 1);
});

/* ---------- the integrator fee: where the API takes it, and nowhere else ---------- */

const swapAsk = { sellToken: baseUsdc, buyToken: weth, sellAmount: "100000000", chainId: BASE };
const evmIntent = { account: wallet, recipient: wallet, sourceChainId: BASE, destinationChainId: ELYSIUM, tokenIn: baseUsdc, tokenOut: elysiumUsdc, amountIn: "10000000" };
test("the integrator fee is sent where the API takes it (price, build, quote, build, route-quote, route-continue, route-prepare) and the type system and the client refuse it everywhere else", async () => {
  const seen: Seen[] = [], client = clientOf([], seen);
  await Promise.all([
    client.swapPrice({ ...swapAsk, integratorFee: fee }), client.buildSwap({ ...swapAsk, taker: wallet, integratorFee: fee }),
    client.bridgeQuote({ ...evmIntent, integratorFee: fee }), client.buildBridge({ ...evmIntent, integratorFee: fee }),
    client.quoteRoute({ ...routeIntent, integratorFee: fee }), client.continueRoute({ intent: routeIntent, candidateId: "c", delivered: "1", ticket: "t", prior, integratorFee: fee }),
    client.prepareRouteStep({ intent: routeIntent, candidateId: "c", stepIndex: 0, amountIn: "1", reviewed, ticket: "t", integratorFee: fee }),
  ]);
  assert.equal(seen.length, 7);
  const sent = (path: string) => seen.find(call => call.url.pathname === path)!;
  assert.deepEqual([sent("/v1/swap/price").url.searchParams.get("integratorFeeRecipient"), sent("/v1/swap/price").url.searchParams.get("integratorFeeBps")], [fee.recipient, "50"], "the price query's two fields");
  for (const path of ["/v1/swap/build", "/v1/bridge/quote", "/v1/bridge/build", "/v1/bridge/route-quote", "/v1/bridge/route-continue", "/v1/bridge/route-prepare"]) assert.deepEqual((sent(path).body as { integratorFee: unknown }).integratorFee, fee, path);

  // Everywhere else the type system does not offer it (a literal that names it is a type error) and a caller that gets one through anyway is refused before the call is sent.
  seen.length = 0;
  assert.throws(() => {
    // @ts-expect-error integratorFee is not part of a zap's request
    client.quoteZap({ ...zapIntent, integratorFee: fee });
  }, refused);
  assert.throws(() => {
    // @ts-expect-error integratorFee is not part of a zap's curves request
    client.zapCurves({ destinationChainId: ELYSIUM, tokens: [elysiumUsdc], maxUsd: 1, integratorFee: fee });
  }, refused);
  assert.throws(() => {
    // @ts-expect-error integratorFee is not part of a zap leg's request
    client.prepareZapLeg({ intent: zapIntent, ticket: "t", legId: "bridge", amountIn: "1", integratorFee: fee });
  }, refused);
  assert.throws(() => {
    // @ts-expect-error integratorFee is not part of a Solana transfer
    client.quoteSolana({ ...solanaIntent, integratorFee: fee });
  }, refused);
  assert.throws(() => {
    // @ts-expect-error integratorFee is not part of a Solana transfer
    client.prepareSolana({ ...solanaIntent, integratorFee: fee });
  }, refused);
  assert.throws(() => {
    // @ts-expect-error integratorFee is not part of a Bitcoin transfer
    client.quoteBitcoin({ ...bitcoinIntent, integratorFee: fee });
  }, refused);
  assert.throws(() => {
    // @ts-expect-error integratorFee is not part of a Bitcoin transfer
    client.prepareBitcoin({ ...bitcoinIntent, integratorFee: fee });
  }, refused);
  assert.throws(() => {
    // @ts-expect-error integratorFee is not part of the Bitcoin finish
    client.finishBitcoin({ taker: wallet, tokenIn: AGENT_NATIVE_TOKEN, tokenOut: allowanceHolder, sellAmount: "1", slippageBps: 50, ticket: "t", integratorFee: fee });
  }, refused);
  assert.throws(() => {
    // @ts-expect-error integratorFee is not part of a balances request
    client.balances({ ...balancesAsk, integratorFee: fee });
  }, refused);
  assert.throws(() => {
    // @ts-expect-error integratorFee is not part of a claim
    client.prepareClaim({ account: wallet, hash, kind: "redeem", integratorFee: fee });
  }, refused);
  assert.throws(() => {
    // @ts-expect-error integratorFee is not part of a route's status
    client.routeStatus({ chainId: BASE, quoteToken: "q", integratorFee: fee });
  }, refused);
  assert.throws(() => {
    // @ts-expect-error integratorFee is not part of a route's signature
    client.signRoute({ quoteToken: "q", signature: "0x1b", integratorFee: fee });
  }, refused);
  assert.throws(() => {
    // @ts-expect-error integratorFee is not part of a token search
    client.searchBridgeTokens({ chainId: BASE, integratorFee: fee });
  }, refused);
  // A request that reaches the client as a variable has no literal to check: the client's own refusal holds.
  const smuggled = { ...zapIntent, integratorFee: fee };
  assert.throws(() => client.quoteZap(smuggled), refused);
  assert.equal(seen.length, 0, "none of them was sent");
  // An absent fee, or one that is undefined, is no fee.
  await client.quoteZap({ ...zapIntent, ...{ integratorFee: undefined } });
  assert.equal(seen.length, 1);
});

test("a malformed integrator fee is refused before it is sent, on every call that takes one", () => {
  const seen: Seen[] = [], client = clientOf([], seen), over = { recipient: "0x12" as `0x${string}`, bps: 50 }, zero = { ...fee, bps: 0 };
  for (const bad of [over, zero, { ...fee, bps: 1.5 }]) {
    assert.throws(() => client.quoteRoute({ ...routeIntent, integratorFee: bad }), refused);
    assert.throws(() => client.continueRoute({ intent: routeIntent, candidateId: "c", delivered: "1", ticket: "t", prior, integratorFee: bad }), refused);
    assert.throws(() => client.prepareRouteStep({ intent: routeIntent, candidateId: "c", stepIndex: 0, amountIn: "1", reviewed, ticket: "t", integratorFee: bad }), refused);
  }
  assert.equal(seen.length, 0);
});

/* ---------- what is checked before anything is sent ---------- */

test("the lanes refuse a bad request before sending: nothing is spent of the key's limits", () => {
  const seen: Seen[] = [], client = clientOf([], seen);
  const noSend = [
    () => client.quoteRoute({ ...routeIntent, amountIn: "0" }), () => client.quoteRoute({ ...routeIntent, sourceChainId: 0 }), () => client.quoteRoute({ ...routeIntent, slippageBps: 5 }), () => client.quoteRoute({ ...routeIntent, tokenOut: "" }),
    () => client.quoteRoute({ ...routeIntent, evmAccount: "0x12" as `0x${string}` }), () => client.quoteRoute({ ...routeIntent, pay: "cash" as "wallet" }), () => client.quoteRoute({ ...routeIntent, depth: "slow" as "full" }),
    () => client.quoteRoute(null as unknown as AnyIntent),
    () => client.continueRoute({ intent: routeIntent, candidateId: "c", delivered: "1", ticket: "t", prior: { chainId: BASE } as never }), () => client.continueRoute({ intent: routeIntent, candidateId: "c", delivered: "0", ticket: "t", prior }),
    () => client.prepareRouteStep({ intent: routeIntent, candidateId: "c", stepIndex: 2, amountIn: "1", reviewed, ticket: "t" }), () => client.prepareRouteStep({ intent: routeIntent, candidateId: "c", stepIndex: 0, amountIn: "1", reviewed: { minAmountOut: "1" } as never, ticket: "t" }),
    () => client.prepareRouteStep({ intent: routeIntent, candidateId: "c", stepIndex: 0, amountIn: "1", reviewed, ticket: "" }), () => client.prepareRouteStep({ intent: routeIntent, candidateId: "c", stepIndex: 0, amountIn: "1", reviewed, ticket: "t", feePaid: { txHash: "0x1" as `0x${string}` } }),
    () => client.signRoute({ quoteToken: "q", signature: "sig" as `0x${string}` }), () => client.signRoute({ quoteToken: "", signature: "0x1b" }), () => client.signRoute({ quoteToken: "q", signature: "0x1b", feeKey: 0 }),
    () => client.routeStatus({ chainId: 0, quoteToken: "q" }), () => client.routeStatus({ provider: "other" as "relay", chainId: BASE, requestId: "r" }),
    () => client.searchBridgeTokens({ chainId: 0 }), () => client.searchBridgeTokens({ chainId: BASE, query: 5 as unknown as string }),
    () => client.quoteSolana({ ...solanaIntent, recipient: "0x12" as `0x${string}` }), () => client.quoteSolana({ ...solanaIntent, tokenIn: "" }), () => client.prepareSolana({ ...solanaIntent, amountIn: "1.5" }),
    () => client.solanaStatus({ requestId: "0x12" as `0x${string}` }), () => client.solanaBalances({ account: "" }),
    () => client.quoteBitcoin({ ...bitcoinIntent, tokenIn: "ETH" as "BTC" }), () => client.quoteBitcoin({ ...bitcoinIntent, pay: undefined as unknown as "wallet" }), () => client.prepareBitcoin({ ...bitcoinIntent, amountIn: "0" }),
    () => client.bitcoinStatus({ quoteToken: "q", statusRef: "" }), () => client.bitcoinStatus({ quoteToken: "q", statusRef: "r", feeKey: 101 }), () => client.bitcoinBalance({ account: "" }),
    () => client.finishBitcoin({ taker: wallet, tokenIn: AGENT_NATIVE_TOKEN, tokenOut: allowanceHolder, sellAmount: "1", ticket: "t" } as never), () => client.finishBitcoin({ taker: "0x12" as `0x${string}`, tokenIn: AGENT_NATIVE_TOKEN, tokenOut: allowanceHolder, sellAmount: "1", slippageBps: 50, ticket: "t" }),
    () => client.balances({ account: wallet, chainId: BASE, scan: "yes" as unknown as boolean }), () => client.balances({ account: solanaAccount as `0x${string}`, chainId: BASE }),
    () => client.prepareClaim({ account: wallet, hash, kind: "burn" as "redeem" }), () => client.prepareClaim({ account: wallet, hash: "0x12" as `0x${string}`, kind: "redeem" }), () => client.prepareClaim({ account: wallet, hash, kind: "redeem", index: -1 }),
  ];
  noSend.forEach((run, index) => assert.throws(run, refused, `case ${index}`));
  assert.equal(seen.length, 0);
});

test("the client's chain and token constants are the bridge's own", () => {
  assert.deepEqual([AGENT_SWAP_CHAIN_ID, AGENT_SOLANA_CHAIN_ID, AGENT_BITCOIN_CHAIN_ID, AGENT_NATIVE_TOKEN], [99901, 1861167595, 8253038, `0x${"e".repeat(40)}`]);
});
