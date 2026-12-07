import { useEffect, useMemo, useState } from "react";
import { capTablePageSize, clampTablePage, sliceTablePage, tablePageCount } from "./table-page";

/**
 * Client-side page over an already filtered and sorted list.
 * `resetKey` should change when filters or sort change so the page returns to 1.
 * A smaller result set or page size clamps the current page instead of going blank.
 */
export function useClientTablePage<T>(items: readonly T[], resetKey?: unknown, pageSize = 10) {
  const size = capTablePageSize(pageSize);
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  const totalItems = items.length;
  const totalPages = tablePageCount(totalItems, size);
  const safePage = clampTablePage(page, totalItems, size);

  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  const rows = useMemo(() => sliceTablePage(items, safePage, size), [items, safePage, size]);

  return {
    page: safePage,
    setPage,
    pageSize: size,
    totalItems,
    totalPages,
    rows,
  };
}
