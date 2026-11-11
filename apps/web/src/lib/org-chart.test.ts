import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildTreeMaps,
  countSubtree,
  expandPathToNode,
  filterTreeNodes,
  splitTeam,
  teamColumns,
  type OrgChartNodeLike,
} from "./org-chart-utils";

describe("org-chart-utils", () => {
  const sampleNodes: OrgChartNodeLike[] = [
    {
      membershipId: "ceo",
      reportsToMembershipId: null,
      departmentId: "d1",
      workLocation: "Bangalore",
      employmentType: "Full-time",
    },
    {
      membershipId: "vp",
      reportsToMembershipId: "ceo",
      departmentId: "d2",
      workLocation: "Hyderabad",
      employmentType: "Full-time",
    },
    {
      membershipId: "lead",
      reportsToMembershipId: "vp",
      departmentId: "d2",
      workLocation: "Hyderabad",
      employmentType: "Contractor",
    },
    {
      membershipId: "dev",
      reportsToMembershipId: "lead",
      departmentId: "d2",
      workLocation: "Remote",
      employmentType: "Intern",
    },
    {
      membershipId: "orphan",
      reportsToMembershipId: "exited-mgr",
      departmentId: "d3",
      workLocation: "Remote",
      employmentType: "Full-time",
    },
  ];

  it("builds hierarchy tree maps and identifies roots", () => {
    const { nodesMap, childrenMap, rootNodes } = buildTreeMaps(sampleNodes);

    assert.equal(nodesMap.size, 5);
    assert.equal(rootNodes.length, 2); // 'ceo' and 'orphan' (whose manager is missing/exited)
    assert.deepEqual(rootNodes.map((n) => n.membershipId).sort(), ["ceo", "orphan"]);

    const vpChildren = childrenMap.get("vp");
    assert.equal(vpChildren?.length, 1);
    assert.equal(vpChildren?.[0]?.membershipId, "lead");

    const ceoChildren = childrenMap.get("ceo");
    assert.equal(ceoChildren?.length, 1);
    assert.equal(ceoChildren?.[0]?.membershipId, "vp");
  });

  it("expands ancestor path up to root for focused employee", () => {
    const { nodesMap } = buildTreeMaps(sampleNodes);
    const ancestors = expandPathToNode("dev", nodesMap);

    assert.equal(ancestors.size, 3);
    assert.ok(ancestors.has("lead"));
    assert.ok(ancestors.has("vp"));
    assert.ok(ancestors.has("ceo"));
  });

  it("filters tree and preserves path to matching employees", () => {
    const { nodesMap } = buildTreeMaps(sampleNodes);

    // Filter by location: Remote (matches 'dev' and 'orphan')
    const { hasActiveFilters, matchingNodeIds, pathToMatchIds } = filterTreeNodes(
      sampleNodes,
      nodesMap,
      { location: "Remote" },
    );

    assert.equal(hasActiveFilters, true);
    assert.equal(matchingNodeIds.size, 2);
    assert.ok(matchingNodeIds.has("dev"));
    assert.ok(matchingNodeIds.has("orphan"));

    // Ancestor path to 'dev' must include lead, vp, and ceo so reporting line is visible
    assert.ok(pathToMatchIds.has("lead"));
    assert.ok(pathToMatchIds.has("vp"));
    assert.ok(pathToMatchIds.has("ceo"));
    assert.equal(pathToMatchIds.has("dev"), false); // dev is in matchingNodeIds
  });

  it("splits a team into stacked members and branching managers", () => {
    const team: OrgChartNodeLike[] = [
      ...sampleNodes,
      {
        membershipId: "designer",
        reportsToMembershipId: "vp",
        departmentId: "d2",
        workLocation: "Remote",
        employmentType: "Full-time",
      },
    ];
    const { childrenMap } = buildTreeMaps(team);
    const { members, managers } = splitTeam(childrenMap.get("vp") ?? [], childrenMap);

    assert.deepEqual(
      managers.map((n) => n.membershipId),
      ["lead"],
    );
    assert.deepEqual(
      members.map((n) => n.membershipId),
      ["designer"],
    );
    assert.deepEqual(splitTeam([], childrenMap), { members: [], managers: [] });
  });

  it("splits large teams into two columns", () => {
    assert.equal(teamColumns(1), 1);
    assert.equal(teamColumns(8), 1);
    assert.equal(teamColumns(9), 2);
    assert.equal(teamColumns(40), 2);
  });

  it("counts everyone in a branch including the head", () => {
    const { childrenMap } = buildTreeMaps(sampleNodes);
    assert.equal(countSubtree("ceo", childrenMap), 4);
    assert.equal(countSubtree("lead", childrenMap), 2);
    assert.equal(countSubtree("dev", childrenMap), 1);
    assert.equal(countSubtree("missing", childrenMap), 1);
  });
});
