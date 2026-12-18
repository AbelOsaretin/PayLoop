// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import {
  clearDashboardCache,
  readDashboardCache,
  writeDashboardCache,
} from "./dashboard-cache";

describe("dashboard cache", () => {
  beforeEach(() => window.localStorage.clear());

  it("round-trips bigints", () => {
    writeDashboardCache("GA", { amount: 125_000_000n });
    expect(readDashboardCache("GA")).toEqual({ amount: 125_000_000n });
  });

  it("never returns another wallet's data", () => {
    writeDashboardCache("GA", { n: 1 });
    expect(readDashboardCache("GB")).toBeNull();
  });

  it("ignores corrupt entries", () => {
    window.localStorage.setItem("payloop.dashboard.v1:GA", "{nope");
    expect(readDashboardCache("GA")).toBeNull();
  });

  it("clears every wallet and nothing else", () => {
    writeDashboardCache("GA", { n: 1 });
    writeDashboardCache("GB", { n: 2 });
    window.localStorage.setItem("unrelated", "1");
    clearDashboardCache();
    expect(readDashboardCache("GA")).toBeNull();
    expect(readDashboardCache("GB")).toBeNull();
    expect(window.localStorage.getItem("unrelated")).toBe("1");
  });
});
