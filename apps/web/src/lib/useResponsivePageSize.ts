import { useCallback, useEffect, useRef, useState } from "react";
import { capTablePageSize, MAX_TABLE_PAGE_SIZE } from "./table-page";

const FOOTER_HEIGHT = 52;
const BOTTOM_INSET = 16;

/** Recalculate the page size when the table's available space changes. */
export function useResponsivePageSize(onPageSizeChange?: () => void) {
  const [container, tableRef] = useState<HTMLDivElement | null>(null);
  const [pageSize, setPageSize] = useState(MAX_TABLE_PAGE_SIZE);
  const currentSize = useRef(MAX_TABLE_PAGE_SIZE);
  const measuredLayout = useRef("");

  useEffect(() => {
    if (!container) return;

    const workspace = container.closest<HTMLElement>(".workspace-content");
    const dialog = container.closest<HTMLElement>('[role="dialog"]');
    let frame: number | undefined;

    const measure = (refresh = false) => {
      const table = container.querySelector("table");
      const header = table?.tHead;
      const rows = Array.from(table?.tBodies[0]?.rows ?? []);
      const firstRow = rows[0];
      if (!header || !firstRow || container.clientWidth === 0) return;
      if (firstRow.cells[0]?.colSpan > 1 && firstRow.cells.length === 1) return;

      const scrollport = (dialog ?? workspace)?.getBoundingClientRect();
      const viewportTop = Math.max(0, scrollport?.top ?? 0);
      const viewportBottom = dialog
        ? window.innerHeight
        : Math.min(scrollport?.bottom ?? window.innerHeight, window.innerHeight);
      // Use viewport coordinates and start at the scrollport edge for a partially visible table.
      const tableTop = Math.max(container.getBoundingClientRect().top, viewportTop);
      const availableHeight = Math.max(0, viewportBottom - tableTop);
      const maxHeight = Number.parseFloat(getComputedStyle(container).maxHeight);
      const headerHeight = header.getBoundingClientRect().height;
      const bodyHeight =
        Math.min(availableHeight - FOOTER_HEIGHT - BOTTOM_INSET, maxHeight || Infinity) -
        headerHeight;
      const layout = [container.clientWidth, Math.round(bodyHeight)].join(":");

      // Paging replaces the rows and changes the wrapper height. Measure again
      // only when the space changes so a tall row cannot reset the page.
      if (!refresh && measuredLayout.current === layout) return;
      measuredLayout.current = layout;

      const rowHeights = rows.map((row) => row.getBoundingClientRect().height);
      const averageHeight = rowHeights.reduce((sum, height) => sum + height, 0) / rowHeights.length;
      if (averageHeight <= 0) return;
      let remaining = bodyHeight;
      let fitted = 0;
      while (fitted < MAX_TABLE_PAGE_SIZE) {
        remaining -= rowHeights[fitted] ?? averageHeight;
        if (remaining < 0) break;
        fitted += 1;
      }
      const next = capTablePageSize(fitted);
      if (next === currentSize.current) return;
      currentSize.current = next;
      setPageSize(next);
      onPageSizeChange?.();
    };

    const schedule = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => measure());
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(container);
    if (workspace) observer.observe(workspace);
    window.addEventListener("resize", schedule);
    let active = true;
    if (document.fonts?.status === "loading") {
      void document.fonts.ready.then(() => {
        if (active) measure(true);
      });
    }
    schedule();

    return () => {
      active = false;
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [container, onPageSizeChange]);

  return { pageSize, tableRef };
}

/** Start at the first page when the number of rows per page changes. */
export function useResponsiveTablePagination(initialPage: number | (() => number) = 1) {
  const [page, setPage] = useState(initialPage);
  const reset = useCallback(() => setPage(1), []);
  const { pageSize, tableRef } = useResponsivePageSize(reset);
  return { page, setPage, pageSize, tableRef };
}
