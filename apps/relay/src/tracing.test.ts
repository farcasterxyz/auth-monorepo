import { beforeAll, describe, expect, jest, test } from "@jest/globals";
import { maskRpcKey, maskRpcKeysInText } from "./redactUrl";

const KEY = "fakeAlchemyKey1234567";
const TOKEN = "f0".repeat(20);

describe("maskRpcKey", () => {
  test.each([
    [`https://opt-mainnet.g.alchemy.com/v2/${KEY}`, "https://opt-mainnet.g.alchemy.com/v2/redacted"],
    [`https://opt-mainnet.g.alchemy.com/v2/${KEY}?a=1`, "https://opt-mainnet.g.alchemy.com/v2/redacted"],
    [
      `https://opt-mainnet.g.alchemy.com/nft/v3/${KEY}/getNFTsForOwner`,
      "https://opt-mainnet.g.alchemy.com/nft/v3/redacted/getNFTsForOwner",
    ],
    [`https://some-endpoint.optimism.quiknode.pro/${TOKEN}/`, "https://some-endpoint.optimism.quiknode.pro/redacted/"],
  ])("masks the key in %s", (url, expected) => {
    expect(maskRpcKey(url)).toBe(expected);
  });

  test.each([
    "https://opt-mainnet.g.alchemy.com/v2",
    "https://some-endpoint.optimism.quiknode.pro/",
    "https://mainnet.optimism.io/v2/something",
    "https://notalchemy.com/v2/something",
    "https://snap.farcaster.xyz:3381/v1/verificationsByFid?fid=1",
    "not a url",
  ])("has nothing to mask in %s", (url) => {
    expect(maskRpcKey(url)).toBeUndefined();
  });
});

describe("maskRpcKeysInText", () => {
  test("masks each key and keeps the rest of the text", () => {
    const text = (key: string, token: string) =>
      `tried https://opt-mainnet.g.alchemy.com/v2/${key}?a=1,https://some-endpoint.optimism.quiknode.pro/${token} and https://mainnet.optimism.io/v2/something`;
    expect(maskRpcKeysInText(text(KEY, TOKEN))).toBe(text("redacted", "redacted"));
  });
});

describe("tracing", () => {
  type Hooks = { request: (span: unknown, req: unknown) => void };
  const use = jest.fn<(name: string, config: { hooks?: Hooks; client?: { hooks?: Hooks } }) => void>();

  beforeAll(() => {
    jest.doMock("dd-trace", () => ({ __esModule: true, default: { init: jest.fn(), use } }));
    require("./tracing");
  });

  const hookOf = (name: string) => {
    const config = use.mock.calls.find((call) => call[0] === name)?.[1];
    const hooks = config?.client?.hooks ?? config?.hooks;
    if (!hooks) {
      throw new Error(`no hooks for ${name}`);
    }
    return hooks.request;
  };

  // The shapes that dd-trace passes: a ClientRequest from http and a Request from fetch.
  const requestTo = {
    http: (host: string, path: string) => ({ protocol: "https:", host, path }),
    fetch: (host: string, path: string) => new Request(`https://${host}${path}`),
  };

  test.each(["http", "fetch"] as const)("masks the key on %s spans", (name) => {
    const span = { setTag: jest.fn() };
    hookOf(name)(span, requestTo[name]("opt-mainnet.g.alchemy.com", `/v2/${KEY}`));
    expect(span.setTag.mock.calls).toEqual([["http.url", "https://opt-mainnet.g.alchemy.com/v2/redacted"]]);
  });

  test.each(["http", "fetch"] as const)("leaves other %s spans alone", (name) => {
    const span = { setTag: jest.fn() };
    hookOf(name)(span, requestTo[name]("mainnet.optimism.io", "/"));
    hookOf(name)(span, undefined);
    expect(span.setTag).not.toHaveBeenCalled();
  });
});
