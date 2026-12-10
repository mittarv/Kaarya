import { type ReactNode } from "react";
import { useClientTablePage } from "../lib/useClientTablePage";
import { MAX_TABLE_PAGE_SIZE } from "../lib/table-page";
import TablePagination from "./TablePagination";

type Props<T> = {
  items: readonly T[];
  /** Changes when filters or sorting change, so the visible page returns to the first page. */
  resetKey?: unknown;
  itemLabel?: string;
  className?: string;
  detail?: string;
  showSinglePage?: boolean;
  children: (rows: readonly T[]) => ReactNode;
};

/**
 * Renders a data table in a scroll viewport and pages its rows.
 * Every page shows 10 rows. Shorter lists stay on one page.
 */
export default function PagedTable<T>({
  items,
  resetKey,
  itemLabel = "results",
  className = "data-table-wrap",
  detail,
  showSinglePage = false,
  children,
}: Props<T>) {
  const paging = useClientTablePage(items, resetKey, MAX_TABLE_PAGE_SIZE);

  return (
    <>
      <div className={className} data-paginated-table>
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
        showSinglePage={showSinglePage}
      />
    </>
  );
}
