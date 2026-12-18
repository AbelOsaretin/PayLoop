// Provider-agnostic wallet adapter types introduced by the #357 passkey /
// smart-account wallet spike. Existing Freighter consumers continue to import
// `web/lib/wallet.ts` unchanged until maintainers approve full integration.

export type WalletId =
  | "freighter"
  | "xbull"
  | "albedo"
  | "lobstr"
  | "hana"
  | "wallet-connect";

export type WalletAccount = {
  kind: WalletKind;
  /** Classic `G...` account (Freighter) or smart-account `C...` contract address (Passkey). */
  address: string;
  network: string | null;
  credentialId?: string;
};

export type PasskeyCredentialRecord = {
  /** Base64url-encoded WebAuthn credential ID. */
  credentialId: string;
  /** Uncompressed 65-byte SEC1 secp256r1 public key (0x04 || X || Y) as hex. */
  publicKeyHex: string;
  /** Derived or deployed Soroban smart-account contract address (`C...`). */
  contractAddress: string;
  createdAt: string;
};

export type WebAuthnSignaturePayload = {
  authenticatorData: Uint8Array;
  clientDataJSON: Uint8Array;
  /** 64-byte compact low-S secp256r1 signature (r || s) required by CAP-0051. */
  signature: Uint8Array;
};

export type PasskeyFundInvoicePrototypeResult = {
  /** Base64 XDR of the prepared Soroban transaction with signed auth entries. */
  signedTransactionXdr: string;
  /** Smart-account `C...` contract address that authorized `fund_invoice`. */
  smartAccountAddress: string;
  /** Hex-encoded Soroban auth preimage hash signed by the WebAuthn passkey. */
  authPreimageHashHex: string;
  /** Number of Soroban authorization entries signed for this invocation. */
  signedAuthEntryCount: number;
};

export interface WalletAdapter {
  readonly kind: WalletKind;
  isSupported(): Promise<boolean>;
  connect(): Promise<WalletAccount>;
  signTransactionXdr(xdr: string): Promise<string>;
}
