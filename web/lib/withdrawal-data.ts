export const MOCK_SETTLEMENT_MS = 2200;

export type WithdrawalStatus = "processing" | "succeeded" | "failed";

export type WithdrawalAttempt = {
  id: string;
  amount: string;
  token: string;
  bank: string;
  time: number;
  status: WithdrawalStatus;
};

type HistoryEvent =
  | { type: "start"; attempt: WithdrawalAttempt }
  | { type: "status"; id: string; status: WithdrawalStatus }
  | { type: "clear" };

export function updateWithdrawalHistory(
  history: WithdrawalAttempt[],
  event: HistoryEvent,
) {
  switch (event.type) {
    case "start":
      return [
        event.attempt,
        ...history.filter(({ id }) => id !== event.attempt.id),
      ].slice(0, 20);
    case "status":
      return history.map((attempt) =>
        attempt.id === event.id
          ? { ...attempt, status: event.status }
          : attempt,
      );
    case "clear":
      return [];
  }
}

export function settleMockWithdrawals(
  history: WithdrawalAttempt[],
  now: number,
) {
  return history.reduce((updated, attempt) => {
    if (
      attempt.status !== "processing" ||
      now < attempt.time + MOCK_SETTLEMENT_MS
    )
      return updated;
    return updateWithdrawalHistory(updated, {
      type: "status",
      id: attempt.id,
      status: "succeeded",
    });
  }, history);
}

export type SavedAccount = { bank: string; number: string };

export function isNuban(bank: string, number: string): boolean {
  if (!/^(?:\d{3}|\d{5}|9\d{5})$/.test(bank) || !/^\d{10}$/.test(number))
    return false;
  const digits =
    (bank.length === 5 ? `9${bank}` : bank.padStart(6, "0")) +
    number.slice(0, 9);
  const weights = [3, 7, 3, 3, 7, 3, 3, 7, 3, 3, 7, 3, 3, 7, 3];
  const sum = [...digits].reduce(
    (total, digit, index) => total + Number(digit) * weights[index],
    0,
  );
  return (10 - (sum % 10)) % 10 === Number(number[9]);
}

export function maskAccount(number: string) {
  return `••••••${number.slice(-4)}`;
}

export function rememberAccount(
  accounts: SavedAccount[],
  account: SavedAccount,
) {
  if (!isNuban(account.bank, account.number)) return accounts;
  return [
    account,
    ...accounts.filter(
      ({ bank, number }) => bank !== account.bank || number !== account.number,
    ),
  ].slice(0, 10);
}
