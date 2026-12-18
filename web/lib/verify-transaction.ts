import {
  Address,
  FeeBumpTransaction,
  TransactionBuilder,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { config } from "./config";

export class TransactionVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TransactionVerificationError";
  }
}

export type ExpectedInvocation = {
  contractId: string;
  functionName: string;
  sourceAccount: string;
  args: xdr.ScVal[];
  invoiceId?: string;
};

export type DecodedInvocation = {
  contractId: string;
  functionName: string;
  sourceAccount: string;
  args: xdr.ScVal[];
};

type MaybeFn<T> = T | (() => T);

type ScAddressLike = Parameters<typeof Address.fromScAddress>[0];

type InvokeArgsLike = {
  contractAddress: MaybeFn<ScAddressLike>;
  functionName: MaybeFn<{ toString(): string }>;
  args: MaybeFn<xdr.ScVal[]>;
};

type HostFunctionLike = {
  type?: string;
  switch?: () => { name: string };
  invokeContract?: MaybeFn<InvokeArgsLike>;
};

function resolve<T>(value: MaybeFn<T> | undefined): T | undefined {
  return typeof value === "function" ? (value as () => T)() : value;
}

export function decodeInvocation(encoded: string): DecodedInvocation {
  const tx = TransactionBuilder.fromXDR(encoded, config.networkPassphrase);

  if (tx instanceof FeeBumpTransaction) {
    throw new TransactionVerificationError(
      "Fee-bump transactions are not permitted.",
    );
  }

  if (tx.operations.length !== 1) {
    throw new TransactionVerificationError(
      `Expected exactly one operation, found ${tx.operations.length}.`,
    );
  }

  const operation = tx.operations[0];
  if (operation.type !== "invokeHostFunction") {
    throw new TransactionVerificationError(
      `Unexpected operation type: ${operation.type}.`,
    );
  }

  const hostFunction = operation.func as unknown as HostFunctionLike;
  const hostFunctionType = hostFunction.type ?? hostFunction.switch?.().name;
  if (hostFunctionType !== "hostFunctionTypeInvokeContract") {
    throw new TransactionVerificationError("Unexpected host function type.");
  }

  const invocation = resolve(hostFunction.invokeContract);
  if (!invocation) {
    throw new TransactionVerificationError("Contract invocation is missing.");
  }

  const contractAddress = resolve(invocation.contractAddress);
  const functionName = resolve(invocation.functionName);
  const args = resolve(invocation.args);
  if (!contractAddress || !functionName || !args) {
    throw new TransactionVerificationError(
      "Contract invocation is incomplete.",
    );
  }

  return {
    sourceAccount: tx.source,
    contractId: Address.fromScAddress(contractAddress).toString(),
    functionName: functionName.toString(),
    args,
  };
}

export function verifyPreparedInvocation(
  encoded: string,
  expected: ExpectedInvocation,
): void {
  const actual = decodeInvocation(encoded);

  if (actual.sourceAccount !== expected.sourceAccount) {
    throw new TransactionVerificationError(
      "Transaction source account does not match the connected wallet.",
    );
  }

  if (actual.contractId !== expected.contractId) {
    throw new TransactionVerificationError(
      "Transaction contract does not match the expected contract.",
    );
  }

  if (actual.functionName !== expected.functionName) {
    throw new TransactionVerificationError(
      `Transaction calls "${actual.functionName}" instead of "${expected.functionName}".`,
    );
  }

  if (actual.args.length !== expected.args.length) {
    throw new TransactionVerificationError(
      `Transaction has ${actual.args.length} arguments, expected ${expected.args.length}.`,
    );
  }

  for (let i = 0; i < expected.args.length; i += 1) {
    if (actual.args[i].toXDR("base64") !== expected.args[i].toXDR("base64")) {
      throw new TransactionVerificationError(
        `Transaction argument ${i} does not match the requested value.`,
      );
    }
  }

  if (expected.invoiceId !== undefined) {
    if (actual.args.length === 0) {
      throw new TransactionVerificationError("Invoice id argument is missing.");
    }
    const decoded = scValToNative(actual.args[0]);
    if (decoded === null || decoded === undefined) {
      throw new TransactionVerificationError("Invoice id argument is invalid.");
    }
    if (
      BigInt(decoded as any).toString() !==
      BigInt(expected.invoiceId).toString()
    ) {
      throw new TransactionVerificationError(
        "Transaction invoice id does not match the requested invoice.",
      );
    }
  }
}
