# Agent API: Swaps And The Bridge For Agents

`@oxley/sdk/agents` is a fetch-only client for the hosted Oxley Agent API. With it, an agent or bot can:

- swap on Elysium and on every chain Swap serves (`chainId`), at the best of the venues asked: 0x, Nest's pools on Elysium, and Enso's router where 0x does not serve;
- bridge any asset on any chain to any asset on any chain, Solana and Bitcoin included: a **route** is the race of every provider, and a **zap** sells several assets, bridges once and receives one asset or a weighted basket;
- read a wallet's balances, and claim or redeem on Elysium's canonical bridge (Orbit);
- add its own integrator fee, paid straight to its own address.

Every transaction comes back **unsigned**. The agent's own wallet signs and sends them. Oxley never holds a key or funds, and neither does the SDK. **Check what you sign** (see [Sending A Build](#sending-a-build)): the API checks every provider's answer before it answers, and the SDK has a local check too, but the agent's wallet is the last line.

Unlike the rest of this SDK, which is Gen10 testnet tooling, the Agent API runs on **mainnet**:

| | |
| --- | --- |
| Swap chains | Elysium, chain id `99901` (`AGENT_SWAP_CHAIN_ID`), when a call names none, and every chain `swapTokens().chains` lists |
| Quote and payment asset | USDC |
| API root | `https://oxley-agents.web3bandit.workers.dev` (`OXLEY_AGENT_API_URL`) |
| MCP server | `POST /mcp` |
| OpenAPI 3.1 file | `GET /v1/openapi.json` (no key needed) |

```ts
import { createOxleyAgentClient, requestAgentApiKey } from '@oxley/sdk/agents';
```

## Getting A Key

A key is issued to a wallet that signs one message (EIP-191 `personal_sign`):

```
Oxley API key
Address: <checksummed address>
Issued at: <ISO time, as toISOString writes it>
```

The rules:

- The time must be within 10 minutes of the server's clock.
- A wallet may hold at most 3 live keys.
- Only EOA signatures are accepted for now; contract-wallet signatures are not.
- The key (`oxk_…`) is shown once. Only its SHA-256 is stored.

```ts
import { privateKeyToAccount } from 'viem/accounts';

const { key } = await requestAgentApiKey({ signer: privateKeyToAccount(process.env.AGENT_PRIVATE_KEY as `0x${string}`) });
const oxley = createOxleyAgentClient({ apiKey: key });
```

`signer` can be anything with `address` and `signMessage({ message })`. A viem local account already has both. For a wallet client, pass:

```ts
{ address, signMessage: ({ message }) => walletClient.signMessage({ account: address, message }) }
```

To sign elsewhere, use `prepareAgentKeyRequest(address)`, which returns `{ address, issuedAt, message }`. Sign `message`, then call `client.issueKey({ address, issuedAt, signature })`. `client.revokeKey()` revokes the client's own key.

## Tiers

Volume is the USD value of the transactions a key built that were confirmed on chain, counted over the last 30 days. Only **fee-paying volume** moves a key between tiers: volume that paid Fees. Today that is a bridge or route leg that pays the bridge's Fees, and a swap once Swap Fees are set. The key moves by itself: it goes up as soon as its fee-paying volume reaches a tier's line, and keeps its highest tier for 30 days after reaching it.

| Tier | Unlocks at | Swap quotes/min | Swap builds/min | Swap quotes/day | Reads/min | Integrator fee cap |
| --- | --- | --- | --- | --- | --- | --- |
| Starter | a new key | 30 | 10 | 10,000 | 120 | 2% |
| Builder | $50,000 | 120 | 40 | 50,000 | 300 | 2% |
| Growth | $100,000 | 300 | 100 | 150,000 | 600 | 2% |
| Pro | $500,000 | 600 | 200 | 500,000 | 1,200 | 2% |
| Partner | by agreement | per key | | | | |

Bridge quotes and builds have their own limits, about one bridge quote a day for every $10 of a tier's line:

