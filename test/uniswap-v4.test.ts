import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  concat, decodeAbiParameters, decodeErrorResult, decodeFunctionData, encodeAbiParameters, encodeErrorResult, encodePacked, getAddress, keccak256, toFunctionSelector, toHex, type Abi, type Address, type Hex,
} from "viem";
import {
  ADAPTER_MAX_CURVE_TRADES, ADAPTER_MAX_REFUSALS, ADAPTER_POOL_FEE, ADAPTER_PROBE_MIN_AMOUNT_OUT, adapterOutputFromProbeRevert, ADAPTER_TICK_SPACING, ADAPTER_TOO_LARGE_ERROR, adapterCurveErrorsAbi, adapterHookAbi, adapterPool, adapterPoolId,
  adapterPoolKey, adapterBuyQuoteParams, buildAdapterBuy, buildAdapterSell, buildAdapterSwap, decodeAdapterRevert, decodeAdapterSwap, ELYSIUM_APP_UNIVERSAL_ROUTER, ELYSIUM_PERMIT2,
  ELYSIUM_ADAPTER_HOOK, ELYSIUM_ADAPTER_HOOK_DEPLOY_BLOCK, ELYSIUM_POOL_MANAGER, ELYSIUM_UNIVERSAL_ROUTER, ELYSIUM_USDC, ELYSIUM_V4_QUOTER, isAdapterSwapTooLarge, universalRouterAbi, v4CoreErrorsAbi, v4QuoterAbi, universalRouterErrorsAbi,
} from "../src/uniswap-v4.js";

const vectors = JSON.parse(readFileSync(new URL("./fixtures/uniswap-v4-vectors.json", import.meta.url), "utf8")) as {
  chainId: number;
  poolKeyOf: { tickSpacing: number; cases: { hook: Address; usdc: Address; coin: Address; key: { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address } }[] };
  poolIds: { poolManager: Address; cases: { id: Hex; key: { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address } }[] };
  liveHook: {
    address: Address; deployTx: Hex; deployBlock: string; deployTimestamp: string; codeBytes: number; codeMatchesCompiledArtifactWithImmutablesMasked: boolean;
    poolManager: Address; curve: Address; quoteAsset: Address;
    firstPool: { coin: Address; key: { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address }; poolId: Hex; initializeEventPoolId: Hex; dealId: Hex; dealOfPool: Hex };
  };
  quoter: {
    address: Address; block: string;
    buys: { usdcIn: string; params: { poolKey: object; zeroForOne: boolean; exactAmount: string; hookData: Hex }; quoterAmountOut: string; curveCoinOut: string }[];
    splitBuy: { usdcIn: string; quoterAmountOut: string; curveQuoteBuy: { revertSelector: Hex } };
    sell: { coinIn: string; coinsInPoolManager: string; curveQuoteSell: string; revertData?: Hex; amountOut?: string };
  };
};

interface AbiParam { type: string; components?: readonly AbiParam[]; indexed?: boolean }

const HOOK: Address = "0x2222222222222222222222222222222222222222";
const USDC: Address = getAddress("0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65");
const COIN_BELOW: Address = "0x1111111111111111111111111111111111111111";
const COIN_ABOVE: Address = "0xfeedfeedfeedfeedfeedfeedfeedfeedfeedfeed";
const swapInput = (coin: Address) => ({ hook: HOOK, usdc: USDC, coin, amountIn: 1_234_567n, minAmountOut: 7_654_321n, deadline: 1_800_000_000n });

