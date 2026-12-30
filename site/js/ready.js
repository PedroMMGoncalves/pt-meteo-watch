// Pages that stay out of the menus until the archive has something to show in them.

/** @param reports data/reports/index.json; @param summary data/comparison/summary.json. Either can be null. */
export function ready(reports, summary) {
  const pages = new Set();
  if (reports?.months?.length) pages.add("report");
  if (summary?.warnings?.results || Object.values(summary?.model ?? {}).some((k) => k?.results)) pages.add("compare");
  return pages;
}
