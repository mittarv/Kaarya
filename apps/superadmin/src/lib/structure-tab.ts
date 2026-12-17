export const STRUCTURE_TABS = [
  "departments",
  "titles",
  "levels",
  "employeeTypes",
  "costCenters",
  "revenueCenters",
  "businessUnits",
] as const;

export type StructureTab = (typeof STRUCTURE_TABS)[number];

/** Reads `?tab=` so Organization structure opens on the requested catalog. */
export const structureTabFromSearch = (search: string): StructureTab => {
  const raw = search.startsWith("?") ? search.slice(1) : search;
  const value = new URLSearchParams(raw).get("tab");
  return (STRUCTURE_TABS as readonly string[]).includes(value ?? "")
    ? (value as StructureTab)
    : "departments";
};
