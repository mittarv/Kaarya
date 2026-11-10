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

export function filterTreeNodes<T extends OrgChartNodeLike>(
  nodes: T[] = [],
  nodesMap: Map<string, T>,
  filters: { dept?: string; location?: string; type?: string },
) {
  const safeNodes = Array.isArray(nodes) ? nodes : [];
  const { dept = "all", location = "all", type = "all" } = filters;
  const hasActiveFilters = dept !== "all" || location !== "all" || type !== "all";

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
    const matchLoc = location === "all" || node.workLocation === location;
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
