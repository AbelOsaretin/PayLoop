/**
 * NIBSS bank codes used for payouts.
 *
 * Codes are the identifiers expected by the Nigeria Inter-Bank Settlement
 * System (NIBSS) / payout provider when resolving accounts and initiating
 * transfers. Keep the list sorted by name so it renders predictably in
 * dropdowns and is easy to scan in diffs.
 */

/** A bank that can receive payouts. */
export interface Bank {
  /** Display name shown to the user (e.g. in a bank selector). */
  name: string;
  /**
   * NIBSS/provider bank code, stored as a string on purpose:
   * - commercial banks use 3-digit codes with leading zeros ("044"),
   *   which would be lost if stored as a number;
   * - fintech/microfinance banks use longer codes ("50211", "999992").
   */
  code: string;
}

/**
 * Supported payout banks, sorted by name.
 *
 * Sections below are grouped informally for readability only; the array
 * itself must stay in a single alphabetical order.
 *
 * NOTE: Codes for fintech providers (Opay, PalmPay) and some microfinance
 * banks can differ between payout providers. Verify against your provider's
 * bank list endpoint before relying on them in production, and re-check
 * periodically since banks merge, rebrand, or change codes.
 */
export const BANKS: Bank[] = [
  { name: "Access Bank", code: "044" },
  { name: "Ecobank Nigeria", code: "050" },
  { name: "Fidelity Bank", code: "070" },
  { name: "First Bank of Nigeria", code: "011" },
  { name: "First City Monument Bank (FCMB)", code: "214" },
  { name: "GTBank", code: "058" },
  { name: "Heritage Bank", code: "030" },
  { name: "Jaiz Bank", code: "301" }, // Non-interest (Islamic) bank
  { name: "Keystone Bank", code: "082" },
  { name: "Kuda Microfinance Bank", code: "50211" }, // Digital bank; 5-digit code
  { name: "Moniepoint Microfinance Bank", code: "50515" }, // Digital bank; 5-digit code
  { name: "Opay", code: "999992" }, // Mobile money / fintech; 6-digit code
  { name: "PalmPay", code: "999991" }, // Mobile money / fintech; 6-digit code
  { name: "Polaris Bank", code: "526" },
  { name: "Stanbic IBTC Bank", code: "221" },
  { name: "Standard Chartered Bank", code: "068" },
  { name: "Sterling Bank", code: "232" },
  { name: "Suntrust Bank", code: "100" },
  { name: "Union Bank of Nigeria", code: "032" },
  { name: "Unity Bank", code: "215" },
  // "UBA" sorts after "Unity Bank" by letter order (Un < UB is false only under
  // case-sensitive sorting); under case-insensitive name sorting it belongs
  // before "Union Bank". Consider moving it, or sorting by a normalized key.
  { name: "UBA", code: "033" },
  { name: "VFD Microfinance Bank", code: "566" },
  { name: "Wema Bank", code: "035" },
  { name: "Zenith Bank", code: "057" },
];

/**
 * Looks up a bank by its NIBSS/provider code.
 *
 * @param code - The bank code as a string (e.g. "044"). Must match exactly,
 *   including leading zeros; "44" will NOT match "044".
 * @returns The matching {@link Bank}, or `undefined` if the code is unknown.
 *   Callers should handle `undefined` (e.g. show a validation error) rather
 *   than assuming every stored code is still supported.
 */
export function bankByCode(code: string): Bank | undefined {
  return BANKS.find((b) => b.code === code);
}
