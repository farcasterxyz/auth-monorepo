import { useCallback, useEffect, useRef, useState } from "react";
import { AuthClientError } from "@farcaster/auth-client";
import useAppClient from "./useAppClient";

export interface UseVerifySignInMessageArgs {
  nonce?: string;
  domain?: string;
  message?: string;
  signature?: `0x${string}`;
  /**
   * When set, verification fails unless the signed message names this fid. Pass null when a fid
   * was expected but is missing, so that verification fails.
   */
  fid?: number | null;
  onSuccess?: (statusData: UseVerifySignInMessageData) => void;
  onError?: (error?: AuthClientError) => void;
}

export interface UseVerifySignInMessageData {
  message?: string;
  signature?: `0x${string}`;
  validSignature: boolean;
}

export function useVerifySignInMessage({
  nonce,
  domain,
  message,
  signature,
  fid,
  onSuccess,
  onError,
}: UseVerifySignInMessageArgs) {
  const appClient = useAppClient();

  const [validSignature, setValidSignature] = useState<boolean>(false);
  const [isSuccess, setIsSuccess] = useState<boolean>(false);
  const [isError, setIsError] = useState<boolean>(false);
  const [error, setError] = useState<AuthClientError>();
  const latestInputs = useRef<unknown[]>([]);

  const resetState = useCallback(async () => {
    setIsError(false);
    setIsSuccess(false);
    setValidSignature(false);
    setError(undefined);
  }, []);

  const verifySignInMessage = useCallback(async () => {
    if (appClient && nonce && domain && message && signature) {
      const inputs = [appClient, nonce, domain, message, signature, fid];
      latestInputs.current = inputs;
      const {
        success,
        fid: verifiedFid,
        isError: isVerifyError,
        error: verifyError,
      } = await appClient.verifySignInMessage({
        nonce,
        domain,
        message,
        signature,
      });
      // Drop the result if a check with other inputs started while this one was pending. New
      // callbacks alone don't count, so callers can pass inline functions.
      if (latestInputs.current.some((input, i) => input !== inputs[i])) return;
      if (isVerifyError) {
        setIsError(true);
        setError(verifyError);
        onError?.(verifyError);
      } else if (fid !== undefined && fid !== verifiedFid) {
        const fidError = new AuthClientError("unauthorized", "Invalid fid");
        setIsError(true);
        setError(fidError);
        onError?.(fidError);
      } else {
        setValidSignature(success);
        setIsSuccess(true);
        onSuccess?.({ message, signature, validSignature: success });
      }
    }
  }, [appClient, nonce, domain, message, signature, fid, onSuccess, onError]);

  useEffect(() => {
    resetState();
    if (nonce && domain && message && signature) {
      verifySignInMessage();
    }
  }, [nonce, domain, message, signature, verifySignInMessage, resetState]);

  return {
    isSuccess,
    isError,
    error,
    data: { message, signature, validSignature },
  };
}

export default useVerifySignInMessage;
