import { useRef, type ReactNode } from "react";
import { useClientTablePage } from "../lib/useClientTablePage";
import { useResponsivePageSize } from "../lib/useResponsivePageSize";
import TablePagination from "./TablePagination";

type Props<T> = {
  items: readonly T[];
  /** Changes when filters or sorting change, so the visible page returns to the first page. */
  resetKey?: unknown;
  itemLabel?: string;
  className?: string;
  detail?: string;
  children: (rows: readonly T[]) => ReactNode;
};

/**
 * Renders a data table in a scroll viewport and pages its rows.
 * The page size follows the viewport, and never exceeds 10 rows.
 */
export default function PagedTable<T>({
  items,
  resetKey,
  itemLabel = "results",
  className = "data-table-wrap",
  detail,
  children,
}: Props<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fitted = useResponsivePageSize({
    containerRef,
  });
  const paging = useClientTablePage(items, resetKey, fitted);

  return (
    <>
      <div ref={containerRef} className={className}>
        {children(paging.rows)}
      </div>
      <TablePagination
        page={paging.page}
        pageSize={paging.pageSize}
        totalItems={paging.totalItems}
        totalPages={paging.totalPages}
        onPageChange={paging.setPage}
        itemLabel={itemLabel}
        detail={detail}
      />
    </>
  );
}
