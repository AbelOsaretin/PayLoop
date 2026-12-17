import { describe, it, expect } from "vitest";
import { resolveNetworkProfile, NETWORK_PROFILES } from "./network-profiles";

describe("resolveNetworkProfile", () => {
  it("defaults to testnet when unset", () => {
    const res = resolveNetworkProfile({});
    expect(res.errors).toEqual([]);
    expect(res.profile).toEqual(NETWORK_PROFILES.testnet);
  });

  it("rejects unknown network profile names", () => {
    const res = resolveNetworkProfile({ NEXT_PUBLIC_NETWORK_PROFILE: "staging" });
    expect(res.profile).toBeUndefined();
    expect(res.errors[0]).toContain("Invalid NEXT_PUBLIC_NETWORK_PROFILE");
  });

  it("requires explicit confirmation for mainnet", () => {
    const unconfirmed = resolveNetworkProfile({ NEXT_PUBLIC_NETWORK_PROFILE: "mainnet" });
    expect(unconfirmed.errors.length).toBe(1);

    const confirmed = resolveNetworkProfile({
      NEXT_PUBLIC_NETWORK_PROFILE: "mainnet",
      NEXT_PUBLIC_CONFIRM_MAINNET: "true",
    });
    expect(confirmed.errors).toEqual([]);
    expect(confirmed.profile?.networkPassphrase).toBe(
      NETWORK_PROFILES.mainnet.networkPassphrase
    );
  });

  it("allows explicit RPC and Horizon URL overrides", () => {
    const res = resolveNetworkProfile({
      NEXT_PUBLIC_NETWORK_PROFILE: "local",
      NEXT_PUBLIC_RPC_URL: "http://127.0.0.1:8000/rpc",
    });
    expect(res.errors).toEqual([]);
    expect(res.profile?.rpcUrl).toBe("http://127.0.0.1:8000/rpc");
    expect(res.profile?.horizonUrl).toBe(NETWORK_PROFILES.local.horizonUrl);
  });
});
