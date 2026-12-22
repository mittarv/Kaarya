import { useEffect, useState, type RefObject } from "react";
import { capTablePageSize } from "./table-page";

type UseResponsivePageSizeOptions = {
  containerRef: RefObject<HTMLElement | null>;
  defaultPageSize?: number;
  minRows?: number;
  maxRows?: number;
  fallbackRowHeight?: number;
  fallbackHeaderHeight?: number;
  footerHeight?: number;
  bottomMargin?: number;
  viewportOnly?: boolean;
};

/**
 * Computes how many table rows fit cleanly inside the table container's available
 * vertical space (recalculated via ResizeObserver and window resize).
 */
export function useResponsivePageSize({
  containerRef,
  defaultPageSize = 10,
  minRows = 1,
  maxRows = 50,
  fallbackRowHeight = 56,
  fallbackHeaderHeight = 48,
  footerHeight = 52,
  bottomMargin = 28,
  viewportOnly = false,
}: UseResponsivePageSizeOptions): number {
  const [pageSize, setPageSize] = useState(() => capTablePageSize(defaultPageSize));

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const compute = () => {
      const node = containerRef.current;
      if (!node) return;

      const rect = node.getBoundingClientRect();
      const viewportAvailable = Math.max(240, window.innerHeight - rect.top - bottomMargin);
      const containerHeight = node.clientHeight > 0 ? node.clientHeight : viewportAvailable;
      // Use the smaller of viewport-remaining height and an explicitly bounded container height
      const style = window.getComputedStyle(node);
      const hasBoundedHeight = style.maxHeight !== "none" || style.height !== "auto";
      const availableHeight =
        !viewportOnly && hasBoundedHeight
          ? Math.min(containerHeight, viewportAvailable)
          : viewportAvailable;

      const thead = node.querySelector("thead");
      const firstRow = node.querySelector("tbody tr");
      const headerHeight = thead?.getBoundingClientRect().height || fallbackHeaderHeight;
      const rowHeight = firstRow?.getBoundingClientRect().height || fallbackRowHeight;

      const bodyHeight = Math.max(rowHeight, availableHeight - headerHeight - footerHeight);
      const fitted = Math.floor(bodyHeight / Math.max(32, rowHeight));
      const clamped = capTablePageSize(Math.max(minRows, Math.min(maxRows, fitted)));

      setPageSize((prev) => (prev === clamped ? prev : clamped));
    };

    compute();

    const observer = new ResizeObserver(() => {
      compute();
    });
    observer.observe(el);
    if (el.parentElement) observer.observe(el.parentElement);

    window.addEventListener("resize", compute);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", compute);
    };
  }, [
    containerRef,
    minRows,
    maxRows,
    fallbackRowHeight,
    fallbackHeaderHeight,
    footerHeight,
    bottomMargin,
    viewportOnly,
  ]);

  return pageSize;
}