test("pool keys are what the hook's poolKeyOf returns on an Elysium node: sorted currencies, fee 0, tick spacing 200, the hook", () => {
  // The Solidity: PoolKey(Currency.wrap(a), Currency.wrap(b), 0, TICK_SPACING, IHooks(address(this))) with a < b by the coin < quoteAsset test.
  assert.equal(vectors.chainId, 99901);
  assert.equal(vectors.poolKeyOf.tickSpacing, ADAPTER_TICK_SPACING);
  assert.equal(ADAPTER_POOL_FEE, 0);
  const sides = new Set<boolean>();
  for (const { hook, usdc, coin, key } of vectors.poolKeyOf.cases) {
    assert.deepEqual(adapterPoolKey({ hook, usdc, coin }), key, coin);
    sides.add(adapterPool({ hook, usdc, coin }).coinIsCurrency0);
  }
  assert.deepEqual([...sides].sort(), [false, true], "the vectors cover a coin below and a coin above USDC");
  assert(vectors.poolKeyOf.cases.length >= 6);
  // Addresses are taken in any case and come back checksummed; the same coin in either USDC order is two different pools.
  assert.deepEqual(adapterPoolKey({ hook: HOOK, usdc: USDC.toLowerCase() as Address, coin: COIN_ABOVE.toUpperCase().replace("0X", "0x") as Address }).currency1, getAddress(COIN_ABOVE));
  assert.notEqual(adapterPool({ hook: HOOK, usdc: USDC, coin: COIN_BELOW }).poolId, adapterPool({ hook: "0x3333333333333333333333333333333333333333", usdc: USDC, coin: COIN_BELOW }).poolId);
  assert.throws(() => adapterPoolKey({ hook: HOOK, usdc: USDC, coin: USDC }), /quote asset/u);
  assert.throws(() => adapterPoolKey({ hook: "0x1234" as Address, usdc: USDC, coin: COIN_BELOW }), /Invalid adapter hook address/u);
  assert.throws(() => adapterPoolKey({ hook: HOOK, usdc: USDC, coin: "nope" as Address }), /Invalid adapter coin address/u);
});

test("pool ids are keccak256 of the abi-encoded key, as the live PoolManager computed them for its own pools", () => {
  assert.equal(vectors.poolIds.poolManager, ELYSIUM_POOL_MANAGER);
  assert(vectors.poolIds.cases.length >= 4);
  for (const { id, key } of vectors.poolIds.cases) assert.equal(adapterPoolId(key), id, JSON.stringify(key));
  const { key, poolId } = adapterPool({ hook: HOOK, usdc: USDC, coin: COIN_BELOW });
  assert.equal(poolId, keccak256(concat([key.currency0, key.currency1].map((address) => toHex(BigInt(address), { size: 32 })).concat(
    toHex(key.fee, { size: 32 }), toHex(key.tickSpacing, { size: 32 }), toHex(BigInt(key.hooks), { size: 32 })))));
});

// The router's ExactInputSingleParams and action bytes, written out here independently of the SDK's own encoder.
const routerSwapParams = () => [{
  type: "tuple" as const, components: [
    { name: "poolKey", type: "tuple" as const, components: [{ name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }] },
    { name: "zeroForOne", type: "bool" }, { name: "amountIn", type: "uint128" }, { name: "amountOutMinimum", type: "uint128" }, { name: "minHopPriceX36", type: "uint256" }, { name: "hookData", type: "bytes" },
  ],
}];

