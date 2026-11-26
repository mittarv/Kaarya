import { useEffect, useRef, useState, type RefObject } from "react";

type UseResponsivePageSizeOptions = {
  containerRef: RefObject<HTMLElement | null>;
  measureKey?: unknown;
  fallbackRowHeight?: number;
  fallbackHeaderHeight?: number;
  footerHeight?: number;
  bottomMargin?: number;
  onMeasure?: (pageSize: number) => void;
  lockRowHeightAfterFirstMeasure?: boolean;
};

/**
 * Computes how many table rows fit below the table in the visible viewport,
 * recalculating when the table or window size changes.
 */
export function useResponsivePageSize({
  containerRef,
  measureKey,
  fallbackRowHeight = 56,
  fallbackHeaderHeight = 48,
  footerHeight = 64,
  bottomMargin = 28,
  onMeasure,
  lockRowHeightAfterFirstMeasure = false,
}: UseResponsivePageSizeOptions): number {
  const measuredRowHeight = useRef<number | null>(null);
  const measuredViewportWidth = useRef<number | null>(null);
  const onMeasureRef = useRef(onMeasure);
  onMeasureRef.current = onMeasure;
  const [pageSize, setPageSize] = useState(() => {
    if (typeof window === "undefined") return 1;
    const estimatedBodyHeight =
      window.innerHeight - fallbackHeaderHeight - footerHeight - bottomMargin;
    return Math.max(1, Math.floor(estimatedBodyHeight / fallbackRowHeight));
  });

  useEffect(() => {
    let observedNode: HTMLElement | null = null;
    let observer: ResizeObserver;
    const paginationClass = "has-responsive-pagination";

    const compute = () => {
      const node = containerRef.current;
      const rect = node?.getBoundingClientRect();
      const viewportAvailable = Math.max(1, window.innerHeight - (rect?.top ?? 0) - bottomMargin);
      const availableHeight = viewportAvailable;

      const thead = node?.querySelector("thead");
      const firstRow = node?.querySelector("tbody tr");
      const headerHeight = thead?.getBoundingClientRect().height || fallbackHeaderHeight;
      const renderedRowHeight = firstRow?.getBoundingClientRect().height || null;
      if (
        lockRowHeightAfterFirstMeasure &&
        measuredViewportWidth.current !== null &&
        measuredViewportWidth.current !== window.innerWidth
      ) {
        measuredRowHeight.current = null;
      }
      if (
        renderedRowHeight &&
        (!lockRowHeightAfterFirstMeasure || measuredRowHeight.current === null)
      ) {
        measuredRowHeight.current = renderedRowHeight;
        measuredViewportWidth.current = window.innerWidth;
      }
      const rowHeight = lockRowHeightAfterFirstMeasure
        ? (measuredRowHeight.current ?? renderedRowHeight ?? fallbackRowHeight)
        : (renderedRowHeight ?? fallbackRowHeight);

      const bodyHeight = Math.max(rowHeight, availableHeight - headerHeight - footerHeight);
      const fitted = Math.floor(bodyHeight / Math.max(32, rowHeight));
      const fittedPageSize = Math.max(1, fitted);

      setPageSize((prev) => (prev === fittedPageSize ? prev : fittedPageSize));
      if (firstRow) onMeasureRef.current?.(fittedPageSize);
    };

    observer = new ResizeObserver(compute);

    const attach = () => {
      const node = containerRef.current;
      if (node !== observedNode) {
        observer.disconnect();
        observedNode?.classList.remove(paginationClass);
        observedNode = node;
        if (node) {
          node.classList.add(paginationClass);
          observer.observe(node);
          if (node.parentElement) observer.observe(node.parentElement);
        }
      }
      compute();
    };

    const attachedInitially = Boolean(containerRef.current);
    attach();

    const mutationObserver = new MutationObserver(() => {
      if (containerRef.current) {
        attach();
        mutationObserver.disconnect();
      }
    });
    if (!attachedInitially && document.body) {
      mutationObserver.observe(document.body, { childList: true, subtree: true });
    }

    window.addEventListener("resize", attach);
    return () => {
      observer.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener("resize", attach);
      observedNode?.classList.remove(paginationClass);
    };
  }, [
    containerRef,
    measureKey,
    fallbackRowHeight,
    fallbackHeaderHeight,
    footerHeight,
    bottomMargin,
    lockRowHeightAfterFirstMeasure,
  ]);

  return pageSize;
}
