import { LOG_LEVEL } from "./env";
import { maskRpcKeysInText } from "./redactUrl";

export const logger = {
  level: LOG_LEVEL,
  redact: [
    "req.headers.authorization",
    'req.headers["x-farcaster-auth-relay-key"]',
    'req.headers["x-farcaster-connect-auth-key"]',
  ],
  hooks: {
    // viem puts the RPC URL, which can hold an API key, in its error messages.
    streamWrite: maskRpcKeysInText,
  },
};

export default logger;
