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
      `tried https://opt-mainnet.g.alchemy.com/v2/${key},https://some-endpoint.optimism.quiknode.pro/${token} and https://mainnet.optimism.io/v2/something?a=1`;
    expect(maskRpcKeysInText(text(`${KEY}?a=1`, TOKEN))).toBe(text("redacted", "redacted"));
  });
});

describe("the configured RPC URL", () => {
  const withRpcUrl = (rpcUrl: string) => {
    let redactUrl!: typeof import("./redactUrl");
    jest.isolateModules(() => {
      jest.doMock("./env", () => ({ OPTIMISM_RPC_URL: rpcUrl }));
      redactUrl = require("./redactUrl");
    });
    jest.dontMock("./env");
    return redactUrl;
  };

  test.each([
    "https://rpc.example/v3/fakeKey",
    "https://rpc.example/fakeKey/",
    "https://rpc.example/?apikey=fakeKey",
    "https://rpc.example/?apikey=fake,Key",
    "https://user:fakeKey@rpc.example",
    "https://user:fake,Key@rpc.example/v3",
  ])("is masked for any provider: %s", (rpcUrl) => {
    const { maskRpcKey, maskRpcKeysInText } = withRpcUrl(rpcUrl);
    expect(maskRpcKey(rpcUrl)).toBe("https://rpc.example/redacted");
    expect(maskRpcKeysInText(`URL: ${rpcUrl}\\nRequest body: {}`)).toBe(
      "URL: https://rpc.example/redacted\\nRequest body: {}",
    );
    expect(maskRpcKey("https://other.example/v3/something")).toBeUndefined();
  });

  test("is masked up to its host for Alchemy too", () => {
    const rpcUrl = `https://opt-mainnet.g.alchemy.com/v2/${KEY}/fakeKey`;
    expect(withRpcUrl(rpcUrl).maskRpcKey(rpcUrl)).toBe("https://opt-mainnet.g.alchemy.com/redacted");
  });

  test("is masked in a text without its https://", () => {
    const { maskRpcKeysInText } = withRpcUrl("rpc.example/v3/fakeKey");
    expect(maskRpcKeysInText("Failed to parse URL from rpc.example/v3/fakeKey")).toBe(
      "Failed to parse URL from redacted",
    );
  });

  test.each(["https://mainnet.optimism.io", "https://mainnet.optimism.io/", "not a url"])(
    "has nothing to mask in %s",
    (rpcUrl) => {
      expect(withRpcUrl(rpcUrl).maskRpcKey(rpcUrl)).toBeUndefined();
    },
  );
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
