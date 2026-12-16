import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const trackMock = vi.hoisted(() => vi.fn());

vi.mock("@vercel/analytics", () => ({ track: trackMock }));

import { trackEvent, type AnalyticsEvent } from "../analytics";

// trackEvent runs on every page, so it must never throw and must only ever
// send the event name — no wallet addresses, amounts or invoice ids (#305).

const EVENTS: AnalyticsEvent[] = [
  "invoice_created",
  "invoice_paid",
  "faucet_requested",
  "trustline_enabled",
];

beforeEach(() => {
  trackMock.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("trackEvent", () => {
  it.each(EVENTS)("sends %s by name", (event) => {
    trackEvent(event);
    expect(trackMock).toHaveBeenCalledTimes(1);
    expect(trackMock).toHaveBeenCalledWith(event);
  });
});

describe("trackEvent payload scrubbing", () => {
  it("never forwards a properties payload, even if a caller passes one", () => {
    const sensitive = {
      wallet: "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H",
      amount: "1250.50",
      invoiceId: "42",
      description: "Logo design for Acme",
    };

    // Bypass the type system to simulate a misuse at a call site.
    (trackEvent as unknown as (e: string, p: unknown) => void)("invoice_paid", sensitive);

    expect(trackMock).toHaveBeenCalledTimes(1);
    const args = trackMock.mock.calls[0];
    expect(args).toEqual(["invoice_paid"]);
    expect(JSON.stringify(args)).not.toContain(sensitive.wallet);
    expect(JSON.stringify(args)).not.toContain(sensitive.amount);
  });
});

describe("trackEvent never throws", () => {
  it("swallows an error thrown by the analytics library", () => {
    trackMock.mockImplementation(() => {
      throw new Error("analytics script blocked");
    });
    expect(() => trackEvent("invoice_created")).not.toThrow();
  });

  it("swallows non-Error throw values", () => {
    trackMock.mockImplementation(() => {
      throw "boom";
    });
    expect(() => trackEvent("faucet_requested")).not.toThrow();
  });
});

describe("trackEvent with tracking disabled", () => {
  it("is a silent no-op when there is no browser window (SSR / tracking unavailable)", async () => {
    const actual = await vi.importActual<typeof import("@vercel/analytics")>("@vercel/analytics");
    trackMock.mockImplementation(actual.track);

    expect(typeof window).toBe("undefined");
    expect(() => trackEvent("invoice_paid")).not.toThrow();
  });

  it("does not throw when the analytics queue is missing on window (ad blocker)", async () => {
    const actual = await vi.importActual<typeof import("@vercel/analytics")>("@vercel/analytics");
    trackMock.mockImplementation(actual.track);
    vi.stubGlobal("window", {});

    expect(() => trackEvent("trustline_enabled")).not.toThrow();
  });
});