| Tier | Bridge quotes/min | Bridge quotes/day | Bridge builds/min | Bridge builds/day |
| --- | --- | --- | --- | --- |
| Starter | 5 | 1,000 | 2 | 200 |
| Builder | 20 | 5,000 | 10 | 1,000 |
| Growth | 40 | 10,000 | 20 | 2,000 |
| Pro | 100 | 50,000 | 50 | 10,000 |

These are the current numbers, and they can change without an SDK release. `client.me()` returns what applies to the key now:

- its tier and its limits;
- `volume30dUsd`, all its confirmed volume;
- `feePayingVolume30dUsd`, the part that moves its tier;
- the next tier, where `nextTier.remainingUsd` is the fee-paying volume still missing.

What each kind of call counts against:

| Kind | Calls |
| --- | --- |
| Swap quote | `swapPrice`, `zapCurves` |
| Swap build | `buildSwap` |
| Bridge quote | `bridgeQuote`, `quoteRoute` (full), `continueRoute`, `quoteSolana`, `quoteBitcoin`, `quoteZap` (full: counts as three) |
| Bridge build | `buildBridge`, `prepareRouteStep`, `prepareSolana`, `prepareBitcoin`, `finishBitcoin`, `prepareZapLeg`, `prepareClaim` |
| Estimate | `quoteRoute` and `quoteZap` with `depth: 'estimate'` |
| Search | `searchSwapTokens`, `searchBridgeTokens`, `balances`, `solanaBalances`, `bitcoinBalance` |
| Read | `swapTokens`, `swapStatus`, `bridgeConfig`, `bridgeStatus`, `routeStatus`, `signRoute`, `solanaStatus`, `bitcoinStatus`, `zapStatus`, `report`, `me`, `revokeKey` |

Estimates and searches use the swap quote limits of the tier, each kind counted on its own.

Daily limits are counted from midnight UTC.

A call over the key's limits is refused with 429 `RATE_LIMITED` and `retry-after`. The API also holds every key's calls to 0x, Enso, Ravn and Relay to one budget a minute each, and status reads and signature posts to a ceiling of their own; a call past one is refused with 429 `BUSY`. Either way the server did nothing and no provider was asked. The client waits the time out and sends the call again, once by default and only when the wait is at most 10 seconds (`retries`, `maxRetryWaitMs`). Otherwise it throws `AgentApiError` with `retryAfterMs`.

## Swapping

