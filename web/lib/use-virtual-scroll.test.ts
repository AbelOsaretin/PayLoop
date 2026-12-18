import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useVirtualScroll } from "./use-virtual-scroll";

// @vitest-environment jsdom

describe("useVirtualScroll", () => {
  it("initializes with correct start/end indices", () => {
    const { result } = renderHook(() =>
      useVirtualScroll({
        itemCount: 1000,
        itemHeight: 50,
        overscan: 5,
        scrollElement: null,
      }),
    );

    expect(result.current.startIndex).toBe(0);
    expect(result.current.endIndex).toBeGreaterThan(0);
    expect(result.current.endIndex).toBeLessThanOrEqual(1000);
  });

  it("calculates correct indices for large lists", () => {
    const { result } = renderHook(() =>
      useVirtualScroll({
        itemCount: 10000,
        itemHeight: 44,
        overscan: 10,
        scrollElement: null,
      }),
    );

    // Should render some items even without scroll element
    expect(result.current.endIndex - result.current.startIndex).toBeGreaterThan(
      0,
    );
  });
});