test("buy and sell calldata are the router's command sequences, byte for byte: a buy swaps then settles, a sell pays first", () => {
  const [SWAP, SETTLE, SETTLE_ALL, TAKE_ALL] = [0x06n, 0x0bn, 0x0cn, 0x0fn];
  const swapType = routerSwapParams();
  const packed = (...actions: bigint[]) => encodePacked(actions.map(() => "uint8" as const), actions.map(Number));
  for (const coin of [COIN_BELOW, COIN_ABOVE]) {
    const pool = adapterPool({ hook: HOOK, usdc: USDC, coin });
    const key = pool.key;
    const buyZeroForOne = key.currency0 === USDC, sellZeroForOne = key.currency0 === getAddress(coin);
    const struct = (zeroForOne: boolean) => ({ poolKey: key, zeroForOne, amountIn: 1_234_567n, amountOutMinimum: 7_654_321n, minHopPriceX36: 0n, hookData: "0x" as Hex });
    const expectedBuy = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [packed(SWAP, SETTLE_ALL, TAKE_ALL), [
      encodeAbiParameters(swapType, [struct(buyZeroForOne)]),
      encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [USDC, 1_234_567n]),
      encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [getAddress(coin), 7_654_321n]),
    ]]);
    const expectedSell = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [packed(SETTLE, SWAP, TAKE_ALL), [
      encodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "bool" }], [getAddress(coin), 1_234_567n, true]),
      encodeAbiParameters(swapType, [struct(sellZeroForOne)]),
      encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [USDC, 7_654_321n]),
    ]]);
    const buy = buildAdapterBuy(swapInput(coin)), sell = buildAdapterSell(swapInput(coin));
    assert.equal(buy.inputs[0], expectedBuy, `buy ${coin}`);
    assert.equal(sell.inputs[0], expectedSell, `sell ${coin}`);
    for (const call of [buy, sell]) {
      assert.equal(call.commands, "0x10");
      assert.equal(call.deadline, 1_800_000_000n);
      assert.equal(call.poolId, pool.poolId);
      assert.deepEqual(call.poolKey, key);
      const decoded = decodeFunctionData({ abi: universalRouterAbi, data: call.data });
      assert.equal(decoded.functionName, "execute");
      assert.deepEqual(decoded.args, [call.commands, [...call.inputs], call.deadline]);
    }
    assert.deepEqual([buy.zeroForOne, buy.currencyIn, buy.currencyOut], [buyZeroForOne, USDC, getAddress(coin)]);
    assert.deepEqual([sell.zeroForOne, sell.currencyIn, sell.currencyOut], [sellZeroForOne, getAddress(coin), USDC]);
    assert.notEqual(buy.zeroForOne, sell.zeroForOne);
  }
  assert.equal(toFunctionSelector("execute(bytes,bytes[],uint256)"), "0x3593564c");
});

test("the swap parameters carry the amounts, the minimum and a zero price word, and nothing else", () => {
  const call = buildAdapterBuy(swapInput(COIN_BELOW));
  const [actions, params] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], call.inputs[0]);
  assert.equal(actions, "0x060c0f");
  const [swap] = decodeAbiParameters(routerSwapParams(), params[0]!) as unknown as [{ amountIn: bigint; amountOutMinimum: bigint; minHopPriceX36: bigint; hookData: Hex }];
  assert.deepEqual([swap.amountIn, swap.amountOutMinimum, swap.minHopPriceX36, swap.hookData], [1_234_567n, 7_654_321n, 0n, "0x"]);
  // A uint160 price limit of 0 (the app's router) and a uint256 minHopPriceX36 of 0 are the same bytes.
  assert.equal(encodeAbiParameters([{ type: "uint160" }], [0n]), encodeAbiParameters([{ type: "uint256" }], [0n]));
  assert.equal(buildAdapterSell(swapInput(COIN_BELOW)).inputs[0].startsWith("0x"), true);
  assert.equal(decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], buildAdapterSell(swapInput(COIN_BELOW)).inputs[0])[0], "0x0b060f");
});

test("swap inputs are refused outside what the router's uint128 and the call can carry", () => {
  const ok = swapInput(COIN_BELOW);
  for (const build of [buildAdapterBuy, buildAdapterSell]) {
    assert.doesNotThrow(() => build({ ...ok, amountIn: (1n << 128n) - 1n, minAmountOut: 0n }));
    assert.throws(() => build({ ...ok, amountIn: 0n }), /amountIn/u);
    assert.throws(() => build({ ...ok, amountIn: 1n << 128n }), /amountIn/u);
    assert.throws(() => build({ ...ok, minAmountOut: -1n }), /minAmountOut/u);
    assert.throws(() => build({ ...ok, minAmountOut: 1n << 128n }), /minAmountOut/u);
    assert.throws(() => build({ ...ok, deadline: 0n }), /deadline/u);
    assert.throws(() => build({ ...ok, coin: USDC }), /quote asset/u);
    assert.throws(() => build({ ...ok, hook: "0xabc" as Address }), /hook/u);
  }
  assert.throws(() => buildAdapterSwap("buy", { ...ok, amountIn: 0n }), /amountIn/u);
});

