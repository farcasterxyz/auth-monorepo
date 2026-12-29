// The part of the path before the key, for the RPC providers that take their API key in the URL path.
const BEFORE_KEY = [
  // /v2/<key>, /nft/v3/<key>/..., /data/v1/<key>/...
  { host: ".alchemy.com", path: /^((?:\/[a-z]+)?\/v\d+\/)[^/]+/ },
  // /<key>/...
  { host: ".quiknode.pro", path: /^(\/)[^/]+/ },
];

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
  const rule = BEFORE_KEY.find(({ host, path }) => url.hostname.endsWith(host) && path.test(url.pathname));
  if (!rule) {
    return undefined;
  }
  return `${url.protocol}//${url.host}${url.pathname.replace(rule.path, "$1redacted")}`;
}
