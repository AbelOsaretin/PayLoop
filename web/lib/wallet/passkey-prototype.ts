// Spike prototype (#357): signing a PayLoop `fund_invoice` Soroban call with a
// WebAuthn (secp256r1 / CAP-0051) passkey smart account.
//
// This module is intentionally self-contained (zero new runtime dependencies)
// and is NOT wired into production UI routes yet. See
// `docs/adr/0005-passkey-smart-account-wallets.md` for findings, risks,
// required contract/web changes, and the Go/No-Go recommendation.

import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  hash,
  nativeToScVal,
  rpc,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { config } from "../config";
import type {
  PasskeyCredentialRecord,
  PasskeyFundInvoicePrototypeResult,
  WebAuthnSignaturePayload,
} from "./types";

// secp256r1 (P-256) curve order N and N/2 for canonical low-S normalization.
// Stellar's CAP-0051 `secp256r1_verify` host function rejects high-S signatures.
const P256_ORDER =
  0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const P256_HALF_ORDER = P256_ORDER >> 1n;

// Dummy unfunded source account used only to assemble/simulate transactions
// before a fee-sponsoring relayer (e.g. Launchtube) wraps and submits them.
const SIMULATE_SOURCE =
  "GBTDIHYJA4OPTDBDRKH5A5PHBSH7QVAEY46V27DCB24SXNRXIQNHSNUM";

export function isPasskeySupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.PublicKeyCredential !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof navigator.credentials?.create === "function" &&
    typeof navigator.credentials?.get === "function"
  );
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let result = 0n;
  for (const b of bytes) result = (result << 8n) | BigInt(b);
  return result;
}

function bigIntToFixedBytes(value: bigint, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let v = value;
  for (let i = length - 1; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

/**
 * Converts an ASN.1 DER-encoded ECDSA signature returned by WebAuthn into the
 * fixed 64-byte compact `r || s` representation with low-S normalization
 * required by Stellar CAP-0051 (`env.crypto().secp256r1_verify`).
 */
export function derSignatureToCompactLowS(der: Uint8Array): Uint8Array {
  if (der.length < 8 || der[0] !== 0x30) {
    throw new Error("Invalid DER ECDSA signature header.");
  }
  let offset = 2;
  if (der[1] & 0x80) {
    offset += der[1] & 0x7f;
  }

  if (der[offset] !== 0x02) throw new Error("Expected INTEGER tag for r.");
  const rLen = der[offset + 1];
  const rBytes = der.slice(offset + 2, offset + 2 + rLen);
  offset += 2 + rLen;

  if (der[offset] !== 0x02) throw new Error("Expected INTEGER tag for s.");
  const sLen = der[offset + 1];
  const sBytes = der.slice(offset + 2, offset + 2 + sLen);

  const r = bytesToBigInt(rBytes);
  let s = bytesToBigInt(sBytes);
  if (s > P256_HALF_ORDER) {
    s = P256_ORDER - s;
  }

  const compact = new Uint8Array(64);
  compact.set(bigIntToFixedBytes(r, 32), 0);
  compact.set(bigIntToFixedBytes(s, 32), 32);
  return compact;
}

/**
 * Registers a new WebAuthn ES256 (secp256r1) passkey in the browser.
 * In a full integration, `smartAccountFactory` (e.g. `passkey-kit` or
 * OpenZeppelin Stellar Smart Account factory) derives the deterministic `C...`
 * contract address from `credentialId` and deploys it lazily on first tx.
 */
export async function registerPasskeyPrototype(params: {
  displayName: string;
  rpId?: string;
  contractAddress: string;
}): Promise<PasskeyCredentialRecord> {
  if (!isPasskeySupported()) {
    throw new Error("WebAuthn passkeys are not supported in this browser.");
  }

  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = crypto.getRandomValues(new Uint8Array(16));

  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: {
        name: "PayLoop",
        id: params.rpId ?? window.location.hostname,
      },
      user: {
        id: userId,
        name: params.displayName,
        displayName: params.displayName,
      },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }], // ES256 (secp256r1)
      authenticatorSelection: {
        residentKey: "required",
        userVerification: "required",
      },
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error("Passkey registration was cancelled.");
  }

  const response = credential.response as AuthenticatorAttestationResponse;
  const spki = response.getPublicKey?.();
  if (!spki) {
    throw new Error("Browser did not expose SPKI public key bytes.");
  }
  // SPKI for P-256 ends with the 65-byte uncompressed SEC1 point (0x04 || X || Y).
  const spkiBytes = new Uint8Array(spki);
  const uncompressedPoint = spkiBytes.slice(spkiBytes.length - 65);

  return {
    credentialId: bytesToBase64Url(new Uint8Array(credential.rawId)),
    publicKeyHex: bytesToHex(uncompressedPoint),
    contractAddress: params.contractAddress,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Signs a 32-byte Soroban authorization preimage hash with an existing passkey.
 */
export async function signChallengeWithPasskey(
  credentialId: string,
  challengeHash: Uint8Array,
  rpId?: string
): Promise<WebAuthnSignaturePayload> {
  if (!isPasskeySupported()) {
    throw new Error("WebAuthn passkeys are not supported in this browser.");
  }

  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: challengeHash as unknown as BufferSource,
      rpId: rpId ?? window.location.hostname,
      allowCredentials: [
        {
          id: base64UrlToBytes(credentialId) as unknown as BufferSource,
          type: "public-key",
        },
      ],
      userVerification: "required",
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!assertion) {
    throw new Error("Passkey signature prompt was cancelled.");
  }

  const response = assertion.response as AuthenticatorAssertionResponse;
  return {
    authenticatorData: new Uint8Array(response.authenticatorData),
    clientDataJSON: new Uint8Array(response.clientDataJSON),
    signature: derSignatureToCompactLowS(new Uint8Array(response.signature)),
  };
}