test("decodeAdapterSwap reads back exactly what the builders wrote and refuses another order, another command or an extra byte", () => {
  for (const coin of [COIN_BELOW, COIN_ABOVE]) {
    for (const build of [buildAdapterBuy, buildAdapterSell]) {
      const call = build(swapInput(coin));
      const decoded = decodeAdapterSwap(USDC, call.commands, call.inputs);
      assert.deepEqual([decoded.side, decoded.poolKey, decoded.zeroForOne, decoded.currencyIn, decoded.currencyOut, decoded.amountIn, decoded.minAmountOut],
        [call.side, call.poolKey, call.zeroForOne, call.currencyIn, call.currencyOut, 1_234_567n, 7_654_321n]);
      assert.throws(() => decodeAdapterSwap(USDC, "0x0a", call.inputs), /V4_SWAP/u);
      assert.throws(() => decodeAdapterSwap(USDC, call.commands, [call.inputs[0], call.inputs[0]]), /V4_SWAP/u);
      assert.throws(() => decodeAdapterSwap(USDC, call.commands, [`${call.inputs[0]}00`]), /Not an adapter swap/u);
    }
  }
  // The swap-then-settle order for a sell is what the hook refuses without parked coins: it is not a shape the SDK reads as an adapter swap.
  const sell = buildAdapterSell(swapInput(COIN_BELOW));
  const [, params] = decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], sell.inputs[0]);
  const usual = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], ["0x060c0f", [params[1]!, encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [getAddress(COIN_BELOW), 1_234_567n]), params[2]!]]);
  assert.throws(() => decodeAdapterSwap(USDC, sell.commands, [usual]), /a sell is written paying first/u);
});

test("buy quote parameters are what the live V4Quoter answered with the curve's own number; a sell has no quoter version, because the quoter does not pay its coins in first", () => {
  const { quoter, liveHook } = vectors;
  assert.equal(quoter.address, ELYSIUM_V4_QUOTER);
  for (const buy of quoter.buys) {
    // The quoter and the curve's quoteBuy gave the same coin amount, to the unit, at one block.
    assert.equal(buy.quoterAmountOut, buy.curveCoinOut);
    assert.deepEqual(adapterBuyQuoteParams({ hook: liveHook.address, usdc: ELYSIUM_USDC, coin: liveHook.firstPool.coin, amountIn: BigInt(buy.usdcIn) }),
      { ...buy.params, exactAmount: BigInt(buy.usdcIn) });
  }
  // A buy of several curve trades: the curve refuses it as one trade (TradeMoveLimit, 0x72989b50) and the quoter still answers.
  assert.equal(quoter.splitBuy.curveQuoteBuy.revertSelector, "0x72989b50");
  assert.equal(toFunctionSelector("TradeMoveLimit()"), "0x72989b50");
  assert(BigInt(quoter.splitBuy.quoterAmountOut) > 0n);
  for (const coin of [COIN_BELOW, COIN_ABOVE]) {
    const params = adapterBuyQuoteParams({ hook: HOOK, usdc: USDC, coin, amountIn: 5_000_000n });
    const swap = buildAdapterBuy({ ...swapInput(coin), amountIn: 5_000_000n });
    assert.deepEqual(params, { poolKey: swap.poolKey, zeroForOne: swap.zeroForOne, exactAmount: 5_000_000n, hookData: "0x" });
  }
  assert.throws(() => adapterBuyQuoteParams({ hook: HOOK, usdc: USDC, coin: COIN_BELOW, amountIn: 0n }), /amountIn/u);
  // The quoter's sell answer, as the chain returned it. With less of the coin in the PoolManager than the sell, the quoter's wrapper around the PoolManager's wrapper around the
  // hook's InputNotInPoolManager(coin, coins in, coins in the PoolManager). With enough of it there (parked, or another pool's) the usual order fills and the quoter answers.
  const enough = BigInt(quoter.sell.coinsInPoolManager) >= BigInt(quoter.sell.coinIn);
  assert.equal(enough, quoter.sell.revertData === undefined);
  if (quoter.sell.revertData) {
    const sell = decodeAdapterRevert(quoter.sell.revertData);
    assert.deepEqual([sell.name, sell.origin, sell.wrappedBy, sell.args], ["InputNotInPoolManager", "hook", ["UnexpectedRevertBytes", "WrappedError"], [liveHook.firstPool.coin, BigInt(quoter.sell.coinIn), BigInt(quoter.sell.coinsInPoolManager)]]);
  } else assert.equal(quoter.sell.amountOut, quoter.sell.curveQuoteSell);
  // 0xaa9d21cb is quoteExactInputSingle's selector, found in the code at the quoter's address on Elysium (read 2026-12-14) and called on it above.
  assert.equal(toFunctionSelector((v4QuoterAbi as unknown as { name: string; type: string; inputs: AbiParam[] }[])[0] as never), "0xaa9d21cb");
});

