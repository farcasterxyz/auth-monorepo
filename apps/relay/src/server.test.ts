import { RelayServer } from "./server";
import { handleError } from "./handlers";
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import fs from "fs";
import axios from "axios";
import { createPublicClient, http as viemHttp } from "viem";
import { optimism } from "viem/chains";
import { jest } from "@jest/globals";

let httpServer: RelayServer;
let httpServerAddress: string;

const http = axios.create({
  validateStatus: () => true,
});

function getFullUrl(path: string) {
  return `${httpServerAddress}${path}`;
}

beforeAll(async () => {
  httpServer = new RelayServer({
    // Test files run at the same time and clear their Redis database, so each file has its own.
    redisUrl: "redis://localhost:6379/2",
    ttl: 3600,
    corsOrigin: "*",
  });
  httpServerAddress = (await httpServer.start())._unsafeUnwrap();
});

afterAll(async () => {
  await httpServer.stop();
});

afterEach(async () => {
  await httpServer.channels.clear();
  jest.restoreAllMocks();
});

describe("relay server", () => {
  const channelParams = {
    siweUri: "https://example.com",
    domain: "example.com",
  };

  const signInMessage = (fidResources: string[]) =>
    [
      "example.com wants you to sign in with your Ethereum account:",
      "0x63C378DDC446DFf1d831B9B96F7d338FE6bd4231",
      "",
      "Farcaster Auth",
      "",
      "URI: https://example.com",
      "Version: 1",
      "Chain ID: 10",
      "Nonce: abcd1234",
      "Issued At: 2023-10-01T00:00:00.000Z",
      "Resources:",
      ...fidResources.map((resource) => `- ${resource}`),
    ].join("\n");

  const authenticateParams = {
    message: signInMessage(["farcaster://fid/1"]),
    signature:
      "0x9335c30585854d1bd7040dccfbb18bfecc9eba6ee18c55a3996ef0aca783fba832b13b05dc09beec99fc6477804113fd293c68c84ea350a11794cdc121c71fd51b",
    fid: 1,
    username: "alice",
    bio: "I'm a little teapot who didn't fill out my bio",
    displayName: "Alice Teapot",
    pfpUrl: "https://example.com/alice.png",
  };

  describe("cors", () => {
    test("allows cross-origin requests", async () => {
      const response = await http.get(getFullUrl("/healthcheck"), {
        headers: { Origin: "http://example.com" },
      });

      expect(response.status).toBe(200);
      expect(response.headers["access-control-allow-origin"]).toBe("*");
    });
  });

  describe("/healthcheck", () => {
    test("GET returns status", async () => {
      const response = await http.get(getFullUrl("/healthcheck"));

      expect(response.status).toBe(200);
      expect(response.data).toStrictEqual({ status: "OK" });
    });
  });

  describe("/v1/channel", () => {
    test("POST creates a channel", async () => {
      const response = await http.post(getFullUrl("/v1/channel"), channelParams);

      expect(response.status).toBe(201);
      const { channelToken, url, connectUri, nonce, ...rest } = response.data;
      expect(channelToken).toMatch(/[2-9A-HJ-NP-Z]{8}/);
      expect(url).toMatch("https://farcaster.xyz/~/siwf");
      expect(url).toBe(connectUri);
      expect(rest).toStrictEqual({});
    });

    test("creates a channel with extra SIWE parameters", async () => {
      const customNonce = "some-custom-nonce";
      const notBefore = "2023-01-01T00:00:00Z";
      const expirationTime = "2023-12-31T00:00:00Z";
      const requestId = "some-request-id";
      const redirectUrl = "http://some-redirect-url";
      let response = await http.post(getFullUrl("/v1/channel"), {
        ...channelParams,
        nonce: customNonce,
        notBefore,
        expirationTime,
        requestId,
        redirectUrl,
      });

      expect(response.status).toBe(201);
      const { channelToken, url, connectUri, nonce, ...rest } = response.data;
      // parse query params from URI
      const params = new URLSearchParams(url.split("?")[1]);
      expect(params.get("channelToken")).toBe(channelToken);
      expect(channelToken).toMatch(/[2-9A-HJ-NP-Z]{8}/);
      expect(nonce).toBe(customNonce);
      expect(url).toBe(connectUri);
      expect(rest).toStrictEqual({});

      response = await http.get(getFullUrl("/v1/channel/status"), {
        headers: { Authorization: `Bearer ${channelToken}` },
      });

      expect(response.data.acceptAuthAddress).toBe(true);

      const siweParams = response.data.signatureParams;

      expect(siweParams.siweUri).toBe(channelParams.siweUri);
      expect(siweParams.domain).toBe(channelParams.domain);
      expect(siweParams.nonce).toBe(customNonce);
      expect(siweParams.notBefore).toBe(notBefore);
      expect(siweParams.expirationTime).toBe(expirationTime);
      expect(siweParams.requestId).toBe(requestId);
      expect(siweParams.redirectUrl).toBe(redirectUrl);
    });

    test("validates extra SIWE parameters", async () => {
      const notBefore = "not a datetime";
      const response = await http.post(getFullUrl("/v1/channel"), {
        ...channelParams,
        notBefore,
      });

      expect(response.status).toBe(400);
      expect(response.data).toStrictEqual({
        error: "Validation error",
        message: 'body/notBefore must match format "date-time"',
      });
    });

    test("creates a channel with accepted auth method", async () => {
      let response = await http.post(getFullUrl("/v1/channel"), {
        ...channelParams,
        acceptAuthAddress: true,
      });

      expect(response.status).toBe(201);
      const { channelToken, url, connectUri, nonce, ...rest } = response.data;
      // parse query params from URI
      const params = new URLSearchParams(url.split("?")[1]);
      expect(params.get("channelToken")).toBe(channelToken);
      expect(channelToken).toMatch(/[2-9A-HJ-NP-Z]{8}/);
      expect(url).toBe(connectUri);
      expect(rest).toStrictEqual({});

      response = await http.get(getFullUrl("/v1/channel/status"), {
        headers: { Authorization: `Bearer ${channelToken}` },
      });

      const { acceptAuthAddress } = response.data;

      expect(acceptAuthAddress).toBe(true);
    });

    test("missing siweUri", async () => {
      const { siweUri, ...missingUri } = channelParams;
      const response = await http.post(getFullUrl("/v1/channel"), missingUri);

      expect(response.status).toBe(400);
      expect(response.data).toStrictEqual({
        error: "Validation error",
        message: "body must have required property 'siweUri'",
      });
    });

    test("invalid siweUri", async () => {
      const response = await http.post(getFullUrl("/v1/channel"), {
        ...channelParams,
        siweUri: "not-a-uri",
      });

      expect(response.status).toBe(400);
      expect(response.data).toStrictEqual({
        error: "Validation error",
        message: 'body/siweUri must match format "uri"',
      });
    });

    test("missing domain", async () => {
      const { domain, ...missingDomain } = channelParams;
      const response = await http.post(getFullUrl("/v1/channel"), missingDomain);

      expect(response.status).toBe(400);
      expect(response.data).toStrictEqual({
        error: "Validation error",
        message: "body must have required property 'domain'",
      });
    });

    test("invalid domain", async () => {
      const response = await http.post(getFullUrl("/v1/channel"), {
        ...channelParams,
        domain: "not a domain",
      });

      expect(response.status).toBe(400);
      expect(response.data).toStrictEqual({
        error: "Validation error",
        message: 'body/domain must match pattern "^[a-zA-Z0-9.-]+(:[0-9]+)?$"',
      });
    });

    test("domain with port", async () => {
      const response = await http.post(getFullUrl("/v1/channel"), {
        ...channelParams,
        domain: "localhost:3000",
      });

      expect(response.status).toBe(201);
    });

    test("restricted domain", async () => {
      const response = await http.post(getFullUrl("/v1/channel"), {
        ...channelParams,
        domain: "farcaster.xyz",
      });

      expect(response.status).toBe(400);
      expect(response.data).toStrictEqual({ error: "Domain not allowed" });
    });

    test("subdomain of restricted domain", async () => {
      const response = await http.post(getFullUrl("/v1/channel"), {
        ...channelParams,
        domain: "app.farcaster.xyz",
      });

      expect(response.status).toBe(400);
      expect(response.data).toStrictEqual({ error: "Domain not allowed" });
    });

    test.each(["Farcaster.xyz", "APP.FARCASTER.XYZ", "warpcast.com", "Client.Warpcast.com:443"])(
      "restricted domain %s",
      async (domain) => {
        const response = await http.post(getFullUrl("/v1/channel"), { ...channelParams, domain });

        expect(response.status).toBe(400);
        expect(response.data).toStrictEqual({ error: "Domain not allowed" });
      },
    );

    test("open channel error", async () => {
      jest.spyOn(httpServer.channels, "open").mockImplementation(() => {
        throw new Error("open error");
      });
      const response = await http.post(getFullUrl("/v1/channel"), channelParams);

      expect(response.status).toBe(500);
      expect(response.data).toStrictEqual({ error: "open error" });
    });

    test("update channel error", async () => {
      jest.spyOn(httpServer.channels, "update").mockImplementation(() => {
        throw new Error("update error");
      });
      const response = await http.post(getFullUrl("/v1/channel"), channelParams);

      expect(response.status).toBe(500);
      expect(response.data).toStrictEqual({ error: "update error" });
    });
  });

  describe("/v1/channel/authenticate", () => {
    let channelToken: string;

    beforeEach(async () => {
      const response = await http.post(getFullUrl("/v1/channel"), channelParams);
      channelToken = response.data.channelToken;
    });

    test("POST with no token", async () => {
      const response = await http.post(getFullUrl("/v1/channel/authenticate"), authenticateParams);
      expect(response.status).toBe(401);
    });

    test("POST with valid token", async () => {
      const response = await http.post(getFullUrl("/v1/channel/authenticate"), authenticateParams, {
        headers: {
          Authorization: `Bearer ${channelToken}`,
          "X-Farcaster-Auth-Relay-Key": "some-shared-secret",
        },
      });
      expect(response.status).toBe(201);
    });

    test("POST with invalid token", async () => {
      let response = await http.post(getFullUrl("/v1/channel/authenticate"), authenticateParams, {
        headers: {
          Authorization: "Bearer abc-123-def",
          "X-Farcaster-Auth-Relay-Key": "some-shared-secret",
        },
      });
      expect(response.status).toBe(401);
      response = await http.get(getFullUrl("/v1/channel/status"), {
        headers: { Authorization: `Bearer ${channelToken}` },
      });
      expect(response.data.state).toBe("pending");
    });

    test("POST with invalid key", async () => {
      const response = await http.post(getFullUrl("/v1/channel/authenticate"), authenticateParams, {
        headers: {
          Authorization: "Bearer abc-123-def",
          "X-Farcaster-Auth-Relay-Key": "invalid-shared-secret",
        },
      });
      expect(response.status).toBe(401);
    });

    test("missing body param", async () => {
      const { fid, ...missingFid } = authenticateParams;
      const response = await http.post(getFullUrl("/v1/channel/authenticate"), missingFid, {
        headers: { Authorization: `Bearer ${channelToken}` },
      });
      expect(response.status).toBe(400);
      expect(response.data).toStrictEqual({
        error: "Validation error",
        message: "body must have required property 'fid'",
      });
    });

    test("optional body param", async () => {
      const { username, ...missingUsername } = authenticateParams;
      const response = await http.post(getFullUrl("/v1/channel/authenticate"), missingUsername, {
        headers: {
          Authorization: `Bearer ${channelToken}`,
          "X-Farcaster-Auth-Relay-Key": "some-shared-secret",
        },
      });
      expect(response.status).toBe(201);
    });

    test("invalid username", async () => {
      const response = await http.post(
        getFullUrl("/v1/channel/authenticate"),
        { ...authenticateParams, username: "not a username" },
        { headers: { Authorization: `Bearer ${channelToken}` } },
      );
      expect(response.status).toBe(400);
      expect(response.data).toStrictEqual({
        error: "Validation error",
        message: 'body/username must match pattern "^[a-z0-9][a-z0-9-]{0,15}(\\.eth|\\.base\\.eth)?$"',
      });
    });

    test.each(["alice", "alice.eth", "alice.base.eth", "abcdefghijklmnop.base.eth"])(
      "accepts username %s",
      async (username) => {
        const response = await http.post(
          getFullUrl("/v1/channel/authenticate"),
          { ...authenticateParams, username },
          {
            headers: {
              Authorization: `Bearer ${channelToken}`,
              "X-Farcaster-Auth-Relay-Key": "some-shared-secret",
            },
          },
        );
        expect(response.status).toBe(201);
        expect(response.data.username).toBe(username);
      },
    );

    test.each(["!123", "alice.other.eth", "alice.base", "abcdefghijklmnopq.base.eth", "abcdefghijklmnopq.eth"])(
      "rejects username %s",
      async (username) => {
        const response = await http.post(
          getFullUrl("/v1/channel/authenticate"),
          { ...authenticateParams, username },
          { headers: { Authorization: `Bearer ${channelToken}` } },
        );
        expect(response.status).toBe(400);
        expect(response.data.error).toBe("Validation error");
      },
    );

    test("invalid signature", async () => {
      const response = await http.post(
        getFullUrl("/v1/channel/authenticate"),
        { ...authenticateParams, signature: "0x123" },
        { headers: { Authorization: `Bearer ${channelToken}` } },
      );
      expect(response.status).toBe(400);
      expect(response.data).toStrictEqual({
        error: "Validation error",
        message: 'body/signature must match pattern "^0x[a-fA-F0-9]{130}$"',
      });
    });

    test("fid differs from the fid in the signed message", async () => {
      let response = await http.post(
        getFullUrl("/v1/channel/authenticate"),
        { ...authenticateParams, message: signInMessage(["farcaster://fid/424242"]) },
        {
          headers: {
            Authorization: `Bearer ${channelToken}`,
            "X-Farcaster-Auth-Relay-Key": "some-shared-secret",
          },
        },
      );
      expect(response.status).toBe(400);
      expect(response.data).toStrictEqual({ error: "fid does not match signed message" });

      response = await http.get(getFullUrl("/v1/channel/status"), {
        headers: { Authorization: `Bearer ${channelToken}` },
      });
      expect(response.data.state).toBe("pending");
      expect(response.data.fid).toBeUndefined();
    });

    test("signed message without exactly one fid", async () => {
      for (const fidResources of [[], ["farcaster://fid/1", "farcaster://fid/2"]]) {
        const response = await http.post(
          getFullUrl("/v1/channel/authenticate"),
          { ...authenticateParams, message: signInMessage(fidResources) },
          {
            headers: {
              Authorization: `Bearer ${channelToken}`,
              "X-Farcaster-Auth-Relay-Key": "some-shared-secret",
            },
          },
        );
        expect(response.status).toBe(400);
        expect(response.data).toStrictEqual({ error: "fid does not match signed message" });
      }
    });

    test("invalid pfpUrl", async () => {
      const response = await http.post(
        getFullUrl("/v1/channel/authenticate"),
        { ...authenticateParams, pfpUrl: "not a URL" },
        { headers: { Authorization: `Bearer ${channelToken}` } },
      );
      expect(response.status).toBe(400);
      expect(response.data).toStrictEqual({
        error: "Validation error",
        message: 'body/pfpUrl must match format "uri"',
      });
    });

    test("invalid authMethod", async () => {
      const response = await http.post(
        getFullUrl("/v1/channel/authenticate"),
        { ...authenticateParams, authMethod: "invalid" },
        { headers: { Authorization: `Bearer ${channelToken}` } },
      );
      expect(response.status).toBe(400);
      expect(response.data).toStrictEqual({
        error: "Validation error",
        message: "body/authMethod must be equal to one of the allowed values",
      });
    });

    test("read channel error", async () => {
      jest.spyOn(httpServer.channels, "read").mockImplementation(() => {
        throw new Error("read error");
      });
      const response = await http.post(getFullUrl("/v1/channel/authenticate"), authenticateParams, {
        headers: {
          Authorization: `Bearer ${channelToken}`,
          "X-Farcaster-Auth-Relay-Key": "some-shared-secret",
        },
      });
      expect(response.status).toBe(500);
      expect(response.data).toStrictEqual({ error: "read error" });
    });

    test("update channel error", async () => {
      jest.spyOn(httpServer.channels, "update").mockImplementation(() => {
        throw new Error("update error");
      });
      const response = await http.post(getFullUrl("/v1/channel/authenticate"), authenticateParams, {
        headers: {
          Authorization: `Bearer ${channelToken}`,
          "X-Farcaster-Auth-Relay-Key": "some-shared-secret",
        },
      });
      expect(response.status).toBe(500);
      expect(response.data).toStrictEqual({ error: "update error" });
    });

    test("custody lookup error is logged, and the RPC key is in neither the log nor the reply", async () => {
      const key = "fakeAlchemyKey1234567";
      const transport = viemHttp(`https://opt-mainnet.g.alchemy.com/v2/${key}`);
      const addresses = httpServer.addresses as unknown as { publicClient: unknown };
      jest.replaceProperty(addresses, "publicClient", createPublicClient({ chain: optimism, transport }));
      jest.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}", { status: 401 }));
      const write = jest.spyOn(fs, "write");
      const response = await http.post(getFullUrl("/v1/channel/authenticate"), authenticateParams, {
        headers: {
          Authorization: `Bearer ${channelToken}`,
          "X-Farcaster-Auth-Relay-Key": "some-shared-secret",
        },
      });
      expect(response.status).toBe(500);
      expect(response.data).toStrictEqual({ error: "Failed to read custody address" });

      const line = write.mock.calls
        .map(([, data]) => String(data))
        .find((data) => data.includes("Address lookup failed"));
      expect(line).toContain("Status: 401");
      expect(line).toContain("https://opt-mainnet.g.alchemy.com/v2/redacted");
      expect(line).not.toContain(key);
    });

    test("expired channel", async () => {
      await httpServer.channels.close(channelToken);
      const response = await http.post(getFullUrl("/v1/channel/authenticate"), authenticateParams, {
        headers: { Authorization: `Bearer ${channelToken}` },
      });
      expect(response.status).toBe(401);
    });
  });

  describe("/v1/channel/status", () => {
    let channelToken: string;

    beforeEach(async () => {
      const response = await http.post(getFullUrl("/v1/channel"), channelParams);
      channelToken = response.data.channelToken;
    });

    test("GET with no token", async () => {
      const response = await http.get(getFullUrl("/v1/channel/status"));
      expect(response.status).toBe(401);
    });

    test("GET with valid token", async () => {
      const response = await http.get(getFullUrl("/v1/channel/status"), {
        headers: { Authorization: `Bearer ${channelToken}` },
      });
      expect(response.status).toBe(202);

      const { state, nonce, ...rest } = response.data;
      expect(state).toBe("pending");
      expect(nonce).toMatch(/[a-zA-Z0-9]{16}/);
      expect(rest).toStrictEqual({
        acceptAuthAddress: true,
        signatureParams: {
          nonce,
          domain: "example.com",
          siweUri: "https://example.com",
        },
        metadata: {
          ip: "127.0.0.1",
          userAgent: `axios/${axios.VERSION}`,
        },
      });
    });

    test("GET with invalid token", async () => {
      const response = await http.get(getFullUrl("/v1/channel/status"), {
        headers: { Authorization: "Bearer abc-123-def" },
      });
      expect(response.status).toBe(401);
    });

    test("read channel error", async () => {
      jest.spyOn(httpServer.channels, "read").mockImplementation(() => {
        throw new Error("read error");
      });
      const response = await http.get(getFullUrl("/v1/channel/status"), {
        headers: { Authorization: `Bearer ${channelToken}` },
      });
      expect(response.status).toBe(500);
      expect(response.data).toStrictEqual({ error: "read error" });
    });

    test("close channel error", async () => {
      jest.spyOn(httpServer.channels, "close").mockImplementation(() => {
        throw new Error("close error");
      });
      await http.post(getFullUrl("/v1/channel/authenticate"), authenticateParams, {
        headers: {
          Authorization: `Bearer ${channelToken}`,
          "X-Farcaster-Auth-Relay-Key": "some-shared-secret",
        },
      });
      const response = await http.get(getFullUrl("/v1/channel/status"), {
        headers: { Authorization: `Bearer ${channelToken}` },
      });
      expect(response.status).toBe(500);
      expect(response.data).toStrictEqual({ error: "close error" });
    });
  });

  describe("error logging", () => {
    test("does not log the request", async () => {
      const error = jest.fn();
      const reply = { code: jest.fn().mockReturnThis(), send: jest.fn() };
      const request = {
        log: { error },
        channelToken: "ABCD2345",
        headers: {
          authorization: "Bearer ABCD2345",
          "x-farcaster-auth-relay-key": "some-shared-secret",
        },
      };

      await handleError(
        new Error("read error") as FastifyError,
        request as unknown as FastifyRequest,
        reply as unknown as FastifyReply,
      );

      expect(reply.code).toHaveBeenCalledWith(500);
      expect(error).toHaveBeenCalledTimes(1);
      const logged = JSON.stringify(error.mock.calls[0]);
      expect(logged).toContain("read error");
      expect(logged).not.toContain("some-shared-secret");
      expect(logged).not.toContain("ABCD2345");
    });
  });

  describe("e2e", () => {
    test("end to end channel flow", async () => {
      const nonce = "some-custom-nonce";
      let response = await http.post(getFullUrl("/v1/channel"), {
        ...channelParams,
        nonce,
      });
      expect(response.status).toBe(201);

      const channelToken = response.data.channelToken;
      const authHeaders = {
        headers: { Authorization: `Bearer ${channelToken}` },
      };

      response = await http.get(getFullUrl("/v1/channel/status"), authHeaders);
      expect(response.status).toBe(202);
      expect(response.data.state).toBe("pending");

      response = await http.post(getFullUrl("/v1/channel/authenticate"), authenticateParams, {
        headers: {
          Authorization: `Bearer ${channelToken}`,
          "X-Farcaster-Auth-Relay-Key": "some-shared-secret",
        },
      });
      expect(response.status).toBe(201);

      response = await http.get(getFullUrl("/v1/channel/status"), authHeaders);
      expect(response.status).toBe(200);
      expect(response.data.state).toBe("completed");
      expect(response.data.message).toBe(authenticateParams.message);
      expect(response.data.signature).toBe(authenticateParams.signature);
      expect(response.data.nonce).toBe(nonce);

      response = await http.get(getFullUrl("/v1/channel/status"), authHeaders);
      expect(response.status).toBe(401);
    });
  });
});
