import { AgentApiError } from "./agents-http.js";
import type { AgentIntegratorFee, BridgeIntent, SwapPriceQuery } from "./agents-types.js";

/** What every call of the Agent API client checks before it sends (`INVALID_REQUEST`, status 0): the shapes the API itself refuses, so a bad call spends none of the key's limits. */
export const MIN_SLIPPAGE_BPS = 10, MAX_SLIPPAGE_BPS = 500;
export const ADDRESS = /^0x[0-9a-fA-F]{40}$/u, UNITS = /^[1-9]\d{0,77}$/u, HASH = /^0x[0-9a-fA-F]{64}$/u, KEY = /^oxk_[A-Za-z0-9_-]{43}$/u, HEX = /^0x(?:[0-9a-fA-F]{2})*$/u, DECIMAL = /^\d{1,78}$/u;
export const invalid = (reason: string): never => { throw new AgentApiError("INVALID_REQUEST", 0, reason); };
export const integerIn = (value: unknown, low: number, high: number) => typeof value === "number" && Number.isSafeInteger(value) && value >= low && value <= high;
export const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

export const checkHash = (hash: unknown, name: string) => { if (!HASH.test(String(hash))) invalid(`${name} is a 32-byte transaction hash.`); };
export const checkAddress = (value: unknown, name: string) => { if (typeof value !== "string" || !ADDRESS.test(value)) invalid(`${name} is an address.`); };
export const checkUnits = (value: unknown, name: string) => { if (!UNITS.test(String(value))) invalid(`${name} is a positive amount in base units, as a decimal string.`); };
/** A text the API reads as is: a ticket, a token, an address of a chain this client cannot check, an id. */
export const checkText = (value: unknown, name: string, max = 100_000) => { if (typeof value !== "string" || !value || value.length > max) invalid(`${name} is required.`); };
export const checkOptionalText = (value: unknown, name: string, max = 100_000) => { if (value !== undefined) checkText(value, name, max); };
export const checkChain = (value: unknown, name: string) => { if (!integerIn(value, 1, Number.MAX_SAFE_INTEGER)) invalid(`${name} is a chain id.`); };
export const checkOptionalChain = (value: unknown, name: string) => { if (value !== undefined) checkChain(value, name); };
export const checkOptionalHex = (value: unknown, name: string) => { if (value !== undefined && (typeof value !== "string" || !HEX.test(value))) invalid(`${name} is 0x hex.`); };
export const checkIndex = (value: unknown, name: string, high: number) => { if (!integerIn(value, 0, high)) invalid(`${name} is a whole number from 0 to ${high}.`); };
/** The request as an object, or a refusal naming what to send. */
export const need = (value: unknown, name: string): Record<string, unknown> => isRecord(value) ? value : invalid(`Send ${name} as an object.`);

export function checkFee(fee: AgentIntegratorFee | undefined) {
  if (fee === undefined) return;
  if (!fee || !ADDRESS.test(String(fee.recipient)) || !integerIn(fee.bps, 1, 10_000)) invalid("integratorFee is { recipient, bps }: an address and whole basis points (at most the key's tier cap).");
}
/** An endpoint that takes no integrator fee (zaps and the Solana and Bitcoin lanes) refuses one before it is sent, as the API does (`INVALID_INTEGRATOR_FEE`). */
export function checkNoFee(ask: unknown, endpoint: string): Record<string, unknown> {
  const body = need(ask, `the ${endpoint} request`);
  if (body.integratorFee !== undefined) invalid(`integratorFee is not available on ${endpoint}: it rides on swaps, bridge quote and build, route-quote, route-continue and route-prepare.`);
  return body;
}
export function checkSlippage(slippageBps: number | undefined) {
  if (slippageBps !== undefined && !integerIn(slippageBps, MIN_SLIPPAGE_BPS, MAX_SLIPPAGE_BPS)) invalid(`slippageBps is a whole number from ${MIN_SLIPPAGE_BPS} to ${MAX_SLIPPAGE_BPS}.`);
}
export function checkSwap(ask: SwapPriceQuery, takerRequired: boolean) {
  if (!ADDRESS.test(String(ask.sellToken)) || !ADDRESS.test(String(ask.buyToken))) invalid("sellToken and buyToken are token addresses.");
  if (!UNITS.test(String(ask.sellAmount))) invalid("sellAmount is a positive amount in base units, as a decimal string.");
  if ((takerRequired || ask.taker !== undefined) && !ADDRESS.test(String(ask.taker))) invalid("taker is the address that sends the swap.");
  checkOptionalChain(ask.chainId, "chainId"); checkSlippage(ask.slippageBps); checkFee(ask.integratorFee);
}
/** A reference to an Enso step of a route (`route` of a bridge quote or build): the route's ticket, which step, and the transaction of the step before. */
export function checkRef(route: unknown) {
  if (route === undefined) return;
  const ref = need(route, "route: { ticket, stepIndex, prior? }");
  checkText(ref.ticket, "route.ticket"); checkIndex(ref.stepIndex, "route.stepIndex", 1);
  if (ref.prior !== undefined) checkPrior(ref.prior);
}
export function checkIntent(intent: BridgeIntent) {
  if (!ADDRESS.test(String(intent.account)) || !ADDRESS.test(String(intent.tokenIn))) invalid("account and tokenIn are addresses (a transfer starts on an EVM chain).");
  if (typeof intent.recipient !== "string" || !intent.recipient || typeof intent.tokenOut !== "string" || !intent.tokenOut) invalid("recipient and tokenOut are required.");
  if (!integerIn(intent.sourceChainId, 1, Number.MAX_SAFE_INTEGER) || !integerIn(intent.destinationChainId, 1, Number.MAX_SAFE_INTEGER)) invalid("sourceChainId and destinationChainId are chain ids.");
  if (!UNITS.test(String(intent.amountIn))) invalid("amountIn is a positive amount in base units, as a decimal string.");
  checkSlippage(intent.slippageBps); checkFee(intent.integratorFee); checkRef(intent.route);
}
/** The transaction that sent the step before: its chain and its hash (a Solana signature and a Bitcoin transaction id are not 0x hashes, so the hash is checked as text). */
export function checkPrior(prior: unknown, name = "prior") {
  const step = need(prior, `${name}: { chainId, txHash }`);
  checkChain(step.chainId, `${name}.chainId`); checkText(step.txHash, `${name}.txHash`, 200);
}