test("the live hook: its address, deployment, code and first pool are what the chain returned, and the SDK derives that pool", () => {
  const { liveHook } = vectors;
  assert.equal(liveHook.address, ELYSIUM_ADAPTER_HOOK);
  assert.equal(BigInt(liveHook.deployBlock), ELYSIUM_ADAPTER_HOOK_DEPLOY_BLOCK);
  assert.equal(liveHook.deployTx, "0x350daf6e53f736325d3f63b3a4c90636c68216bc4065a72acbfebaa35f8814f4");
  assert.equal(new Date(Number(liveHook.deployTimestamp) * 1000).toISOString(), "2026-12-15T00:00:58.000Z");
  // The code on chain is the compiled hook's, with its constructor arguments (the immutables) left out of the comparison.
  assert.equal(liveHook.codeMatchesCompiledArtifactWithImmutablesMasked, true);
  assert.equal(liveHook.codeBytes, 8704);
  assert.deepEqual([liveHook.poolManager, liveHook.curve, liveHook.quoteAsset], [ELYSIUM_POOL_MANAGER, "0x56CbbcC863227Bbe6926AF4992Ff8Cf7a0bB6642", ELYSIUM_USDC]);
  const first = liveHook.firstPool;
  assert.deepEqual(adapterPoolKey({ hook: ELYSIUM_ADAPTER_HOOK, usdc: ELYSIUM_USDC, coin: first.coin }), first.key);
  assert.equal(adapterPoolId(first.key), first.poolId);
  assert.equal(first.initializeEventPoolId, first.poolId);
  assert.equal(first.dealOfPool, first.dealId);
  assert.notEqual(first.dealId, `0x${"00".repeat(32)}`);
  assert.equal(adapterPool({ hook: ELYSIUM_ADAPTER_HOOK, usdc: ELYSIUM_USDC, coin: first.coin }).coinIsCurrency0, true);
});

const wrapped = (reason: Hex, hook: Address = HOOK): Hex => encodeErrorResult({
  abi: v4CoreErrorsAbi, errorName: "WrappedError",
  // The shape the hook's own unit test expects (OxleyCurveAdapterHook.t.sol `_wrapped`): target = hook, selector = beforeSwap, details = HookCallFailed's selector.
  args: [hook, toFunctionSelector("beforeSwap(address,(address,address,uint24,int24,address),(bool,int256,uint160),bytes)"), reason, toFunctionSelector("HookCallFailed()")],
});
const executionFailed = (message: Hex): Hex => encodeErrorResult({ abi: universalRouterErrorsAbi, errorName: "ExecutionFailed", args: [0n, message] });
const curveError = (name: string, args?: readonly unknown[]): Hex => encodeErrorResult({ abi: adapterCurveErrorsAbi as unknown as Abi, errorName: name, args } as never);
const hookError = (name: string, args?: readonly unknown[]): Hex => encodeErrorResult({ abi: adapterHookAbi, errorName: name, args } as never);

