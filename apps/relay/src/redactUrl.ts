import { OPTIMISM_RPC_URL } from "./env";

// The part of the path before the key, for the RPC providers that take their API key in the URL path.
const BEFORE_KEY = [
  // /v2/<key>, /nft/v3/<key>/..., /data/v1/<key>/...
  { host: ".alchemy.com", path: /^((?:\/[a-z]+)?\/v\d+\/)[^/]+/ },
  // /<key>/...
  { host: ".quiknode.pro", path: /^(\/)[^/]+/ },
];

// The configured RPC can be any provider, so its key can be anywhere after the host or in the login. A URL with only a
// host, such as the default public RPC, holds no key.
const rpcUrl = URL.canParse(OPTIMISM_RPC_URL) ? new URL(OPTIMISM_RPC_URL) : undefined;
const rpcHost = rpcUrl && rpcUrl.href !== `${rpcUrl.origin}/` ? rpcUrl.host : undefined;

/**
 * Returns the URL with the RPC provider key masked and without its query, or undefined if the URL holds no such key.
 */
export function maskRpcKey(rawUrl: string): string | undefined {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (url.host === rpcHost) {
    return `${url.protocol}//${url.host}/redacted`;
  }
  const rule = BEFORE_KEY.find(({ host, path }) => url.hostname.endsWith(host) && path.test(url.pathname));
  return rule && `${url.protocol}//${url.host}${url.pathname.replace(rule.path, "$1redacted")}`;
}

const maskedRpcUrl = rpcUrl ? maskRpcKey(OPTIMISM_RPC_URL) : "redacted";

// A URL inside a longer text.
const URL_IN_TEXT = /https?:\/\/[^\s"'`\\,;<>()]+/gi;

/**
 * Masks the RPC provider key in each URL in a text, such as a log line. The rest of the text stays the same.
 */
export function maskRpcKeysInText(text: string): string {
  // viem prints the configured URL as it is, and a key in it can hold a character that ends a URL in the text.
  const masked = maskedRpcUrl ? text.replaceAll(OPTIMISM_RPC_URL, maskedRpcUrl) : text;
  return masked.replace(URL_IN_TEXT, (url) => maskRpcKey(url) ?? url);
}
