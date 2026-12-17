import { useEffect, useRef, useState, useCallback } from "react";

interface UseVirtualScrollOptions {
  itemCount: number;
  itemHeight: number;
  overscan?: number;
  scrollElement?: HTMLElement | null;
}

interface VirtualScrollState {
  startIndex: number;
  endIndex: number;
  offsetY: number;
}

/**
 * Lightweight virtual scrolling hook for rendering large lists efficiently.
 * Renders only visible items + overscan buffer.
 */
export function useVirtualScroll({
  itemCount,
  itemHeight,
  overscan = 5,
  scrollElement,
}: UseVirtualScrollOptions): VirtualScrollState {
  const containerRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<VirtualScrollState>({
    startIndex: 0,
    endIndex: Math.min(overscan * 2, itemCount),
    offsetY: 0,
  });

  const handleScroll = useCallback(() => {
    const element = scrollElement || containerRef.current;
    if (!element) return;

    const scrollTop = element.scrollTop;
    const viewportHeight = element.clientHeight;

    // Calculate which items are visible
    const startIndex = Math.max(0, Math.floor(scrollTop / itemHeight) - overscan);
    const endIndex = Math.min(
      itemCount,
      Math.ceil((scrollTop + viewportHeight) / itemHeight) + overscan
    );

    setState({
      startIndex,
      endIndex,
      offsetY: startIndex * itemHeight,
    });
  }, [itemCount, itemHeight, overscan, scrollElement]);

  useEffect(() => {
    const element = scrollElement || containerRef.current;
    if (!element) return;

    element.addEventListener("scroll", handleScroll, { passive: true });
    return () => element.removeEventListener("scroll", handleScroll);
  }, [scrollElement, handleScroll]);

  return state;
}