test("the SDK still writes the very bytes the live Universal Router and hook accepted, and names the errors they returned", () => {
  const simulations = JSON.parse(readFileSync(new URL("./fixtures/uniswap-v4-live-simulations.json", import.meta.url), "utf8")) as {
    chainId: number; hook: Address; router: Address; quotedCoinsOutFor5Usdc: string; quotedUsdcOutFor1000Coins: string;
    results: { label: string; caller: Address; side: "buy" | "sell"; coin: Address; calldata: Hex; deadline: string; outcome: { ok: true } | { revert: Hex } }[];
  };
  assert.equal(simulations.chainId, 99901);
  assert.equal(simulations.hook, ELYSIUM_ADAPTER_HOOK);
  assert.equal(simulations.router, ELYSIUM_UNIVERSAL_ROUTER);
  // Per case: what the chain answered to an eth_call of the stored calldata, as the SDK names it. The calls ran at one block, from real wallets.
  const expected: Record<string, readonly [string | null, string, string[]]> = {
    "buy 5 USDC, minimum out = the curve's quoteBuy": [null, "", []],
    "buy 5 USDC, minimum out = the curve's quoteBuy + 1": ["V4TooLittleReceived", "router", []],
    "buy 5 USDC, minimum out = the largest uint128 (the error reports the output)": ["V4TooLittleReceived", "router", []],
    "buy 100 base units of USDC, under the curve's minimum buy": ["InvalidConfiguration", "curve", ["WrappedError"]],
    "buy 1 USDC of a coin with no pool": ["PoolNotInitialized", "pool-manager", []],
    "buy with a deadline already past": ["TransactionDeadlinePassed", "router", []],
    "sell 1000 coins paying first, minimum out = the curve's quoteSell": [null, "", []],
    "sell 1000 coins paying first, minimum out = the curve's quoteSell + 1": ["V4TooLittleReceived", "router", []],
    "sell 1000 coins paying first, minimum out = the largest uint128 (the error reports the output)": ["V4TooLittleReceived", "router", []],
  };
  assert.deepEqual(simulations.results.map((result) => result.label), Object.keys(expected));
  for (const result of simulations.results) {
    const [name, origin, wrappers] = expected[result.label]!;
    // The calldata decodes to a swap, and the SDK builds the same bytes from what it decodes to.
    const call = decodeFunctionData({ abi: universalRouterAbi, data: result.calldata });
    const [commands, inputs, deadline] = call.args as [Hex, Hex[], bigint];
    const swap = decodeAdapterSwap(ELYSIUM_USDC, commands, inputs);
    assert.equal(swap.side, result.side, result.label);
    assert.equal(swap.poolKey.hooks, ELYSIUM_ADAPTER_HOOK);
    assert.equal(deadline, BigInt(result.deadline));
    const rebuilt = buildAdapterSwap(swap.side, { hook: swap.poolKey.hooks, usdc: ELYSIUM_USDC, coin: result.coin, amountIn: swap.amountIn, minAmountOut: swap.minAmountOut, deadline });
    assert.equal(rebuilt.data, result.calldata, result.label);
    if ("ok" in result.outcome) assert.equal(name, null, result.label);
    else {
      const revert = decodeAdapterRevert(result.outcome.revert);
      assert.deepEqual([revert.name, revert.origin, revert.wrappedBy], [name, origin, wrappers], result.label);
    }
  }
  // The "+ 1" cases show the swap paid out exactly the curve's quote: the router reports the minimum asked and the amount received.
  const revertOf = (prefix: string) => (simulations.results.find((result) => result.label.startsWith(prefix))!.outcome as { revert: Hex }).revert;
  const MAX_UINT128 = (1n << 128n) - 1n;
  const [buyQuote, sellQuote] = [BigInt(simulations.quotedCoinsOutFor5Usdc), BigInt(simulations.quotedUsdcOutFor1000Coins)];
  assert.deepEqual(decodeAdapterRevert(revertOf("buy 5 USDC, minimum out = the curve's quoteBuy + 1")).args, [buyQuote + 1n, buyQuote]);
  assert.deepEqual(decodeAdapterRevert(revertOf("sell 1000 coins paying first, minimum out = the curve's quoteSell + 1")).args, [sellQuote + 1n, sellQuote]);
  // Asking for more than any swap can pay makes the router report what the swap would have paid: the way to read the output of a sell, or of a buy that is split.
  assert.deepEqual(decodeAdapterRevert(revertOf("buy 5 USDC, minimum out = the largest")).args, [MAX_UINT128, buyQuote]);
  assert.deepEqual(decodeAdapterRevert(revertOf("sell 1000 coins paying first, minimum out = the largest")).args, [MAX_UINT128, sellQuote]);
  assert.equal(adapterOutputFromProbeRevert(revertOf("buy 5 USDC, minimum out = the largest")), buyQuote);
  assert.equal(adapterOutputFromProbeRevert(revertOf("sell 1000 coins paying first, minimum out = the largest")), sellQuote);
  assert.equal(ADAPTER_PROBE_MIN_AMOUNT_OUT, MAX_UINT128);
  assert.equal(adapterOutputFromProbeRevert(revertOf("buy 100 base units")), null);
  assert.equal(adapterOutputFromProbeRevert("0x"), null);
  // The curve's refusal for a buy under its minimum is the curve's error inside the PoolManager's wrapper, with the hook as the wrapper's target.
  const underMinimum = decodeAdapterRevert(revertOf("buy 100 base units"));
  assert.equal(decodeErrorResult({ abi: v4CoreErrorsAbi, data: revertOf("buy 100 base units") }).args?.[0], ELYSIUM_ADAPTER_HOOK);
  assert.equal(underMinimum.selector, toFunctionSelector("InvalidConfiguration()"));
});