| Call | Result |
| --- | --- |
| `swapTokens({ chainId? })` | Swap's listed tokens on Elysium, or on the chain named: its coin, its wrapped coin and its dollar tokens. Also whether Swap is `ready`, the `chains` Swap serves now, `allowanceHolder` (the contract a 0x swap there is approved to) and `wrappedNative` |
| `searchSwapTokens({ q, chainId? })` | A token by name, symbol or contract address: Swap's own search on Elysium, the bridge's token search on any other chain |
| `swapPrice({ chainId?, sellToken, buyToken, sellAmount, taker?, slippageBps?, integratorFee? })` | An indicative price after every fee: `buyAmount`, `minBuyAmount`, `sources`, `fee` and `partnerFee` |
| `buildSwap({ chainId?, sellToken, buyToken, sellAmount, taker, slippageBps?, integratorFee? })` | `{ buildId, quote, steps }`, every step on the swap's chain. `quote.kind` is `swap` (0x), `pool` (Nest's pools, Elysium), `enso` (Enso's router, where 0x does not serve) or `wrap` and `unwrap`; the build expires at `quote.expiresAt` (Unix seconds) |
| `swapStatus({ hash, chainId?, buildId? })` | `pending`, `success` or `reverted`, read on the swap's chain. With `buildId` it also counts the swap (`report`) |

Every swap call takes an optional `chainId`: Elysium (`99901`) when it names none. A chain Swap does not serve is refused with 400 `UNSUPPORTED_CHAIN`; `error.body.chains` lists the chains it does serve. A chain's coin has the placeholder address `AGENT_NATIVE_TOKEN` (`0xeeee...eeee`). Amounts are decimal strings of base units: USDC has 6 decimals, so 10 USDC is `"10000000"`. Slippage is 10 to 500 basis points.

A swap on Base, with USDC as the sell token:

```ts
import { AGENT_NATIVE_TOKEN, checkAgentSteps, agentTransaction } from '@oxley/sdk/agents';

const { chains } = await oxley.swapTokens();                      // the chains Swap serves now
const base = await oxley.swapTokens({ chainId: 8453 });           // Base's own list
const usdc = base.tokens.find(token => token.symbol === 'USDC')!;
const build = await oxley.buildSwap({ chainId: 8453, sellToken: usdc.address, buyToken: AGENT_NATIVE_TOKEN, sellAmount: '10000000', taker: account.address, slippageBps: 50 });
checkAgentSteps(build.steps, { account: account.address, chainId: 8453 }); // every step is on Base; the last is the swap
// send build.steps in order with a wallet on Base, then: oxley.swapStatus({ hash, chainId: 8453, buildId: build.buildId })
```

## Bridging

The original bridge calls are for a transfer that starts on an EVM chain:

| Call | Result |
| --- | --- |
| `bridgeConfig()` | The chains, tokens and lanes the bridge serves, and whether each is available now. `anyRoute` says the route calls are open, `zap` that the zap is (and how many assets it takes), and each chain's `origin` and `destination` whether a transfer may start or end there |
| `bridgeQuote(intent)` | A quote for every hop (`legs`). Each hop's `quote.amountOut` is after every fee |
| `buildBridge({ ...intent, via, route? })` | The first leg's `{ buildId, plan, prepared, steps }`. Pass `via` as `legs[0].quote.provider`, so the build uses the provider that quoted it. Pass `route` to build an Enso step of a route (below) |
| `bridgeStatus({ chainId, txHash, kind?, buildId? })` | The source transaction's state and the delivery's progress. Wait `retryAfterMs` between asks |

An intent is `{ account, recipient, sourceChainId, destinationChainId, tokenIn, tokenOut, amountIn, slippageBps?, gasTopUp?, integratorFee? }`. `recipient` is a Solana address when the destination is Solana. `gasTopUp` also delivers a little HYPE for gas on Elysium; it applies to USDC into Elysium only.

A transfer with more than one hop is built one hop at a time. Once the first hop lands, build the next hop with its own intent, which the answer carries.

Everything else the Bridge page does is a call of its own. A lane that is switched off answers 404 `UNKNOWN_BRIDGE_OPERATION`: `bridgeConfig()` says which are open.

| Lane | Calls |
| --- | --- |
| Any asset to any asset | `quoteRoute`, `continueRoute`, `prepareRouteStep`, `signRoute`, `routeStatus`, `searchBridgeTokens` |
| Zaps | `quoteZap`, `zapCurves`, `prepareZapLeg`, `zapStatus` |
| Solana to Elysium | `quoteSolana`, `prepareSolana`, `solanaStatus`, `solanaBalances` |
| Bitcoin out | `quoteBitcoin`, `prepareBitcoin`, `bitcoinStatus`, `bitcoinBalance`, `finishBitcoin` |
| Wallets and Orbit | `balances`, `prepareClaim` |

**Agents' bridge transfers earn no points**: a transfer made through the Agent API, on any of these lanes, earns none of the points the Bridge page awards.

### Routes: any asset to any asset

`quoteRoute` asks every provider that can serve the pair in parallel (Enso, Ravn, Relay, a route through a middle stop on Base, Arbitrum or BNB Chain when none is direct, and the Swap engine's step for a token neither provider delivers on Elysium). The route that leaves you with the most after every fee, the gas you pay and native bridge fees wins every time; price impact is shown, never refused. The answer has the `winner`, the `others` (best first), who was `refused`, and for each candidate its `steps` and a signed `ticket`. `depth: 'estimate'` answers from memory or one light race, has no ticket and cannot be prepared.

Exactly one step of a route carries the Fees: its `oxleyFee` names the rate and amount, and `wallet` the address the step's own fee payment goes to. Check that address against the transfer you are asked to sign. A route has one step or two (a stop on the way, or a swap on Elysium at either end).

A route from Base USDC to Elysium USDC:

```ts
const intent = { account: account.address, recipient: account.address, sourceChainId: 8453, destinationChainId: 99901,
  tokenIn: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', tokenOut: '0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65', amountIn: '10000000', slippageBps: 50 };
const quote = await oxley.quoteRoute(intent);
const { winner } = quote, first = winner.steps[0]!;   // winner.ticket goes back unchanged with every later call of the route

const step = await oxley.prepareRouteStep({
  intent, candidateId: winner.id, stepIndex: 0, amountIn: first.amountIn,
  reviewed: { minAmountOut: first.minAmountOut, venues: first.venues }, // a fresh quote that delivers less is refused: PRICE_MOVED
  ticket: winner.ticket!,
});
checkRouteActions(step.prepared.actions, { account: account.address });
for (const action of step.prepared.actions) {
  if (!('tx' in action)) continue;                      // a `signature` action is typed data for signRoute; a `solana` action is a Solana transaction
  const hash = await wallet.sendTransaction({ account, ...agentTransaction(action) });
  await publicClient.waitForTransactionReceipt({ hash });
}
// then follow it with routeStatus (a Ravn step: its quoteToken, statusRef and txHash; a Relay step: provider 'relay', requestId and txHash),
// and report the main transaction with step.buildId.
```

How a step is prepared depends on who runs it (`step.provider`):

- `ravn`, `relay` and `swap`: `prepareRouteStep`, which answers `prepared.actions` to run in order: `reset` and `approval`, `transaction`, `transfer` (a deposit), `fee` (a fee payment beside the swap), `signature` (EIP-712 typed data: sign it and post it with `signRoute`, using the prepared step's `quoteToken` and `follow`) and `solana` (one unsigned base64 Solana transaction). `prepared.batch` says the EVM actions may go to the wallet as one atomic batch. The answer carries a `buildId` when the step has an EVM transaction a report can confirm.
- `enso`: `buildBridge` with the step's own intent and `route: { ticket, stepIndex, prior? }`; it answers `steps`, as any build does.
- `relay-solana`: `prepareSolana` (below).

A route with a second step is continued once the first has landed: `continueRoute({ intent, candidateId, delivered, ticket, prior })` races the one remaining step on what the first step delivered, and its winner is prepared the same way. `prior` is the transaction that sent the step before, as `{ chainId, txHash }`.

`searchBridgeTokens({ chainId, query? })` looks a token up on any chain, Solana included, from the providers' lists and the chain itself. A token is `verified` only when a provider or the chain confirmed its decimals; an unverified token is refused in a quote.

### Zaps

A zap sells up to 8 assets on one chain, bridges once, and receives one asset or a basket of up to 8 on another chain. The targets' `weightBps` sum to 10,000. One set of Fees is taken for the whole zap, on the bridge leg.

```ts
const zap = {
  account: account.address, recipient: account.address, sourceChainId: 8453, destinationChainId: 99901,
  sources: [{ token: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', amountIn: '20000000' }, { token: AGENT_NATIVE_TOKEN, amountIn: '5000000000000000' }], // 20 USDC and 0.005 ETH
  targets: [{ token: '0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65', weightBps: 6000 }, { token: AGENT_NATIVE_TOKEN, weightBps: 4000 }],                    // 60% USDC, 40% HYPE
  slippageBps: 50,
};
const quote = await oxley.quoteZap(zap);   // legs, targets, totals in dollars and a ticket; a full quote counts as three bridge quotes
const leg = quote.legs[0]!;                // the legs run in order: sell-..., bridge, buy-...
const prepared = await oxley.prepareZapLeg({ intent: zap, ticket: quote.ticket!, legId: leg.id, amountIn: leg.amountIn });
```

Prepare and send each leg after the one before. A buy is prepared only after the bridge's last step was sent: pass that transaction as `prior`, and `amountIn` is what the bridge really delivered (at most 125% of the quote's). `prepareZapLeg` answers like `prepareRouteStep` (`prepared.actions`, and a `buildId`); a bridge leg whose first step is Enso's or the Solana lane's is prepared by its own call and answers `STEP_NOT_PREPARED_HERE`. `zapCurves({ destinationChainId, tokens, maxUsd })` answers price impact against size for each candidate target, to set the weights, and `zapStatus({ ticket, legs })` follows each leg. A zap needs the zap lane open (`bridgeConfig().zap`).

### Solana and Bitcoin

Solana to Elysium runs through Relay. `prepareSolana` answers one unsigned base64 Solana transaction for the account to sign and send before `prepared.expiresAt`, with Relay's `requestId` to follow it:

```ts
import { AGENT_SOLANA_CHAIN_ID } from '@oxley/sdk/agents';

const intent = { account: solanaAddress, recipient: account.address, sourceChainId: AGENT_SOLANA_CHAIN_ID, destinationChainId: 99901,
  tokenIn: '11111111111111111111111111111111', tokenOut: '0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65', amountIn: '100000000', slippageBps: 50 }; // 0.1 SOL to USDC
const { prepared } = await oxley.prepareSolana(intent);     // sign prepared.transaction with the Solana wallet; check prepared.deposit against it first
const status = await oxley.solanaStatus({ requestId: prepared.requestId, signature });
```

Bitcoin out runs through Ravn. `prepareBitcoin` answers the deposit address and exact amount in satoshis (and a PSBT for a native SegWit wallet when `pay` is `wallet`), the `quoteToken` and `statusRef` that follow it, and the transfer's `ticket`. A token Ravn does not deliver on Elysium has a second step (`extras.finish` in the quote): when `bitcoinStatus` says the first step landed, `finishBitcoin({ taker, tokenIn, tokenOut, sellAmount, slippageBps, ticket })` answers the Swap engine's fresh quote, `{ quote }`: approve what `quote.allowance` or `quote.permit2` still asks, then send `quote.transaction`.

A Solana transaction and a Bitcoin deposit are not EVM transactions: they have no `buildId` and are not counted in the key's volume. `solanaBalances({ account })` and `bitcoinBalance({ account })` read an account's balances.

### Balances and claims

`balances({ account, chainId, scan? })` answers a wallet's balances on a chain for the tokens the bridge lists. With `scan: true` (and the zap open) it lists every token the wallet holds, with its dollar value, and a `flag` (`unpriced` or `suspicious`) on a token that looks wrong; a flagged token is listed, never hidden.

`prepareClaim({ account, hash, kind, index? })` answers the unsigned claim of a finished Elysium to HyperEVM withdrawal (`kind: 'withdrawal'`, with the withdrawal's transaction `hash` and `index`) or the redeem of a deposit's retryable ticket (`kind: 'redeem'`), simulated. A withdrawal that is not claimable yet is 409 `CLAIM_NOT_READY` with `error.body.etaAt` (Unix seconds).

## Sending A Build

Every transaction the API answers is unsigned, and the agent's wallet signs it. Check what you sign: each step's `to` address and value, and that the last one is the build's own transaction.

1. Run `checkAgentSteps(steps, { account, chainId })` before signing a build's `steps` (a swap, `buildBridge`, a claim). It checks that every step is a well-formed transaction from `account`, all on one chain, and that the last step is the build's own transaction. For a route's or a zap's `prepared.actions` run `checkRouteActions(actions, { account, chainId? })`: the same checks for the actions that carry a transaction (`reset`, `approval`, `transaction`, `transfer`, `fee`), the last of them the step's own call or deposit. `account` is the wallet that signs the step (`step.signer`: `source` is the paying wallet, `evm` the `evmAccount`). Neither proves that the calldata is safe. Before answering, the API checks pinned routers, exact approvals, recipients, minimums and value, the same checks the Oxley app runs.
2. Send the steps in order from the same wallet, waiting for each to confirm. `agentTransaction(step)` turns a step, or a route action that carries a transaction, into a viem request (`walletClient.sendTransaction({ account, ...agentTransaction(step) })`). A `signature` action is EIP-712 typed data for the wallet to sign (check its domain, chain and amounts first), then post with `signRoute`; a `solana` action is one unsigned Solana transaction for a Solana wallet.
3. Call `report({ buildId, txHash })` with the **last** step's hash (for a route or a zap, the step's own `transaction`, else its `transfer` deposit).

The report counts the build's volume once the receipt matches the build. To match, the transaction must:

- have succeeded;
- be from the build's sender, to the build's contract, with exactly the build's calldata and value;
- have landed after the build and within 24 hours of it;
- not have been counted before.

What a report can return:

| `outcome` | Meaning |
| --- | --- |
| `counted` | Counted toward the key's 30-day volume (and its tier, when it paid Fees) |
| `pending` | The receipt is not readable yet; report again shortly |
| `failed` | The transaction did not succeed |
| `mismatch` | Not the transaction that was built: another sender or contract, other calldata or value, or mined before the build |
| `expired` | More than 24 hours after the build |
| `duplicate` | Already counted |

A build's USD value is its USDC side, or the token's market price when it has none. A build with no USD price counts zero. A route or a zap counts its input dollars once, on the step that carries the Fees; its other steps and legs are recorded with none. A swap on a chain other than Elysium counts in the key's volume and is read on its own chain. A Solana transaction and a Bitcoin deposit have no `buildId`.

## Integrator Fees

Pass `integratorFee: { recipient, bps }` to the calls that take one: `swapPrice`, `buildSwap`, `bridgeQuote`, `buildBridge`, `quoteRoute`, `continueRoute` and `prepareRouteStep`. `bps` is whole basis points, up to the key's tier cap (`me().limits.maxIntegratorFeeBps`). The type of every other call has no `integratorFee`, a call that gets one anyway is refused before it is sent (`INVALID_REQUEST`), and the API refuses one with `INVALID_INTEGRATOR_FEE`: zaps, the Solana and Bitcoin lanes, `signRoute`, `routeStatus`, balances and claims take none. Send the same fee on every call of one route.

The fee goes straight to `recipient`; Oxley never holds it. How it is taken depends on the route:

| Route | How the fee is taken |
| --- | --- |
| Swap on Elysium through 0x | 0x takes it inside the swap (`partnerFee.method` is `0x`) |
| Swap on Elysium through Nest's pools | A separate `Integrator fee` step, sent first. It transfers the fee's share of the input from the sender (`method` is `transfer`) |
| Swap on any other chain | The same separate `Integrator fee` step, sent first, on the swap's chain: the swap is quoted and built for `sellAmount` less the fee's share (`partnerFee.method` is `transfer`). A wrap of a coin into its wrapped coin carries none |
| Every bridge leg and route | A separate `Integrator fee` step, sent first, on the source chain (`integratorFee` on the answer; on a route, the first action of its first step). The transfer is quoted and built on what is left |

Quoted amounts are after every fee. The Fees the API charges, when there are any, are shown in the answer's `fee` (a swap) or `fees` (a hop): on a swap they are always taken inside the swap and never add a step (by 0x on a 0x route, and on a Nest pool route in the swap transaction itself, where `fee.recipient` names the wallet). A swap that fails pays nothing.

## MCP

Agents that use the Model Context Protocol can add the API as a server: Streamable HTTP at `POST /mcp` with the same key. `agentMcpServer(key)` returns the entry for an MCP client's settings:

```json
{ "mcpServers": { "oxley": { "type": "http", "url": "https://oxley-agents.web3bandit.workers.dev/mcp", "headers": { "Authorization": "Bearer oxk_your_key" } } } }
```

There are 32 tools, one for each call of the API:

- `get_tier`;
- `list_swap_tokens`, `search_swap_tokens`, `get_swap_price`, `build_swap`, `get_swap_status` (each takes the optional `chainId`);
- `get_bridge_config`, `get_bridge_quote`, `build_bridge`, `get_bridge_status`;
- routes: `quote_route`, `prepare_route_step`, `continue_route`, `submit_route_signature`, `get_route_status`, `search_bridge_tokens`;
- zaps: `quote_zap`, `get_zap_curves`, `prepare_zap_leg`, `get_zap_status`;
- Solana and Bitcoin: `quote_solana_transfer`, `prepare_solana_transfer`, `get_solana_status`, `get_solana_balances`, `quote_bitcoin_transfer`, `prepare_bitcoin_transfer`, `get_bitcoin_status`, `get_bitcoin_balance`, `finish_bitcoin_transfer`;
- `get_balances`, `prepare_claim`;
- `report_transaction`.

Each tool is one of the API's own calls, with the same limits. The tools return unsigned transactions; the agent's wallet tool signs and sends them.

## Errors

Every refusal is an `AgentApiError` with `code`, `status`, `reason` and, on a 429, `retryAfterMs`. `error.body` is the API's whole answer, which carries what the code alone does not: the `chains` of `UNSUPPORTED_CHAIN`, the lane's own `code` of `ROUTE_NOT_AVAILABLE`, the `etaAt` of `CLAIM_NOT_READY`.

| `code` | Cause |
| --- | --- |
| `INVALID_REQUEST` | Refused before sending, with status 0 (a bad address, amount, chain id, slippage, fee, hash, weight or shape), or by the API with status 400 |
| `API_KEY_REQUIRED`, `API_KEY_INVALID` | No key, or one that is unknown or revoked |
| `INVALID_INTEGRATOR_FEE` | A fee over the tier's cap, a malformed one, or one on a call that takes none |
| `UNSUPPORTED_CHAIN` | A swap on a chain Swap does not serve here; `body.chains` lists the ones it does |
| `UNKNOWN_BRIDGE_OPERATION` | The bridge action's lane is switched off (404) |
| `ROUTE_NOT_AVAILABLE` | A route, zap or lane the API cannot offer for this ask (422). `body.code` is the reason, for example `NO_LIQUIDITY`, `PRICE_MOVED` (a fresh quote delivers less than the minimum you reviewed) or `STEP_NOT_PREPARED_HERE` |
| `QUOTE_REJECTED` | A provider's answer failed one of the API's own checks, and was stopped (422); `reason` is the check |
| `CLAIM_NOT_READY`, `ALREADY_CLAIMED`, `TICKET_NOT_LIVE` | An Orbit claim or redeem that cannot be prepared now (409); `CLAIM_NOT_READY` has `body.etaAt` |
| `RATE_LIMITED` | Over the key's per-minute or daily limit |
| `BUSY` | The budget every key shares for 0x, Enso, Ravn and Relay calls, or the ceiling on status reads |
| `BAD_SIGNATURE` | The key message was not signed by the address |
| `TOO_MANY_KEYS` | The wallet already holds 3 live keys |
| `UNKNOWN_BUILD` | No build of this key has that id |
| `NOT_CONFIGURED`, `PROVIDER_UNAVAILABLE`, `UNAVAILABLE` | A provider or setting the call needs is not available now (503); try again shortly |
| `UNEXPECTED_STEPS` | Raised by `checkAgentSteps` and `checkRouteActions` |
| `TIMEOUT`, `ABORTED`, `NETWORK_ERROR`, `INVALID_RESPONSE`, `HTTP_ERROR` | Raised by the client itself |

The swap and bridge providers' own refusals keep their codes, for example a route with no liquidity.

A timeout is never proof that nothing was sent. Before you build again, check the wallet for a transaction you already sent.

See [the example](../examples/agents.ts) for a complete swap: key, price, build, send and report.