/**
 * Encodes a WebAuthn assertion payload as a Soroban ScVal map compatible with
 * standard secp256r1 smart-account `__check_auth` contracts (e.g. passkey-kit /
 * OpenZeppelin WebAuthn verifier).
 */
export function encodeWebAuthnSignatureScVal(
  payload: WebAuthnSignaturePayload
): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("authenticator_data"),
      val: xdr.ScVal.scvBytes(Buffer.from(payload.authenticatorData)),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("client_data_json"),
      val: xdr.ScVal.scvBytes(Buffer.from(payload.clientDataJSON)),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("signature"),
      val: xdr.ScVal.scvBytes(Buffer.from(payload.signature)),
    }),
  ]);
}

/**
 * Computes the Soroban `HashIdPreimageSorobanAuthorization` digest that a
 * smart-account contract's `__check_auth(signature_payload, ...)` receives.
 */
export function computeSorobanAuthHash(
  entry: xdr.SorobanAuthorizationEntry,
  networkPassphrase: string
): Uint8Array {
  const credentials = entry.credentials().address();
  const networkId = hash(Buffer.from(networkPassphrase, "utf8"));
  const preimage = xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(
    new xdr.HashIdPreimageSorobanAuthorization({
      networkId,
      nonce: credentials.nonce(),
      signatureExpirationLedger: credentials.signatureExpirationLedger(),
      invocation: entry.rootInvocation(),
    })
  );
  return new Uint8Array(hash(preimage.toXDR()));
}

/**
 * End-to-end prototype: builds `fund_invoice(invoiceId)`, simulates it against
 * Soroban RPC to collect the `C...` smart-account auth entry (which covers both
 * `fund_invoice` and the nested `token.transfer` sub-invocation), signs the
 * auth preimage hash with WebAuthn, and returns a relayer-ready transaction XDR.
 *
 * Because smart accounts (`C...`) cannot be the classic transaction source
 * account or pay XLM fees directly, the returned XDR is meant to be submitted
 * through a fee-sponsoring relayer (e.g. Launchtube or a PayLoop sponsor API).
 */
export async function prototypeSignFundInvoiceWithPasskey(params: {
  invoiceId: string;
  smartAccountAddress: string;
  credentialId: string;
  rpcUrl?: string;
  contractId?: string;
  networkPassphrase?: string;
  sponsorSourceAddress?: string;
  signFn?: (
    credentialId: string,
    challengeHash: Uint8Array
  ) => Promise<WebAuthnSignaturePayload>;
}): Promise<PasskeyFundInvoicePrototypeResult> {
  const rpcUrl = params.rpcUrl ?? config.rpcUrl;
  const contractId = params.contractId ?? config.contractId;
  const networkPassphrase = params.networkPassphrase ?? config.networkPassphrase;
  const signer = params.signFn ?? signChallengeWithPasskey;

  // Validate that the smart-account address is a valid Soroban contract address.
  Address.fromString(params.smartAccountAddress);

  const server = new rpc.Server(rpcUrl, {
    allowHttp: rpcUrl.startsWith("http://"),
  });

  const sourceAddress = params.sponsorSourceAddress ?? SIMULATE_SOURCE;
  const sourceAccount =
    (await server.getAccount(sourceAddress).catch(() => null)) ??
    new Account(sourceAddress, "0");

  const contract = new Contract(contractId);
  const built = new TransactionBuilder(sourceAccount as Account, {
    fee: BASE_FEE,
    networkPassphrase,
  })
    .addOperation(
      contract.call(
        "fund_invoice",
        nativeToScVal(BigInt(params.invoiceId), { type: "u64" })
      )
    )
    .setTimeout(60)
    .build();

  const sim = await server.simulateTransaction(built);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(`Simulation failed: ${sim.error}`);
  }

  const prepared = rpc.assembleTransaction(built, sim).build();
  const op = prepared.operations[0] as unknown as {
    auth?: xdr.SorobanAuthorizationEntry[];
  };
  const authEntries = op.auth ?? [];

  let lastHashHex = "";
  let signedCount = 0;

  for (const entry of authEntries) {
    if (
      entry.credentials().switch() !==
      xdr.SorobanCredentialsType.sorobanCredentialsAddress()
    ) {
      continue;
    }

    const addrCreds = entry.credentials().address();
    const entryAddress = Address.fromScAddress(addrCreds.address()).toString();
    if (entryAddress !== params.smartAccountAddress) {
      continue;
    }

    const authHash = computeSorobanAuthHash(entry, networkPassphrase);
    lastHashHex = bytesToHex(authHash);

    const webauthnSig = await signer(params.credentialId, authHash);
    addrCreds.signature(encodeWebAuthnSignatureScVal(webauthnSig));
    signedCount += 1;
  }

  return {
    signedTransactionXdr: prepared.toXDR(),
    smartAccountAddress: params.smartAccountAddress,
    authPreimageHashHex: lastHashHex,
    signedAuthEntryCount: signedCount,
  };
}