test("revert data is named through the Universal Router and PoolManager wrappers: hook errors, curve errors and the router's own", () => {
  const cases: [string, Hex, string, Exclude<ReturnType<typeof decodeAdapterRevert>["origin"], null>, readonly unknown[] | undefined][] = [
    ["SwapTooLarge", hookError("SwapTooLarge"), "SwapTooLarge", "hook", undefined],
    ["InputNotInPoolManager", hookError("InputNotInPoolManager", [COIN_BELOW, 10n, 4n]), "InputNotInPoolManager", "hook", [COIN_BELOW, 10n, 4n]],
    ["ExactOutputNotSupported", hookError("ExactOutputNotSupported"), "ExactOutputNotSupported", "hook", undefined],
    ["PriceLimitNotSupported", hookError("PriceLimitNotSupported"), "PriceLimitNotSupported", "hook", undefined],
    ["BuysPaused", curveError("BuysPaused"), "BuysPaused", "curve", undefined],
    ["TradeMoveLimit", curveError("TradeMoveLimit"), "TradeMoveLimit", "curve", undefined],
    ["QuoteDust", curveError("QuoteDust"), "QuoteDust", "curve", undefined],
    ["TradingNotOpen", curveError("TradingNotOpen", [`0x${"ab".repeat(32)}`, 99n]), "TradingNotOpen", "curve", [`0x${"ab".repeat(32)}`, 99n]],
    ["TermsNotAccepted", curveError("TermsNotAccepted", [HOOK, 2n, 1n]), "TermsNotAccepted", "curve", [HOOK, 2n, 1n]],
  ];
  for (const [label, reason, name, origin, args] of cases) {
    const bare = decodeAdapterRevert(reason);
    assert.deepEqual([bare.name, bare.origin, bare.wrappedBy, bare.args], [name, origin, [], args], label);
    const pool = decodeAdapterRevert(wrapped(reason));
    assert.deepEqual([pool.name, pool.origin, pool.wrappedBy, pool.args, pool.selector], [name, origin, ["WrappedError"], args, reason.slice(0, 10)], label);
    const router = decodeAdapterRevert(executionFailed(wrapped(reason)));
    assert.deepEqual([router.name, router.origin, router.wrappedBy, router.args], [name, origin, ["ExecutionFailed", "WrappedError"], args], label);
    const quoted = decodeAdapterRevert(encodeErrorResult({ abi: universalRouterErrorsAbi, errorName: "UnexpectedRevertBytes", args: [wrapped(reason)] }));
    assert.deepEqual([quoted.name, quoted.origin, quoted.wrappedBy, quoted.args], [name, origin, ["UnexpectedRevertBytes", "WrappedError"], args], label);
  }
  assert.equal(isAdapterSwapTooLarge(decodeAdapterRevert(executionFailed(wrapped(hookError("SwapTooLarge"))))), true);
  assert.equal(isAdapterSwapTooLarge(decodeAdapterRevert(wrapped(curveError("BuysPaused")))), false);
  // The router's own refusals, undecorated and inside ExecutionFailed.
  const tooLittle = encodeErrorResult({ abi: universalRouterErrorsAbi, errorName: "V4TooLittleReceived", args: [100n, 99n] });
  assert.deepEqual(decodeAdapterRevert(executionFailed(tooLittle)), { name: "V4TooLittleReceived", args: [100n, 99n], selector: tooLittle.slice(0, 10), origin: "router", wrappedBy: ["ExecutionFailed"] });
  assert.equal(decodeAdapterRevert(encodeErrorResult({ abi: universalRouterErrorsAbi, errorName: "TransactionDeadlinePassed" })).name, "TransactionDeadlinePassed");
  assert.equal(decodeAdapterRevert(encodeErrorResult({ abi: v4CoreErrorsAbi, errorName: "PoolNotInitialized" })).origin, "pool-manager");
});

