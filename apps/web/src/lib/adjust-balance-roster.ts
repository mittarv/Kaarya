export type RosterPagination = {
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
};

export type RosterPage<T> = { members: T[]; pagination: RosterPagination };

const expectedPages = ({ total, perPage }: RosterPagination) =>
  Math.max(1, Math.ceil(total / perPage));

export const isValidRosterPagination = (pagination: RosterPagination, expectedPage: number) =>
  Number.isSafeInteger(pagination.page) &&
  pagination.page === expectedPage &&
  Number.isSafeInteger(pagination.perPage) &&
  pagination.perPage > 0 &&
  Number.isSafeInteger(pagination.total) &&
  pagination.total >= 0 &&
  Number.isSafeInteger(pagination.totalPages) &&
  pagination.totalPages === expectedPages(pagination);

/** Load every page while rejecting inconsistent metadata or a failed intermediate page. */
export const loadCompleteRoster = async <T>(
  fetchPage: (page: number) => Promise<RosterPage<T>>,
  shouldContinue: () => boolean = () => true,
) => {
  if (!shouldContinue()) return [] as T[];
  const first = await fetchPage(1);
  if (!shouldContinue()) return [] as T[];
  const pagination = first.pagination;
  if (!isValidRosterPagination(pagination, 1)) throw new Error("Invalid employee roster response.");
  const members = [...first.members];
  const loadBatch = async (startPage: number): Promise<void> => {
    if (startPage > pagination.totalPages || !shouldContinue()) return;
    const pages = Array.from(
      { length: Math.min(8, pagination.totalPages - startPage + 1) },
      (_, index) => startPage + index,
    );
    const batch = await Promise.all(pages.map(fetchPage));
    if (!shouldContinue()) return;
    batch.forEach((next, index) => {
      const page = pages[index]!;
      if (
        !isValidRosterPagination(next.pagination, page) ||
        next.pagination.perPage !== pagination.perPage ||
        next.pagination.total !== pagination.total ||
        next.pagination.totalPages !== pagination.totalPages
      ) {
        throw new Error("Employee roster changed while loading. Please retry.");
      }
    });
    members.push(...batch.flatMap((next) => next.members));
    await loadBatch(startPage + pages.length);
  };
  if (!shouldContinue()) return [] as T[];
  await loadBatch(2);
  if (!shouldContinue()) return [] as T[];
  if (members.length !== pagination.total) throw new Error("Employee roster was incomplete.");
  return members;
};
