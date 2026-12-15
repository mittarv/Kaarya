export const pageForHistoryContext = (contextChanged: boolean, currentPage: number) =>
  contextChanged ? 1 : Math.max(1, currentPage);

export type PageResponse = { pagination: { page: number; totalPages: number } };

/** Fetch the requested page, clamping boundedly if the result set shrank meanwhile. */
export const fetchValidHistoryPage = async <T extends PageResponse>(
  fetchPage: (page: number) => Promise<T>,
  requestedPage: number,
) => {
  const fetchClamped = async (page: number, corrections: number): Promise<T> => {
    const result = await fetchPage(page);
    if (page <= result.pagination.totalPages) return result;
    if (corrections >= 3) return fetchPage(1);
    return fetchClamped(Math.max(1, result.pagination.totalPages), corrections + 1);
  };
  return fetchClamped(Math.max(1, requestedPage), 0);
};
