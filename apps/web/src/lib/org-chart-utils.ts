export interface OrgChartNodeLike {
  membershipId: string;
  reportsToMembershipId: string | null;
  departmentId: string | null;
  workLocation: string | null;
  employmentType: string | null;
}

export function buildTreeMaps<T extends OrgChartNodeLike>(nodes: T[] = []) {
  const safeNodes = Array.isArray(nodes) ? nodes : [];
  const nodesMap = new Map<string, T>();
  for (const node of safeNodes) {
    nodesMap.set(node.membershipId, node);
  }

  const childrenMap = new Map<string, T[]>();
  for (const node of safeNodes) {
    if (node.reportsToMembershipId && nodesMap.has(node.reportsToMembershipId)) {
      const list = childrenMap.get(node.reportsToMembershipId) ?? [];
      list.push(node);
      childrenMap.set(node.reportsToMembershipId, list);
    }
  }

  const rootNodes = safeNodes.filter(
    (node) => !node.reportsToMembershipId || !nodesMap.has(node.reportsToMembershipId),
  );

  return { nodesMap, childrenMap, rootNodes };
}

function normalizeLocationLabel(workLocation: string | null) {
  const label = workLocation?.normalize().replace(/\s+/g, " ").trim() ?? "";
  switch (label.toLowerCase()) {
    // Profile entries also use this spelling for the same office.
    case "benguluru office":
    case "bengaluru office":
      return "Bengaluru Office";
    default:
      return label;
  }
}

export function buildLocationFilterOptions(nodes: readonly OrgChartNodeLike[]) {
  const labels = new Set(nodes.map((node) => normalizeLocationLabel(node.workLocation)));
  const locations = new Map<string, string>();
  for (const label of [...labels].toSorted()) {
    const key = label.toLowerCase();
    if (key && !locations.has(key)) locations.set(key, label);
  }
  if (locations.size === 0) return [];

  let allLocationsLabel = "All Locations";
  while (locations.has(allLocationsLabel.toLowerCase())) {
    allLocationsLabel += " (Clear filter)";
  }
  return [
    { value: "", label: allLocationsLabel },
    ...Array.from(locations, ([value, label]) => ({ value, label })).toSorted((a, b) =>
      a.label.localeCompare(b.label, undefined, { numeric: true }),
    ),
  ];
}

export function filterTreeNodes<T extends OrgChartNodeLike>(
  nodes: T[] = [],
  nodesMap: Map<string, T>,
  filters: { dept?: string; location?: string; type?: string },
) {
  const safeNodes = Array.isArray(nodes) ? nodes : [];
  const { dept = "all", location = "", type = "all" } = filters;
  const locationKey = normalizeLocationLabel(location).toLowerCase();
  const hasActiveFilters = dept !== "all" || locationKey !== "" || type !== "all";

  if (!hasActiveFilters) {
    return {
      hasActiveFilters: false,
      matchingNodeIds: new Set<string>(),
      pathToMatchIds: new Set<string>(),
    };
  }

  const matching = new Set<string>();
  const pathToMatch = new Set<string>();

  for (const node of safeNodes) {
    const matchDept = dept === "all" || node.departmentId === dept;
    const matchLoc =
      locationKey === "" || normalizeLocationLabel(node.workLocation).toLowerCase() === locationKey;
    const matchType = type === "all" || node.employmentType === type;

    if (matchDept && matchLoc && matchType) {
      matching.add(node.membershipId);
      let current: T | undefined = node;
      while (current?.reportsToMembershipId && nodesMap.has(current.reportsToMembershipId)) {
        pathToMatch.add(current.reportsToMembershipId);
        current = nodesMap.get(current.reportsToMembershipId);
      }
    }
  }

  return {
    hasActiveFilters: true,
    matchingNodeIds: matching,
    pathToMatchIds: pathToMatch,
  };
}

/** Separates people who lead a team from individual contributors, keeping input order. */
export function splitTeam<T extends OrgChartNodeLike>(
  children: T[],
  childrenMap: Map<string, T[]>,
): { members: T[]; managers: T[] } {
  const members: T[] = [];
  const managers: T[] = [];
  for (const child of children) {
    if ((childrenMap.get(child.membershipId)?.length ?? 0) > 0) {
      managers.push(child);
    } else {
      members.push(child);
    }
  }
  return { members, managers };
}

/** Everyone below a person, direct and indirect. */
export function countReportsBelow<T extends OrgChartNodeLike>(
  nodeId: string,
  childrenMap: Map<string, T[]>,
): number {
  let total = 0;
  const seen = new Set<string>([nodeId]);
  const stack = [...(childrenMap.get(nodeId) ?? [])];
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (seen.has(next.membershipId)) continue;
    seen.add(next.membershipId);
    total += 1;
    stack.push(...(childrenMap.get(next.membershipId) ?? []));
  }
  return total;
}

/**
 * Initial collapse state for the compact chart. Small organizations open fully;
 * larger ones open to `openDepth` levels below the top leaders, except along
 * `keepOpen` (typically the signed-in user's reporting line).
 */
export function initialCompactCollapsed<T extends OrgChartNodeLike>(
  rootNodes: T[],
  childrenMap: Map<string, T[]>,
  keepOpen: Set<string>,
  totalCount: number,
  { expandAllUpTo = 60, openDepth = 2 }: { expandAllUpTo?: number; openDepth?: number } = {},
): Set<string> {
  const collapsed = new Set<string>();
  if (totalCount <= expandAllUpTo) return collapsed;
  const seen = new Set<string>();
  const stack = rootNodes.map((node) => ({ node, depth: 0 }));
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    if (seen.has(node.membershipId)) continue;
    seen.add(node.membershipId);
    const children = childrenMap.get(node.membershipId) ?? [];
    if (children.length === 0) continue;
    if (depth >= openDepth && !keepOpen.has(node.membershipId)) {
      collapsed.add(node.membershipId);
    }
    for (const child of children) stack.push({ node: child, depth: depth + 1 });
  }
  return collapsed;
}

export function expandPathToNode<T extends OrgChartNodeLike>(
  nodeId: string,
  nodesMap: Map<string, T>,
): Set<string> {
  const ancestors = new Set<string>();
  let cur: T | undefined = nodesMap.get(nodeId);
  while (cur?.reportsToMembershipId && nodesMap.has(cur.reportsToMembershipId)) {
    ancestors.add(cur.reportsToMembershipId);
    cur = nodesMap.get(cur.reportsToMembershipId);
  }
  return ancestors;
}
