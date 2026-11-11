import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Building2,
  ChevronDown,
  Mail,
  MapPin,
  MousePointerClick,
  Network,
  UserRound,
  Users,
} from "lucide-react";
import { countReportsBelow, expandPathToNode, splitTeam } from "../lib/org-chart-utils";
import type { OrgChartData, OrgChartNode } from "../pages/OrgChartPage";
import { PersonAvatar } from "./PersonAvatar";

interface Props {
  rootNodes: OrgChartNode[];
  childrenMap: Map<string, OrgChartNode[]>;
  nodesMap: Map<string, OrgChartNode>;
  organization: OrgChartData["organization"] | undefined;
  collapsedIds: Set<string>;
  toggleCollapse: (id: string) => void;
  onSelectNode: (id: string) => void;
  selectedNodeId: string | null;
  highlightedNodeId: string | null;
  currentMembershipId: string | null;
  hasActiveFilters: boolean;
  matchingNodeIds: Set<string>;
  pathToMatchIds: Set<string>;
  canManagePeople: boolean;
  drawerOpen: boolean;
}

type Hover = { node: OrgChartNode; anchor: DOMRect };

interface TreeContext {
  childrenMap: Map<string, OrgChartNode[]>;
  collapsedIds: Set<string>;
  toggleCollapse: (id: string) => void;
  onSelectNode: (id: string) => void;
  selectedNodeId: string | null;
  highlightedNodeId: string | null;
  currentMembershipId: string | null;
  hasActiveFilters: boolean;
  matchingNodeIds: Set<string>;
  pathToMatchIds: Set<string>;
  /** People who must stay visible even when their list is trimmed. */
  pinnedIds: Set<string>;
  listLimits: Record<string, number>;
  showMore: (listKey: string) => void;
  showHover: (node: OrgChartNode, anchor: HTMLElement) => void;
  hideHover: () => void;
}

const CompactTreeContext = createContext<TreeContext | null>(null);

const useTree = () => {
  const ctx = useContext(CompactTreeContext);
  if (!ctx) throw new Error("Compact org chart tree rendered outside its provider");
  return ctx;
};

const HOVER_DELAY_MS = 90;
const LIST_LIMIT = 12;
const LIST_STEP = 24;
const ORG_LIST_KEY = "__organization__";

/** Team leads first, then individual contributors, each in their original order. */
const leadersFirst = (nodes: OrgChartNode[], childrenMap: Map<string, OrgChartNode[]>) => {
  const { managers, members } = splitTeam(nodes, childrenMap);
  return [...managers, ...members];
};

export default function OrgChartCompactView({
  rootNodes,
  childrenMap,
  nodesMap,
  organization,
  collapsedIds,
  toggleCollapse,
  onSelectNode,
  selectedNodeId,
  highlightedNodeId,
  currentMembershipId,
  hasActiveFilters,
  matchingNodeIds,
  pathToMatchIds,
  canManagePeople,
  drawerOpen,
}: Props) {
  const [hover, setHover] = useState<Hover | null>(null);
  const hoverTimer = useRef<number | null>(null);
  const [listLimits, setListLimits] = useState<Record<string, number>>({});

  const clearHoverTimer = () => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  };

  const showHover = useCallback((node: OrgChartNode, anchor: HTMLElement) => {
    clearHoverTimer();
    hoverTimer.current = window.setTimeout(() => {
      setHover({ node, anchor: anchor.getBoundingClientRect() });
      hoverTimer.current = null;
    }, HOVER_DELAY_MS);
  }, []);

  const hideHover = useCallback(() => {
    clearHoverTimer();
    setHover(null);
  }, []);

  const showMore = useCallback((listKey: string) => {
    setListLimits((prev) => ({ ...prev, [listKey]: (prev[listKey] ?? LIST_LIMIT) + LIST_STEP }));
  }, []);

  useEffect(() => {
    window.addEventListener("resize", hideHover);
    return () => {
      window.removeEventListener("resize", hideHover);
      clearHoverTimer();
    };
  }, [hideHover]);

  const pinnedIds = useMemo(() => {
    const pinned = new Set<string>();
    for (const id of [highlightedNodeId, selectedNodeId, currentMembershipId]) {
      if (!id || !nodesMap.has(id)) continue;
      pinned.add(id);
      for (const ancestor of expandPathToNode(id, nodesMap)) pinned.add(ancestor);
    }
    return pinned;
  }, [highlightedNodeId, selectedNodeId, currentMembershipId, nodesMap]);

  const tree = useMemo<TreeContext>(
    () => ({
      childrenMap,
      collapsedIds,
      toggleCollapse,
      onSelectNode,
      selectedNodeId,
      highlightedNodeId,
      currentMembershipId,
      hasActiveFilters,
      matchingNodeIds,
      pathToMatchIds,
      pinnedIds,
      listLimits,
      showMore,
      showHover,
      hideHover,
    }),
    [
      childrenMap,
      collapsedIds,
      toggleCollapse,
      onSelectNode,
      selectedNodeId,
      highlightedNodeId,
      currentMembershipId,
      hasActiveFilters,
      matchingNodeIds,
      pathToMatchIds,
      pinnedIds,
      listLimits,
      showMore,
      showHover,
      hideHover,
    ],
  );

  // Built once per data/state change so hovering does not re-render every tile.
  const chart = useMemo(
    () =>
      rootNodes.length > 0 ? (
        <div className="occ-branch">
          <div className="occ-org">
            {organization?.logoUrl ? (
              <img src={organization.logoUrl} alt="" className="occ-org-logo" />
            ) : (
              <span className="occ-org-logo is-mark" aria-hidden>
                <Building2 size={15} />
              </span>
            )}
            <span className="occ-org-copy">
              <strong>{organization?.name ?? "Organization"}</strong>
              <span>
                {nodesMap.size} {nodesMap.size === 1 ? "member" : "members"}
              </span>
            </span>
          </div>
          <Children listKey={ORG_LIST_KEY} nodes={rootNodes} />
        </div>
      ) : (
        <p className="occ-empty">No active members found to display in the chart.</p>
      ),
    [rootNodes, organization, nodesMap.size],
  );

  const hoverManager = hover?.node.reportsToMembershipId
    ? nodesMap.get(hover.node.reportsToMembershipId)
    : undefined;

  return (
    <CompactTreeContext.Provider value={tree}>
      <div className={`occ-wrap${drawerOpen ? " has-drawer" : ""}`} onScroll={hideHover}>
        <p className="occ-hint">
          <MousePointerClick size={13} aria-hidden />
          Hover a name to preview · click to open full details
        </p>
        <div className="occ-surface">{chart}</div>
      </div>
      {hover ? (
        <HoverCard
          node={hover.node}
          anchor={hover.anchor}
          manager={hoverManager}
          reportsCount={childrenMap.get(hover.node.membershipId)?.length ?? 0}
          teamSize={countReportsBelow(hover.node.membershipId, childrenMap)}
          canManagePeople={canManagePeople}
        />
      ) : null}
    </CompactTreeContext.Provider>
  );
}

