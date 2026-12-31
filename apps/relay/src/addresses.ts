import axios, { type AxiosInstance } from "axios";
import { ResultAsync, err, ok } from "neverthrow";
import { createPublicClient, http } from "viem";
import type { PublicClient, HttpTransport, Hex } from "viem";
import { optimism } from "viem/chains";
import { ID_REGISTRY_ADDRESS, idRegistryABI } from "@farcaster/hub-nodejs";

import { type RelayAsyncResult, RelayError } from "./errors";
import { HUB_URL, HUB_FALLBACK_URL, OPTIMISM_RPC_URL } from "./env";

interface VerificationAddAddressBody {
  address: string;
}

interface ArbitraryVerificationMessageData {
  verificationAddEthAddressBody: never;
  verificationAddAddressBody: VerificationAddAddressBody;
}

interface EthVerificationMessageData {
  verificationAddEthAddressBody: VerificationAddAddressBody;
  verificationAddAddressBody: never;
}

type VerificationMessageData = ArbitraryVerificationMessageData | EthVerificationMessageData;

interface VerificationMessage {
  data: VerificationMessageData;
}

interface VerificationsAPIResponse {
  messages: VerificationMessage[];
}

export class AddressService {
  private http: AxiosInstance;
  private publicClient: PublicClient<HttpTransport, typeof optimism>;

  constructor() {
    this.http = axios.create();
    this.publicClient = createPublicClient({
      chain: optimism,
      transport: http(OPTIMISM_RPC_URL),
    });
  }

  async getAddresses(fid?: number): RelayAsyncResult<{ custody: Hex; verifications: string[] }> {
    const custody = await this.custody(fid);
    if (custody.isErr()) {
      return err(custody.error);
    }
    const verifications = await this.verifications(fid);
    if (verifications.isErr()) {
      return err(verifications.error);
    }
    return ok({
      custody: custody.value,
      verifications: verifications.value,
    });
  }

  async custody(fid?: number): RelayAsyncResult<Hex> {
    return ResultAsync.fromPromise(
      this.publicClient.readContract({
        address: ID_REGISTRY_ADDRESS,
        abi: idRegistryABI,
        functionName: "custodyOf",
        args: [BigInt(fid ?? 0)],
      }),
      (error) => {
        // The reply carries this message, and viem puts the RPC URL, which can hold an API key, in its own message.
        return new RelayError("unknown", { message: "Failed to read custody address", cause: error as Error });
      },
    );
  }

  async verifications(fid?: number): RelayAsyncResult<string[]> {
    const url = `${HUB_URL}/v1/verificationsByFid?fid=${fid}`;
    const fallbackUrl = `${HUB_FALLBACK_URL}/v1/verificationsByFid?fid=${fid}`;

    return ResultAsync.fromPromise(this.http.get<VerificationsAPIResponse>(url, { timeout: 5000 }), (error) => {
      return new RelayError("unknown", error as Error);
    })
      .orElse(() => {
        return ResultAsync.fromPromise(
          this.http.get<VerificationsAPIResponse>(fallbackUrl, {
            timeout: 5000,
          }),
          (error) => {
            return new RelayError("unknown", error as Error);
          },
        );
      })
      .andThen((res) => {
        return ok(
          res.data.messages.map((message) => {
            return (
              message.data?.verificationAddAddressBody?.address || message.data?.verificationAddEthAddressBody?.address
            );
          }),
        );
      });
  }
}
