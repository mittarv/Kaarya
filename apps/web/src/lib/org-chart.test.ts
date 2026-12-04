import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildLocationFilterOptions,
  buildTreeMaps,
  countReportsBelow,
  expandPathToNode,
  filterTreeNodes,
  initialCompactCollapsed,
  splitTeam,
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

  it("labels similar Bengaluru locations separately and filters by the original assignment", () => {
    const nodes = [
      { ...sampleNodes[0], workLocation: "Bengaluru Office" },
      { ...sampleNodes[1], workLocation: "Bengaluru office" },
      { ...sampleNodes[2], workLocation: "Bengaluru office " },
      { ...sampleNodes[3], workLocation: "Bengaluru Office" },
      { ...sampleNodes[4], workLocation: "Bengaluru Whitefield" },
    ];
    const options = buildLocationFilterOptions(nodes);
    assert.deepEqual(options, [
      { value: "", label: "All Locations" },
      { value: "Bengaluru Office", label: "Bengaluru Office (Location 1)" },
      { value: "Bengaluru office", label: "Bengaluru Office (Location 2)" },
      { value: "Bengaluru office ", label: "Bengaluru Office (Location 3)" },
      { value: "Bengaluru Whitefield", label: "Bengaluru Whitefield" },
    ]);
    assert.deepEqual(buildLocationFilterOptions(nodes.toReversed()), options);

    const { nodesMap } = buildTreeMaps(nodes);
    const matches = options.slice(1).map(({ value }) => {
      const result = filterTreeNodes(nodes, nodesMap, { location: value });
      return Array.from(result.matchingNodeIds);
    });
    assert.deepEqual(matches, [["ceo", "dev"], ["vp"], ["lead"], ["orphan"]]);
    assert.equal(
      filterTreeNodes(nodes, nodesMap, { location: options[0].value }).hasActiveFilters,
      false,
    );
    assert.deepEqual(
      [
        ...filterTreeNodes(nodes, nodesMap, { location: options[1].value, dept: "d2" })
          .matchingNodeIds,
      ],
      ["dev"],
    );
  });

  it("keeps location labels and the all-locations option distinct from stored names", () => {
    const nodes = [
      { ...sampleNodes[0], workLocation: "Bengaluru Office" },
      { ...sampleNodes[1], workLocation: "Bengaluru\u00a0office" },
      { ...sampleNodes[2], workLocation: "Bengaluru Office (Location 1)" },
      { ...sampleNodes[3], workLocation: "All Locations" },
      { ...sampleNodes[4], workLocation: "all" },
    ];
    const options = buildLocationFilterOptions(nodes);
    assert.deepEqual(
      new Map(options.map(({ label, value }) => [label, value])),
      new Map([
        ["All Locations", ""],
        ["all", "all"],
        ["All Locations (Location 1)", "All Locations"],
        ["Bengaluru Office (Location 1)", "Bengaluru Office (Location 1)"],
        ["Bengaluru Office (Location 2)", "Bengaluru Office"],
        ["Bengaluru Office (Location 3)", "Bengaluru\u00a0office"],
      ]),
    );
    const { nodesMap } = buildTreeMaps(nodes);
    assert.deepEqual(
      [...filterTreeNodes(nodes, nodesMap, { location: "all" }).matchingNodeIds],
      ["orphan"],
    );
    assert.deepEqual(
      buildLocationFilterOptions([
        { ...sampleNodes[0], workLocation: null },
        { ...sampleNodes[1], workLocation: "  " },
      ]),
      [],
    );
  });

  it("splits a team into individual contributors and managers", () => {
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

  it("counts direct and indirect reports", () => {
    const { childrenMap } = buildTreeMaps(sampleNodes);
    assert.equal(countReportsBelow("ceo", childrenMap), 3);
    assert.equal(countReportsBelow("lead", childrenMap), 1);
    assert.equal(countReportsBelow("dev", childrenMap), 0);
    assert.equal(countReportsBelow("missing", childrenMap), 0);
  });

  it("keeps small organizations fully expanded", () => {
    const { childrenMap, rootNodes } = buildTreeMaps(sampleNodes);
    const collapsed = initialCompactCollapsed(
      rootNodes,
      childrenMap,
      new Set(),
      sampleNodes.length,
    );
    assert.equal(collapsed.size, 0);
  });

  it("collapses deep teams in large organizations except the kept path", () => {
    const { childrenMap, rootNodes } = buildTreeMaps(sampleNodes);
    const collapsed = initialCompactCollapsed(rootNodes, childrenMap, new Set(), 1000, {
      openDepth: 1,
    });
    assert.deepEqual([...collapsed].sort(), ["lead", "vp"]);

    const keepLead = initialCompactCollapsed(rootNodes, childrenMap, new Set(["lead"]), 1000, {
      openDepth: 1,
    });
    assert.deepEqual([...keepLead], ["vp"]);
  });

  it("puts team leaders ahead of unattached people at the top level", () => {
    const { childrenMap, rootNodes } = buildTreeMaps(sampleNodes);
    const { managers, members } = splitTeam(rootNodes, childrenMap);

    assert.deepEqual(
      [...managers, ...members].map((n) => n.membershipId),
      ["ceo", "orphan"],
    );
  });
});
