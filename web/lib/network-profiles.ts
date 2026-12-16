export type NetworkProfileName = "testnet" | "local" | "mainnet";

export interface NetworkProfile {
  name: NetworkProfileName;
  rpcUrl: string;
  horizonUrl: string;
  networkPassphrase: string;
}

export const NETWORK_PROFILES: Record<NetworkProfileName, NetworkProfile> = {
  testnet: {
    name: "testnet",
    rpcUrl: "https://soroban-testnet.stellar.org",
    horizonUrl: "https://horizon-testnet.stellar.org",
    networkPassphrase: "Test SDF Network ; September 2015",
  },
  local: {
    name: "local",
    rpcUrl: "http://localhost:8000/soroban/rpc",
    horizonUrl: "http://localhost:8000",
    networkPassphrase: "Standalone Network ; February 2017",
  },
  mainnet: {
    name: "mainnet",
    rpcUrl: "https://mainnet.sorobanrpc.com",
    horizonUrl: "https://horizon.stellar.org",
    networkPassphrase: "Public Global Stellar Network ; September 2015",
  },
};

export interface NetworkProfileEnv {
  NEXT_PUBLIC_NETWORK_PROFILE?: string;
  NEXT_PUBLIC_CONFIRM_MAINNET?: string;
  NEXT_PUBLIC_RPC_URL?: string;
  NEXT_PUBLIC_HORIZON_URL?: string;
}

export function resolveNetworkProfile(env: NetworkProfileEnv): {
  profile?: NetworkProfile;
  errors: string[];
} {
  const rawProfile = (env.NEXT_PUBLIC_NETWORK_PROFILE ?? "testnet").trim().toLowerCase();
  if (rawProfile !== "testnet" && rawProfile !== "local" && rawProfile !== "mainnet") {
    return {
      errors: [
        `Invalid NEXT_PUBLIC_NETWORK_PROFILE="${rawProfile}". Expected "testnet", "local", or "mainnet".`,
      ],
    };
  }

  if (rawProfile === "mainnet" && env.NEXT_PUBLIC_CONFIRM_MAINNET !== "true") {
    return {
      errors: [
        'NEXT_PUBLIC_NETWORK_PROFILE="mainnet" requires NEXT_PUBLIC_CONFIRM_MAINNET="true".',
      ],
    };
  }

  const base = NETWORK_PROFILES[rawProfile];
  return {
    profile: {
      ...base,
      rpcUrl: env.NEXT_PUBLIC_RPC_URL?.trim() || base.rpcUrl,
      horizonUrl: env.NEXT_PUBLIC_HORIZON_URL?.trim() || base.horizonUrl,
    },
    errors: [],
  };
}
