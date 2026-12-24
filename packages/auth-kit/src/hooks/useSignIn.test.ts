import type { StatusAPIResponse } from "@farcaster/auth-client";
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";

import useAuthKitContext from "./useAuthKitContext";
import { useSignIn } from "./useSignIn";

jest.mock("./useAuthKitContext", () => ({
  __esModule: true,
  default: jest.fn(),
  useAuthKitContext: jest.fn(),
}));

const SIGNED_FID = 1;

const completedStatus: StatusAPIResponse = {
  state: "completed",
  nonce: "abcd1234",
  url: "https://farcaster.xyz/~/siwf?channelToken=token",
  message: "signed message",
  signature: "0x01",
  fid: SIGNED_FID,
  username: "alice",
  signatureParams: { siweUri: "https://example.com", domain: "example.com" },
  acceptAuthAddress: true,
  metadata: { ip: "127.0.0.1", userAgent: "test" },
};

async function signInWith(status: StatusAPIResponse) {
  const onSignIn = jest.fn();
  const onSuccess = jest.fn();
  const onError = jest.fn();
  const context = {
    appClient: {
      createChannel: async () => ({
        data: { channelToken: "token", url: status.url, nonce: status.nonce },
        isError: false,
      }),
      watchStatus: async () => ({ data: status, isError: false }),
      verifySignInMessage: async () => ({ success: true, fid: SIGNED_FID, isError: false }),
    },
    config: { domain: "example.com", siweUri: "https://example.com" },
    onSignIn,
    onSignOut: jest.fn(),
  };
  const { useAuthKitContext: namedUseAuthKitContext } = jest.requireMock("./useAuthKitContext");
  jest.mocked(useAuthKitContext).mockReturnValue(context as never);
  namedUseAuthKitContext.mockReturnValue(context);

  let hook!: ReturnType<typeof useSignIn>;
  const TestApp = () => {
    hook = useSignIn({ onSuccess, onError });
    return null;
  };

  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(createElement(TestApp));
  });
  await act(async () => hook.connect());
  await act(async () => hook.signIn());
  const { isSuccess, isError, error, validSignature } = hook;
  await act(async () => renderer.unmount());

  return { isSuccess, isError, error, validSignature, onSignIn, onSuccess, onError };
}

describe("useSignIn", () => {
  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  test("signs in when the relay fid matches the signed message", async () => {
    const result = await signInWith(completedStatus);

    expect(result.isSuccess).toBe(true);
    expect(result.isError).toBe(false);
    expect(result.onSignIn).toHaveBeenCalledWith(completedStatus);
    expect(result.onSuccess).toHaveBeenCalledWith(completedStatus);
    expect(result.onError).not.toHaveBeenCalled();
  });

  test.each([
    ["does not match the signed message", { ...completedStatus, fid: 2 }],
    ["is missing", { ...completedStatus, fid: undefined }],
  ])("fails when the relay fid %s", async (_, status) => {
    const result = await signInWith(status);

    expect(result.isSuccess).toBe(false);
    expect(result.validSignature).toBe(false);
    expect(result.isError).toBe(true);
    expect(result.error?.message).toBe("Invalid fid");
    expect(result.onError).toHaveBeenCalledTimes(1);
    expect(result.onSignIn).not.toHaveBeenCalled();
    expect(result.onSuccess).not.toHaveBeenCalled();
  });
});
