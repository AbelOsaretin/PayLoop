// Adapters for xBull, Albedo, Lobstr, Hana and (when configured) WalletConnect.
// Stellar Wallets Kit keeps the per-wallet connection details behind one API;
// PayLoop still owns the picker and the wording shown to users.

import { config, isWalletConnectEnabled } from "../config";
import { walletErrorMessage } from "./errors";
import { networkName } from "./networks";
import type { WalletAdapter, WalletChange, WalletNetwork, WalletState } from "./types";
import type { ISupportedWallet, Networks } from "@creit.tech/stellar-wallets-kit/types";

type KitWalletId = Exclude<WalletAdapter["id"], "freighter">;

type KitModule = {
  StellarWalletsKit: typeof import("@creit.tech/stellar-wallets-kit/sdk").StellarWalletsKit;
  KitEventType: typeof import("@creit.tech/stellar-wallets-kit/types").KitEventType;
  ids: Partial<Record<KitWalletId, string>>;
};

let kitPromise: Promise<KitModule> | null = null;

function loadKit(): Promise<KitModule> {
  if (!kitPromise) {
    kitPromise = (async () => {
      const wcEnabled = isWalletConnectEnabled();
      const [
        sdk,
        types,
        xbull,
        albedo,
        lobstr,
        hana,
        walletConnect,
      ] = await Promise.all([
        import("@creit.tech/stellar-wallets-kit/sdk"),
        import("@creit.tech/stellar-wallets-kit/types"),
        import("@creit.tech/stellar-wallets-kit/modules/xbull"),
        import("@creit.tech/stellar-wallets-kit/modules/albedo"),
        import("@creit.tech/stellar-wallets-kit/modules/lobstr"),
        import("@creit.tech/stellar-wallets-kit/modules/hana"),
        wcEnabled
          ? import("@creit.tech/stellar-wallets-kit/modules/wallet-connect")
          : Promise.resolve(null),
      ]);

      const network = config.networkPassphrase as unknown as Networks;
      const modules: Array<
        | InstanceType<typeof xbull.xBullModule>
        | InstanceType<typeof albedo.AlbedoModule>
        | InstanceType<typeof lobstr.LobstrModule>
        | InstanceType<typeof hana.HanaModule>
        | InstanceType<
            NonNullable<typeof walletConnect>["WalletConnectModule"]
          >
      > = [
        new xbull.xBullModule(),
        new albedo.AlbedoModule(),
        new lobstr.LobstrModule(),
        new hana.HanaModule(),
      ];

      const ids: Partial<Record<KitWalletId, string>> = {
        xbull: xbull.XBULL_ID,
        albedo: albedo.ALBEDO_ID,
        lobstr: lobstr.LOBSTR_ID,
        hana: hana.HANA_ID,
      };

      if (walletConnect && wcEnabled) {
        const origin =
          typeof window !== "undefined" ? window.location.origin : "https://payloop.app";
        modules.push(
          new walletConnect.WalletConnectModule({
            url: origin,
            projectId: config.walletConnectProjectId,
            method: walletConnect.WalletConnectAllowedMethods.SIGN,
            description: "PayLoop — Freelancer invoicing on Stellar",
            name: "PayLoop",
            icons: [`${origin}/icon.svg`],
            network,
          }),
        );
        ids["wallet-connect"] = walletConnect.WALLET_CONNECT_ID;
      }

      sdk.StellarWalletsKit.init({
        modules: modules as unknown as Parameters<
          typeof sdk.StellarWalletsKit.init
        >[0]["modules"],
        // Kit's enum values are Stellar network passphrases, so the configured
        // passphrase can be passed through even for custom networks.
        network,
      });

      return {
        StellarWalletsKit: sdk.StellarWalletsKit,
        KitEventType: types.KitEventType,
        ids,
      };
    })().catch((cause) => {
      kitPromise = null;
      throw cause;
    });
  }
  return kitPromise;
}

function emptyState(): WalletState {
  return { installed: false, address: null, network: null, networkPassphrase: null };
}

const KIT_WALLET_NAMES: Record<KitWalletId, string> = {
  xbull: "xBull",
  albedo: "Albedo",
  lobstr: "Lobstr",
  hana: "Hana",
  "wallet-connect": "WalletConnect",
};

// Keep ISupportedWallet referenced for type compatibility with Kit.
export type _KitSupportedWallet = ISupportedWallet;