/** A person and, to their right, everyone reporting to them. */
function Branch({ node }: { node: OrgChartNode }) {
  const { childrenMap, collapsedIds, hasActiveFilters } = useTree();
  const children = childrenMap.get(node.membershipId) ?? [];
  // While filtering, the matching people are what matters, so every branch on their path opens.
  const isOpen = hasActiveFilters || !collapsedIds.has(node.membershipId);

  return (
    <div className="occ-branch">
      <Tile node={node} />
      {children.length > 0 && isOpen ? (
        <Children listKey={node.membershipId} nodes={children} />
      ) : null}
    </div>
  );
}

function Children({ listKey, nodes }: { listKey: string; nodes: OrgChartNode[] }) {
  const {
    childrenMap,
    hasActiveFilters,
    matchingNodeIds,
    pathToMatchIds,
    pinnedIds,
    listLimits,
    showMore,
  } = useTree();
  const ordered = leadersFirst(nodes, childrenMap);

  let visible: OrgChartNode[];
  let hiddenCount = 0;
  if (hasActiveFilters) {
    visible = ordered.filter(
      (node) => matchingNodeIds.has(node.membershipId) || pathToMatchIds.has(node.membershipId),
    );
  } else {
    const limit = listLimits[listKey] ?? LIST_LIMIT;
    visible = ordered.filter((node, index) => index < limit || pinnedIds.has(node.membershipId));
    hiddenCount = ordered.length - visible.length;
  }

  if (visible.length === 0 && hiddenCount === 0) return null;

  return (
    <div className="occ-children">
      {visible.map((child) => (
        <div key={child.membershipId} className="occ-child">
          <Branch node={child} />
        </div>
      ))}
      {hiddenCount > 0 ? (
        <div className="occ-child">
          <button type="button" className="occ-more" onClick={() => showMore(listKey)}>
            <ChevronDown size={14} aria-hidden />
            Show {Math.min(hiddenCount, LIST_STEP)} more
            <span>{hiddenCount} hidden</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Tile({ node }: { node: OrgChartNode }) {
  const {
    childrenMap,
    collapsedIds,
    toggleCollapse,
    onSelectNode,
    selectedNodeId,
    highlightedNodeId,
    currentMembershipId,
    hasActiveFilters,
    matchingNodeIds,
    showHover,
    hideHover,
  } = useTree();
  const id = node.membershipId;
  const reports = childrenMap.get(id)?.length ?? 0;
  const isCollapsed = !hasActiveFilters && collapsedIds.has(id);
  const isMe = currentMembershipId === id;
  const className = [
    "occ-tile",
    reports > 0 ? "is-manager" : "",
    selectedNodeId === id ? "is-selected" : "",
    highlightedNodeId === id ? "is-highlighted" : "",
    isMe ? "is-me" : "",
    hasActiveFilters && !matchingNodeIds.has(id) ? "is-faded" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      id={`occ-node-${id}`}
      className={className}
      onMouseEnter={(event) => showHover(node, event.currentTarget)}
      onMouseLeave={hideHover}
    >
      <button
        type="button"
        className="occ-tile-main"
        aria-label={node.designation ? `${node.name}, ${node.designation}` : node.name}
        onClick={() => {
          hideHover();
          onSelectNode(id);
        }}
        onFocus={(event) => {
          const tile = event.currentTarget.parentElement;
          if (tile) showHover(node, tile);
        }}
        onBlur={hideHover}
      >
        <PersonAvatar
          firstName={node.firstName}
          lastName={node.lastName}
          email={node.email}
          avatarUrl={node.avatarUrl}
          size="sm"
        />
        <span className="occ-tile-name">{node.name}</span>
        {isMe ? <span className="occ-you">You</span> : null}
      </button>
      {reports > 0 ? (
        <button
          type="button"
          className={`occ-count${isCollapsed ? " is-collapsed" : ""}`}
          aria-expanded={!isCollapsed}
          aria-label={`${isCollapsed ? "Show" : "Hide"} ${reports} direct ${
            reports === 1 ? "report" : "reports"
          } of ${node.name}`}
          title={`${isCollapsed ? "Show" : "Hide"} ${reports} direct ${
            reports === 1 ? "report" : "reports"
          }`}
          onClick={() => {
            hideHover();
            toggleCollapse(id);
          }}
        >
          {isCollapsed ? `+${reports}` : reports}
        </button>
      ) : null}
    </div>
  );
}

interface HoverCardProps {
  node: OrgChartNode;
  anchor: DOMRect;
  manager: OrgChartNode | undefined;
  reportsCount: number;
  teamSize: number;
  canManagePeople: boolean;
}

const EDGE_PADDING = 10;
const ANCHOR_GAP = 12;

function HoverCard({
  node,
  anchor,
  manager,
  reportsCount,
  teamSize,
  canManagePeople,
}: HoverCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const card = ref.current;
    if (!card) return;
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const fitsRight = anchor.right + ANCHOR_GAP + width <= window.innerWidth - EDGE_PADDING;
    const fitsLeft = anchor.left - ANCHOR_GAP - width >= EDGE_PADDING;
    const preferred =
      fitsRight || !fitsLeft ? anchor.right + ANCHOR_GAP : anchor.left - ANCHOR_GAP - width;
    const left = Math.min(
      Math.max(preferred, EDGE_PADDING),
      window.innerWidth - width - EDGE_PADDING,
    );
    const top = Math.min(
      Math.max(anchor.top + anchor.height / 2 - height / 2, EDGE_PADDING),
      window.innerHeight - height - EDGE_PADDING,
    );
    setPosition({ top, left });
  }, [anchor, node.membershipId]);

  const managerLine = manager
    ? manager.name
    : node.managerExited
      ? "Manager has exited"
      : "Top of the organization";

  return (
    <div
      ref={ref}
      role="tooltip"
      className={`occ-hovercard${position ? " is-visible" : ""}`}
      style={position ?? { top: -9999, left: -9999 }}
    >
      <div className="occ-hc-head">
        <PersonAvatar
          firstName={node.firstName}
          lastName={node.lastName}
          email={node.email}
          avatarUrl={node.avatarUrl}
          size="lg"
        />
        <div className="occ-hc-ident">
          <div className="occ-hc-name">{node.name}</div>
          <div className="occ-hc-role">{node.designation || "No job title"}</div>
          {node.employeeNumber ? <span className="occ-hc-id">ID {node.employeeNumber}</span> : null}
        </div>
      </div>

      <div className="occ-hc-tags">
        {node.department ? (
          <span className="oc-dept-pill" title={node.department}>
            {node.department}
          </span>
        ) : (
          <span className="oc-dept-pill is-unassigned">No department</span>
        )}
        {node.employmentType ? <span className="occ-hc-chip">{node.employmentType}</span> : null}
        {node.isDepartmentHead ? <span className="occ-hc-chip is-head">Dept head</span> : null}
        {node.isNew ? <span className="oc-tag-new">NEW</span> : null}
        {canManagePeople && node.managerExited ? (
          <span className="oc-tag-exited">MANAGER EXITED</span>
        ) : null}
      </div>

      <dl className="occ-hc-rows">
        <div>
          <dt>
            <UserRound size={13} aria-hidden />
            Reports to
          </dt>
          <dd>{managerLine}</dd>
        </div>
        <div>
          <dt>
            <Users size={13} aria-hidden />
            Direct reports
          </dt>
          <dd>{reportsCount}</dd>
        </div>
        {teamSize > reportsCount ? (
          <div>
            <dt>
              <Network size={13} aria-hidden />
              Whole team
            </dt>
            <dd>{teamSize}</dd>
          </div>
        ) : null}
        {node.workLocation ? (
          <div>
            <dt>
              <MapPin size={13} aria-hidden />
              Location
            </dt>
            <dd>{node.workLocation}</dd>
          </div>
        ) : null}
        <div>
          <dt>
            <Mail size={13} aria-hidden />
            Email
          </dt>
          <dd title={node.email}>{node.email}</dd>
        </div>
      </dl>
    </div>
  );
}
