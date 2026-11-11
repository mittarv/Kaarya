import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { Building2, Mail, MapPin, MousePointerClick, UserRound, Users } from "lucide-react";
import { countSubtree, splitTeam, teamColumns } from "../lib/org-chart-utils";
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
  canManagePeople: boolean;
}

type Hover = { node: OrgChartNode; anchor: DOMRect };

interface TreeContext extends Omit<Props, "rootNodes" | "nodesMap" | "organization"> {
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

export default function OrgChartCompactView({ rootNodes, nodesMap, organization, ...tree }: Props) {
  const [hover, setHover] = useState<Hover | null>(null);
  const hoverTimer = useRef<number | null>(null);

  const clearHoverTimer = () => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  };

  const showHover = (node: OrgChartNode, anchor: HTMLElement) => {
    clearHoverTimer();
    hoverTimer.current = window.setTimeout(() => {
      setHover({ node, anchor: anchor.getBoundingClientRect() });
      hoverTimer.current = null;
    }, HOVER_DELAY_MS);
  };

  const hideHover = () => {
    clearHoverTimer();
    setHover(null);
  };

  useEffect(() => {
    window.addEventListener("resize", hideHover);
    return () => {
      window.removeEventListener("resize", hideHover);
      clearHoverTimer();
    };
  }, []);

  const hoverManager = hover?.node.reportsToMembershipId
    ? nodesMap.get(hover.node.reportsToMembershipId)
    : undefined;
  const { members: unplaced, managers: leaders } = splitTeam(rootNodes, tree.childrenMap);

  return (
    <CompactTreeContext.Provider value={{ ...tree, showHover, hideHover }}>
      <div className="occ-wrap" onScroll={hideHover}>
        <p className="occ-hint">
          <MousePointerClick size={13} aria-hidden />
          Hover a name to preview · click to open full details
        </p>
        <div className="occ-surface">
          {leaders.map((leader) => (
            <RootBlock key={leader.membershipId} node={leader} />
          ))}
          {unplaced.length > 0 ? (
            <section className="occ-unplaced" aria-label="Not in the reporting structure">
              <header className="occ-lane-caption">
                <span>
                  <UserRound size={13} aria-hidden />
                  {leaders.length > 0 ? "Not in the reporting structure" : organization?.name}
                </span>
                <span>
                  {unplaced.length} {unplaced.length === 1 ? "person" : "people"}
                </span>
              </header>
              <div
                className="occ-team"
                style={{ "--occ-cols": Math.min(unplaced.length, 5) } as CSSProperties}
              >
                {unplaced.map((member) => (
                  <Tile key={member.membershipId} node={member} />
                ))}
              </div>
            </section>
          ) : null}
          {rootNodes.length === 0 ? (
            <p className="occ-empty">No active members found to display in the chart.</p>
          ) : null}
        </div>
      </div>
      {hover ? (
        <HoverCard
          node={hover.node}
          anchor={hover.anchor}
          manager={hoverManager}
          reportsCount={tree.childrenMap.get(hover.node.membershipId)?.length ?? 0}
          canManagePeople={tree.canManagePeople}
        />
      ) : null}
    </CompactTreeContext.Provider>
  );
}

/** A top-level leader, with each direct report as a lane that wraps to fit the screen. */
function RootBlock({ node }: { node: OrgChartNode }) {
  const { childrenMap, collapsedIds } = useTree();
  const children = childrenMap.get(node.membershipId) ?? [];
  const { members, managers } = splitTeam(children, childrenMap);

  return (
    <div className="occ-root">
      <Tile node={node} />
      {children.length > 0 && !collapsedIds.has(node.membershipId) ? (
        <>
          <div className="occ-stem" />
          <div className="occ-lanes">
            {members.length > 0 ? (
              <section className="occ-lane">
                <header className="occ-lane-caption">
                  <span>
                    <Users size={13} aria-hidden />
                    Direct team
                  </span>
                  <span>{members.length}</span>
                </header>
                <Team members={members} />
              </section>
            ) : null}
            {managers.map((manager) => (
              <section key={manager.membershipId} className="occ-lane">
                <header className="occ-lane-caption">
                  <span title={manager.department ?? undefined}>
                    <Building2 size={13} aria-hidden />
                    {manager.department ?? "No department"}
                  </span>
                  <span>{countSubtree(manager.membershipId, childrenMap)} people</span>
                </header>
                <Tile node={manager} />
                <Reports node={manager} />
              </section>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

/** Reports of a manager inside a lane, drawn as an indented tree. */
function Reports({ node }: { node: OrgChartNode }) {
  const { childrenMap, collapsedIds } = useTree();
  const children = childrenMap.get(node.membershipId) ?? [];
  if (children.length === 0 || collapsedIds.has(node.membershipId)) return null;
  const { members, managers } = splitTeam(children, childrenMap);

  return (
    <div className="occ-tree">
      {members.length > 0 ? (
        <div className="occ-tree-item">
          <Team members={members} />
        </div>
      ) : null}
      {managers.map((manager) => (
        <div key={manager.membershipId} className="occ-tree-item">
          <Tile node={manager} />
          <Reports node={manager} />
        </div>
      ))}
    </div>
  );
}

function Team({ members }: { members: OrgChartNode[] }) {
  return (
    <div
      className="occ-team"
      style={{ "--occ-cols": teamColumns(members.length) } as CSSProperties}
    >
      {members.map((member) => (
        <Tile key={member.membershipId} node={member} />
      ))}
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
  const isCollapsed = collapsedIds.has(id);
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
  canManagePeople: boolean;
}

const EDGE_PADDING = 10;
const ANCHOR_GAP = 12;

function HoverCard({ node, anchor, manager, reportsCount, canManagePeople }: HoverCardProps) {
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
