import tracer from "dd-trace";
import { ENVIRONMENT, SERVICE } from "./env";
import { maskRpcKey } from "./redactUrl";

tracer.init({
  env: ENVIRONMENT,
  // Service name that appears in the Datadog UI
  service: SERVICE,
  // Include trace ID in log messages
  logInjection: ENVIRONMENT !== "test",
  // Collect metrics on NodeJS CPU, memory, heap, event loop delay, GC events, etc.
  // See https://docs.datadoghq.com/tracing/runtime_metrics/nodejs#data-collected
  // for a list of statsd metrics.
  runtimeMetrics: ENVIRONMENT !== "test",
  // Log configuration on startup
  startupLogs: ENVIRONMENT === "prod",
});

tracer.use("fastify", {
  enabled: true,
  service: SERVICE,
  blocklist: ["/healthcheck"],
});

tracer.use("ioredis", {
  enabled: true,
  service: SERVICE,
});

tracer.use("redis", {
  enabled: true,
  service: SERVICE,
});

// dd-trace records the path of each outgoing request, and RPC providers take their API key in the path. viem calls the
// provider with fetch. dd-trace has a separate integration for http and fetch, so both need this hook.
const clientHooks = {
  request: (span?: tracer.Span, req?: { url?: string; protocol?: string; host?: string; path?: string }) => {
    // http passes a ClientRequest, fetch passes a Request.
    const url = req?.url ?? `${req?.protocol}//${req?.host}${req?.path}`;
    const maskedUrl = maskRpcKey(url);
    if (maskedUrl) {
      span?.setTag("http.url", maskedUrl);
    }
  },
};

tracer.use("http", {
  enabled: true,
  service: SERVICE,
  client: { hooks: clientHooks },
});

tracer.use("fetch", {
  enabled: true,
  service: SERVICE,
  hooks: clientHooks,
});

tracer.use("http2", {
  enabled: true,
  service: SERVICE,
});

tracer.use("net", {
  enabled: true,
  service: SERVICE,
});

export default tracer;