test("revert data that is empty, unknown or a plain Solidity error is reported as it is and never throws", () => {
  assert.deepEqual(decodeAdapterRevert("0x"), { name: null, args: undefined, selector: null, origin: null, wrappedBy: [] });
  assert.deepEqual(decodeAdapterRevert("0xdeadbeef"), { name: null, args: undefined, selector: "0xdeadbeef", origin: null, wrappedBy: [] });
  assert.deepEqual(decodeAdapterRevert(executionFailed("0xdeadbeef")), { name: null, args: undefined, selector: "0xdeadbeef", origin: null, wrappedBy: ["ExecutionFailed"] });
  assert.deepEqual(decodeAdapterRevert("0x08c379a0"), { name: null, args: undefined, selector: "0x08c379a0", origin: null, wrappedBy: [] });
  const text = decodeAdapterRevert(`0x08c379a0${encodeAbiParameters([{ type: "string" }], ["nope"]).slice(2)}`);
  assert.deepEqual([text.name, text.origin, text.args], ["Error", "solidity", ["nope"]]);
  // A wrapper whose reason is empty (a hook that reverted with no data) stays a WrappedError.
  const bare = decodeAdapterRevert(wrapped("0x"));
  assert.deepEqual([bare.name, bare.origin, bare.wrappedBy], ["WrappedError", "pool-manager", []]);
  // Wrappers inside wrappers stop after four layers.
  let nested: Hex = hookError("SwapTooLarge");
  for (let layer = 0; layer < 6; layer++) nested = executionFailed(nested);
  assert.equal(decodeAdapterRevert(nested).name, null);
});