export function createWalletKitAdapter(id: KitWalletId): WalletAdapter {
  const name = KIT_WALLET_NAMES[id];

  return {
    id,
    name,

    async detect(): Promise<WalletState> {
      if (typeof window === "undefined") return emptyState();
      if (id === "wallet-connect" && !isWalletConnectEnabled()) {
        return emptyState();
      }
      try {
        const { StellarWalletsKit, ids } = await loadKit();
        const kitId = ids[id];
        if (!kitId) return emptyState();
        StellarWalletsKit.setWallet(kitId);
        StellarWalletsKit.setNetwork(config.networkPassphrase as unknown as Networks);
        const { address } = await StellarWalletsKit.getAddress();
        return {
          // Web and WalletConnect wallets are reachable without an extension;
          // availability is only decided when the user actually connects.
          installed: true,
          address: address || null,
          network: config.network,
          networkPassphrase: config.networkPassphrase,
        };
      } catch {
        return emptyState();
      }
    },

    async connect(): Promise<string> {
      if (typeof window === "undefined") {
        throw new Error(walletErrorMessage("No window", "connect"));
      }
      if (id === "wallet-connect" && !isWalletConnectEnabled()) {
        throw new Error(
          walletErrorMessage("WalletConnect project id is not configured", "connect"),
        );
      }
      try {
        const { StellarWalletsKit, ids } = await loadKit();
        const kitId = ids[id];
        if (!kitId) {
          throw new Error("WalletConnect project id is not configured");
        }
        StellarWalletsKit.setWallet(kitId);
        StellarWalletsKit.setNetwork(config.networkPassphrase as unknown as Networks);
        const { address } = await StellarWalletsKit.fetchAddress();
        if (!address) throw new Error("No address returned");
        return address;
      } catch (cause) {
        throw new Error(walletErrorMessage(cause, "connect"));
      }
    },

    async signXdr(xdr: string): Promise<string> {
      try {
        const { StellarWalletsKit } = await loadKit();
        const result = await StellarWalletsKit.signTransaction(xdr, {
          networkPassphrase: config.networkPassphrase,
        });
        if (!result.signedTxXdr) throw new Error("No signature returned");
        return result.signedTxXdr;
      } catch (cause) {
        throw new Error(walletErrorMessage(cause, "sign"));
      }
    },

    async getNetwork(): Promise<WalletNetwork> {
      // None of xBull, Albedo, Lobstr, Hana or WalletConnect report their active
      // network through SEP-43. Kit is configured with PayLoop's passphrase and
      // every signing request passes it explicitly, so that is the effective network.
      return {
        network: config.network,
        networkPassphrase: config.networkPassphrase,
      };
    },

    async disconnect(): Promise<void> {
      try {
        const { StellarWalletsKit } = await loadKit();
        await StellarWalletsKit.disconnect();
      } catch (cause) {
        throw new Error(walletErrorMessage(cause, "disconnect"));
      }
    },

    async subscribe(listener: (change: WalletChange) => void) {
      if (typeof window === "undefined") return () => {};
      if (id === "wallet-connect" && !isWalletConnectEnabled()) {
        return () => {};
      }
      const { StellarWalletsKit, KitEventType, ids } = await loadKit();
      const kitId = ids[id];
      if (!kitId) return () => {};
      StellarWalletsKit.setWallet(kitId);

      let active = true;
      const offState = StellarWalletsKit.on(
        KitEventType.STATE_UPDATED,
        (event) => {
          if (!active) return;
          const passphrase =
            event.payload.networkPassphrase || config.networkPassphrase;
          const change: WalletChange = {
            network: networkName(passphrase, config.network),
            networkPassphrase: passphrase,
          };
          // Kit emits an initial state event with no address. That is not a
          // disconnect, so leave `address` out and let the provider ignore it.
          if (event.payload.address !== undefined) {
            change.address = event.payload.address || null;
          }
          listener(change);
        }
      );
      const offDisconnect = StellarWalletsKit.on(
        KitEventType.DISCONNECT,
        () => {
          if (active) listener({ address: null, disconnected: true });
        }
      );

      // Some wallets do not emit state changes. Re-read Kit's cached state when
      // the user returns to the tab so a switch made in the wallet is picked up.
      const onFocus = () => {
        void StellarWalletsKit.getAddress()
          .then(({ address }) => {
            if (active) listener({ address: address || null });
          })
          .catch(() => {});
      };
      window.addEventListener("focus", onFocus);

      return () => {
        active = false;
        offState();
        offDisconnect();
        window.removeEventListener("focus", onFocus);
      };
    },
  };
}
