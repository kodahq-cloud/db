/** Preserves the exact total count or monotonic lower-bound (`minTotalCount`) across page navigation. */
export function resolvePaginationTotals(
  observedCount: number,
  hasMore: boolean,
  prevTotal?: number,
  prevMinTotal?: number
): { totalCount: number | undefined; minTotalCount: number } {
  const totalCount = !hasMore
    ? Math.max(prevTotal || 0, observedCount)
    : prevTotal !== undefined
    ? Math.max(prevTotal, observedCount)
    : undefined;
  const minTotalCount =
    totalCount !== undefined
      ? totalCount
      : Math.max(prevMinTotal || 0, hasMore ? observedCount + 1 : observedCount);
  return { totalCount, minTotalCount };
}
