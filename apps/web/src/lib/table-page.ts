/** No table page shows more than this many data rows. */
export const MAX_TABLE_PAGE_SIZE = 10;

export function capTablePageSize(pageSize: number): number {
  if (!Number.isFinite(pageSize)) return 1;
  return Math.min(MAX_TABLE_PAGE_SIZE, Math.max(1, Math.floor(pageSize)));
}

export function tablePageCount(totalItems: number, pageSize: number): number {
  const size = capTablePageSize(pageSize);
  const total = Math.max(0, Number.isFinite(totalItems) ? Math.floor(totalItems) : 0);
  return Math.max(1, Math.ceil(total / size));
}

/** Keeps the current page inside the pages that exist for this result set. */
export function clampTablePage(page: number, totalItems: number, pageSize: number): number {
  const totalPages = tablePageCount(totalItems, pageSize);
  const raw = Number.isFinite(page) ? Math.floor(page) : 1;
  return Math.min(Math.max(1, raw), totalPages);
}

export function sliceTablePage<T>(items: readonly T[], page: number, pageSize: number): T[] {
  const size = capTablePageSize(pageSize);
  const safePage = clampTablePage(page, items.length, size);
  const start = (safePage - 1) * size;
  return items.slice(start, start + size);
}
