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

/**
 * Compact view layout: people without reports are stacked as a team panel
 * under their manager, and managers nest below them as their own branch.
 */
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

export function teamColumns(memberCount: number): number {
  return memberCount > 8 ? 2 : 1;
}

export function countSubtree<T extends OrgChartNodeLike>(
  nodeId: string,
  childrenMap: Map<string, T[]>,
): number {
  let total = 1;
  const stack = [...(childrenMap.get(nodeId) ?? [])];
  const seen = new Set<string>([nodeId]);
  while (stack.length > 0) {
    const next = stack.pop()!;
    if (seen.has(next.membershipId)) continue;
    seen.add(next.membershipId);
    total += 1;
    stack.push(...(childrenMap.get(next.membershipId) ?? []));
  }
  return total;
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
