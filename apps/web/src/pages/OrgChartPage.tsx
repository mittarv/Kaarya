import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type WheelEvent,
} from "react";
import {
  Building2,
  ChevronRight,
  ExternalLink,
  Filter,
  LayoutGrid,
  MapPin,
  Minus,
  Network,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  UserCheck,
  UserMinus,
  Users,
  X,
  Zap,
} from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import OrgChartCompactView from "../ui/OrgChartCompactView";
import { PersonAvatar } from "../ui/PersonAvatar";
import {
  buildTreeMaps,
  expandPathToNode,
  filterTreeNodes,
  initialCompactCollapsed,
} from "../lib/org-chart-utils";

export interface OrgChartNode {
  membershipId: string;
  userId: string;
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  avatarUrl: string | null;
  employeeNumber: string | null;
  departmentId: string | null;
  department: string | null;
  designationId: string | null;
  designation: string | null;
  workLocation: string | null;
  employmentType: string | null;
  reportsToMembershipId: string | null;
  isNew: boolean;
  isDepartmentHead: boolean;
  managerExited: boolean;
  directReportsCount: number;
}

export interface OrgChartDepartment {
  id: string;
  name: string;
  code: string | null;
  headMembershipId: string | null;
  headName: string | null;
  headAvatarUrl: string | null;
  memberCount: number;
}

export interface OrgChartAdminSummary {
  missingManagerCount: number;
  managerExitedCount: number;
  departmentsWithoutHeadCount: number;
}

export interface OrgChartData {
  nodes: OrgChartNode[];
  departments: OrgChartDepartment[];
  organization: {
    id: string;
    name: string;
    legalName: string | null;
    logoUrl: string | null;
  };
  currentUser: {
    membershipId: string | null;
    userId: string | null;
  };
  adminSummary: OrgChartAdminSummary | null;
}

interface Props {
  permissions?: string[];
  orgSlug?: string;
}

type ViewMode = "hierarchy" | "compact" | "department";

const VIEW_MODE_KEY = "hrms_org_chart_view";

// The canvas hierarchy view is kept but hidden; Compact View replaces it.
const HIERARCHY_VIEW_ENABLED = false;

const readViewMode = (): ViewMode => {
  const stored = localStorage.getItem(VIEW_MODE_KEY);
  if (stored === "department") return stored;
  if (stored === "hierarchy" && HIERARCHY_VIEW_ENABLED) return stored;
  return "compact";
};

export default function OrgChartPage({ permissions = [], orgSlug: propOrgSlug }: Props) {
  const navigate = useNavigate();
  const { orgSlug: paramOrgSlug } = useParams<{ orgSlug?: string }>();
  const orgSlug = propOrgSlug || paramOrgSlug || orgSlugFromUser(readUser()) || "";
  const { showError } = useAppSnackbar();

  const [data, setData] = useState<OrgChartData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [viewMode, setViewModeState] = useState<ViewMode>(readViewMode);
  const setViewMode = (mode: ViewMode) => {
    localStorage.setItem(VIEW_MODE_KEY, mode);
    setViewModeState(mode);
  };

  // Search & highlighting
  const [searchQuery, setSearchQuery] = useState("");
  const [highlightedNodeId, setHighlightedNodeId] = useState<string | null>(null);

  // Detail drawer
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  // Filters
  const [showFilters, setShowFilters] = useState(false);
  const [selectedDeptFilter, setSelectedDeptFilter] = useState<string>("all");
  const [selectedLocationFilter, setSelectedLocationFilter] = useState<string>("all");
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<string>("all");

  // Hierarchy expand / collapse state
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [compactCollapsedIds, setCompactCollapsedIds] = useState<Set<string>>(new Set());

  // Pan and zoom canvas state
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  const canvasRef = useRef<HTMLDivElement>(null);

  const canManagePeople = permissions.includes("people.edit");
  const canViewPeopleDetail = permissions.includes("people.read") || canManagePeople;

  // Load chart data
  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ success: true; data: OrgChartData }>("/api/org/org-chart");
      const chartData = res?.data;
      if (!chartData || !Array.isArray(chartData.nodes)) {
        throw new Error("Invalid organizational chart response format");
      }
      setData(chartData);

      // Default expand state: expand manager chain of logged-in user or top 2 levels
      const nodes = chartData.nodes;
      const { nodesMap, childrenMap, rootNodes } = buildTreeMaps(nodes);
      const toKeepExpanded = new Set<string>();

      if (chartData.currentUser?.membershipId) {
        const path = expandPathToNode(chartData.currentUser.membershipId, nodesMap);
        for (const id of path) {
          toKeepExpanded.add(id);
        }
        toKeepExpanded.add(chartData.currentUser.membershipId);
      }

      // Automatically collapse nodes deeper than level 2 if not in user's direct chain
      const initialCollapsed = new Set<string>();
      const collapseDeepNodes = (node: OrgChartNode, level: number) => {
        const children = childrenMap.get(node.membershipId) ?? [];
        if (level >= 2 && children.length > 0 && !toKeepExpanded.has(node.membershipId)) {
          initialCollapsed.add(node.membershipId);
        }
        for (const child of children) {
          collapseDeepNodes(child, level + 1);
        }
      };

      for (const root of rootNodes) {
        collapseDeepNodes(root, 0);
      }
      setCollapsedIds(initialCollapsed);
      setCompactCollapsedIds(
        initialCompactCollapsed(rootNodes, childrenMap, toKeepExpanded, nodes.length),
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load organizational chart";
      setError(msg);
      showError(msg);
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Build tree data structures
  const { rootNodes, childrenMap, nodesMap } = useMemo(() => {
    return buildTreeMaps(data?.nodes ?? []);
  }, [data]);

  // Filter calculation
  const hasActiveFilters =
    selectedDeptFilter !== "all" ||
    selectedLocationFilter !== "all" ||
    selectedTypeFilter !== "all";

  const { matchingNodeIds, pathToMatchIds } = useMemo(() => {
    if (!data?.nodes || !hasActiveFilters) {
      return { matchingNodeIds: new Set<string>(), pathToMatchIds: new Set<string>() };
    }
    return filterTreeNodes(data.nodes, nodesMap, {
      dept: selectedDeptFilter,
      location: selectedLocationFilter,
      type: selectedTypeFilter,
    });
  }, [
    data,
    hasActiveFilters,
    selectedDeptFilter,
    selectedLocationFilter,
    selectedTypeFilter,
    nodesMap,
  ]);

  // Unique filter options
  const filterOptions = useMemo(() => {
    if (!data?.nodes) return { locations: [], types: [] };
    const locations = Array.from(
      new Set(data.nodes.map((n) => n.workLocation).filter(Boolean) as string[]),
    ).sort();
    const types = Array.from(
      new Set(data.nodes.map((n) => n.employmentType).filter(Boolean) as string[]),
    ).sort();
    return { locations, types };
  }, [data]);

  // Search results
  const searchResults = useMemo(() => {
    if (!data?.nodes || !searchQuery.trim()) return [];
    const q = searchQuery.toLowerCase().trim();
    return data.nodes
      .filter((n) => {
        const nameMatch = n.name.toLowerCase().includes(q);
        const titleMatch = n.designation?.toLowerCase().includes(q);
        const empIdMatch = n.employeeNumber?.toLowerCase().includes(q);
        const deptMatch = n.department?.toLowerCase().includes(q);
        return nameMatch || titleMatch || empIdMatch || deptMatch;
      })
      .slice(0, 10);
  }, [data, searchQuery]);

  // Focus on a particular employee card
  const focusEmployee = useCallback(
    (membershipId: string) => {
      // Expand entire path to this employee
      const path = expandPathToNode(membershipId, nodesMap);
      const expandPath = (prev: Set<string>) => {
        const next = new Set(prev);
        for (const id of path) {
          next.delete(id);
        }
        return next;
      };
      setCollapsedIds(expandPath);
      setCompactCollapsedIds(expandPath);

      setHighlightedNodeId(membershipId);
      setSelectedNodeId(membershipId);
      setSearchQuery("");

      if (viewMode === "compact") {
        setTimeout(() => {
          const tile = document.getElementById(`occ-node-${membershipId}`);
          const wrap = tile?.closest(".occ-wrap");
          if (!tile || !(wrap instanceof HTMLElement)) return;
          const area = wrap.getBoundingClientRect();
          const box = tile.getBoundingClientRect();
          // Center within the part of the chart not covered by the details drawer
          // (25rem, capped at 90vw). On narrow screens the drawer covers it all anyway.
          const drawerWidth = Math.min(400, window.innerWidth * 0.9);
          const visibleRight =
            area.width - drawerWidth >= 320 ? area.right - drawerWidth : area.right;
          wrap.scrollBy({
            left: box.left + box.width / 2 - (area.left + (visibleRight - area.left) / 2),
            top: box.top + box.height / 2 - (area.top + area.height / 2),
            behavior: "smooth",
          });
        }, 120);
        return;
      }

      // Smooth scroll/center
      setTimeout(() => {
        const el = document.getElementById(`node-${membershipId}`);
        if (el && canvasRef.current) {
          const rect = el.getBoundingClientRect();
          const canvasRect = canvasRef.current.getBoundingClientRect();
          // Drawer is overlay on right (~400px)
          const drawerWidth = 400;
          const availableWidth =
            canvasRect.width > 768 ? canvasRect.width - drawerWidth : canvasRect.width;
          const targetCenterX = canvasRect.left + availableWidth / 2;
          const targetCenterY = canvasRect.top + canvasRect.height / 3;

          const currentCenterX = rect.left + rect.width / 2;
          const currentCenterY = rect.top + rect.height / 2;

          const deltaX = targetCenterX - currentCenterX;
          const deltaY = targetCenterY - currentCenterY;

          setPan((prev) => ({
            x: Math.round(prev.x + deltaX),
            y: Math.round(prev.y + deltaY),
          }));
        }
      }, 100);
    },
    [nodesMap, viewMode],
  );

  // My Position action
  const handleMyPosition = useCallback(() => {
    if (data?.currentUser.membershipId) {
      focusEmployee(data.currentUser.membershipId);
    }
  }, [data?.currentUser.membershipId, focusEmployee]);

  // Collapse / Expand toggle
  const toggleCollapse = useCallback((id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const toggleCompactCollapse = useCallback((id: string) => {
    setCompactCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const setActiveCollapsed = viewMode === "compact" ? setCompactCollapsedIds : setCollapsedIds;

  const handleExpandAll = () => {
    setActiveCollapsed(new Set());
  };

  const handleCollapseAll = () => {
    if (!data?.nodes) return;
    const allParentIds = new Set<string>();
    for (const node of data.nodes) {
      if (node.directReportsCount > 0) {
        allParentIds.add(node.membershipId);
      }
    }
    setActiveCollapsed(allParentIds);
  };

  // Canvas zoom & pan
  const onMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    setIsPanning(true);
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const onMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (!isPanning) return;
    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    setPan({
      x: panStartRef.current.panX + dx,
      y: panStartRef.current.panY + dy,
    });
  };

  const onMouseUp = () => {
    setIsPanning(false);
  };

  useEffect(() => {
    if (!isPanning) return;
    const onGlobalMouseUp = () => setIsPanning(false);
    window.addEventListener("mouseup", onGlobalMouseUp);
    return () => window.removeEventListener("mouseup", onGlobalMouseUp);
  }, [isPanning]);

  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const zoomFactor = e.deltaY < 0 ? 1.08 : 0.92;
    setZoom((curr) => Math.min(Math.max(curr * zoomFactor, 0.4), 1.8));
  };

  const handleZoomIn = () => setZoom((z) => Math.min(z + 0.15, 1.8));
  const handleZoomOut = () => setZoom((z) => Math.max(z - 0.15, 0.4));
  const handleResetZoom = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const selectedNode = selectedNodeId ? nodesMap.get(selectedNodeId) : null;
  const selectedNodeManager = selectedNode?.reportsToMembershipId
    ? nodesMap.get(selectedNode.reportsToMembershipId)
    : null;
  const selectedNodeReports = selectedNodeId ? (childrenMap.get(selectedNodeId) ?? []) : [];

  if (loading && !data) {
    return (
      <div className="oc-page">
        <div className="oc-loading-wrap">
          <LoadingMark label="Loading organizational chart..." />
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="oc-page">
        <div className="oc-error-box">
          <div className="oc-error-icon">
            <Network size={26} />
          </div>
          <h2 className="oc-title" style={{ marginBottom: "0.5rem" }}>
            Unable to load chart
          </h2>
          <p className="oc-subtitle" style={{ marginBottom: "1.25rem" }}>
            {error}
          </p>
          <Button variant="primary" onClick={() => void loadData()}>
            Try Again
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="oc-page">
      {/* Top Header & Toolbar */}
      <header className="oc-toolbar-header">
        <div className="oc-toolbar-row">
          {/* Title & View toggle */}
          <div className="oc-title-group">
            <div className="oc-title-icon-box">
              <Network size={20} />
            </div>
            <div>
              <h1 className="oc-title">Organizational Chart</h1>
              <p className="oc-subtitle">
                {data?.nodes.length ?? 0} active members across {data?.departments.length ?? 0}{" "}
                departments
              </p>
            </div>

            {/* View Mode Toggle */}
            <div className="oc-view-switch" role="tablist" aria-label="View mode">
              {HIERARCHY_VIEW_ENABLED ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "hierarchy"}
                  onClick={() => setViewMode("hierarchy")}
                  className={`oc-view-pill${viewMode === "hierarchy" ? " is-active" : ""}`}
                >
                  <Network size={14} />
                  <span>Hierarchy View</span>
                </button>
              ) : null}
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "compact"}
                onClick={() => setViewMode("compact")}
                className={`oc-view-pill${viewMode === "compact" ? " is-active" : ""}`}
              >
                <LayoutGrid size={14} />
                <span>Compact View</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "department"}
                onClick={() => setViewMode("department")}
                className={`oc-view-pill${viewMode === "department" ? " is-active" : ""}`}
              >
                <Building2 size={14} />
                <span>By Department</span>
              </button>
            </div>
          </div>

          {/* Search bar & Controls */}
          <div className="oc-actions-group">
            {/* Search Input */}
            <div className="oc-search-box">
              <Search size={16} className="oc-search-icon" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, ID, title..."
                className="oc-search-input"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="oc-search-clear"
                  title="Clear search"
                >
                  <X size={14} />
                </button>
              ) : null}

              {/* Live search dropdown */}
              {searchResults.length > 0 ? (
                <div className="oc-search-results">
                  {searchResults.map((emp) => (
                    <button
                      key={emp.membershipId}
                      type="button"
                      onClick={() => focusEmployee(emp.membershipId)}
                      className="oc-search-item"
                    >
                      <PersonAvatar
                        firstName={emp.firstName}
                        lastName={emp.lastName}
                        email={emp.email}
                        avatarUrl={emp.avatarUrl}
                        size="sm"
                      />
                      <div style={{ minWidth: 0, flex: "1 1 auto" }}>
                        <div className="oc-search-name">{emp.name}</div>
                        <div className="oc-search-role">
                          {emp.designation || "No title"}
                          {emp.department ? ` · ${emp.department}` : ""}
                        </div>
                      </div>
                      {emp.employeeNumber ? (
                        <span className="oc-search-id">{emp.employeeNumber}</span>
                      ) : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {/* Filter Toggle */}
            <button
              type="button"
              onClick={() => setShowFilters((s) => !s)}
              className={`oc-btn-tool${hasActiveFilters || showFilters ? " is-active" : ""}`}
            >
              <Filter size={14} />
              <span>Filters</span>
              {hasActiveFilters ? <span className="oc-filter-indicator" /> : null}
            </button>

            {/* My Position shortcut */}
            {data?.currentUser.membershipId ? (
              <button
                type="button"
                onClick={handleMyPosition}
                title="Center on my position"
                className="oc-btn-tool"
              >
                <Zap size={14} style={{ color: "#f59e0b" }} />
                <span>My position</span>
              </button>
            ) : null}

            {/* Tree expansion toggles (tree views only) */}
            {viewMode !== "department" ? (
              <div className="oc-expand-tools">
                <button
                  type="button"
                  onClick={handleExpandAll}
                  title="Expand all levels"
                  className="oc-expand-btn"
                >
                  Expand
                </button>
                <span style={{ color: "var(--line)" }}>/</span>
                <button
                  type="button"
                  onClick={handleCollapseAll}
                  title="Collapse all levels"
                  className="oc-expand-btn"
                >
                  Collapse
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {/* Filter bar collapsible drawer */}
        {showFilters ? (
          <div className="oc-filter-bar">
            {/* Department */}
            <div className="oc-filter-group">
              <span className="oc-filter-label">Department:</span>
              <select
                value={selectedDeptFilter}
                onChange={(e) => setSelectedDeptFilter(e.target.value)}
                className="oc-filter-select"
              >
                <option value="all">All Departments</option>
                {data?.departments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name} ({dept.memberCount})
                  </option>
                ))}
              </select>
            </div>

            {/* Work Location */}
            {filterOptions.locations.length > 0 ? (
              <div className="oc-filter-group">
                <span className="oc-filter-label">Location:</span>
                <select
                  value={selectedLocationFilter}
                  onChange={(e) => setSelectedLocationFilter(e.target.value)}
                  className="oc-filter-select"
                >
                  <option value="all">All Locations</option>
                  {filterOptions.locations.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {/* Employment Type */}
            {filterOptions.types.length > 0 ? (
              <div className="oc-filter-group">
                <span className="oc-filter-label">Type:</span>
                <select
                  value={selectedTypeFilter}
                  onChange={(e) => setSelectedTypeFilter(e.target.value)}
                  className="oc-filter-select"
                >
                  <option value="all">All Types</option>
                  {filterOptions.types.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {hasActiveFilters ? (
              <button
                type="button"
                onClick={() => {
                  setSelectedDeptFilter("all");
                  setSelectedLocationFilter("all");
                  setSelectedTypeFilter("all");
                }}
                className="oc-filter-clear"
              >
                Clear filters
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Admin indicators bar (HR / Admins with people.edit) */}
        {canManagePeople && data?.adminSummary ? (
          <div className="oc-admin-banner">
            <span className="oc-admin-title">
              <SlidersHorizontal size={13} style={{ color: "var(--muted)" }} />
              Admin checks:
            </span>
            {data.adminSummary.missingManagerCount > 0 ? (
              <span className="oc-admin-chip is-warning">
                <UserMinus size={13} />
                <span>
                  <strong>{data.adminSummary.missingManagerCount}</strong> employees without
                  reporting manager
                </span>
                <button
                  type="button"
                  onClick={() => navigate(orgSlug ? `/${orgSlug}/people` : "/login")}
                  className="oc-admin-chip-action"
                >
                  View
                </button>
              </span>
            ) : null}

            {data.adminSummary.managerExitedCount > 0 ? (
              <span className="oc-admin-chip is-danger">
                <UserCheck size={13} />
                <span>
                  <strong>{data.adminSummary.managerExitedCount}</strong> manager exited
                </span>
              </span>
            ) : null}

            {data.adminSummary.departmentsWithoutHeadCount > 0 ? (
              <span className="oc-admin-chip is-neutral">
                <Building2 size={13} />
                <span>
                  <strong>{data.adminSummary.departmentsWithoutHeadCount}</strong> departments
                  without head
                </span>
              </span>
            ) : null}
          </div>
        ) : null}
      </header>

      {/* Main Content Area */}
      <div style={{ flex: "1 1 auto", position: "relative", overflow: "hidden", display: "flex" }}>
        {viewMode === "hierarchy" ? (
          /* Hierarchy Interactive Canvas */
          <div
            ref={canvasRef}
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={onMouseUp}
            onWheel={onWheel}
            className={`oc-canvas-wrap${isPanning ? " is-panning" : ""}`}
          >
            {/* Zoom & Canvas controls overlay */}
            <div className="oc-zoom-bar">
              <button type="button" onClick={handleZoomIn} title="Zoom in" className="oc-zoom-btn">
                <Plus size={15} />
              </button>
              <span className="oc-zoom-pct">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                onClick={handleZoomOut}
                title="Zoom out"
                className="oc-zoom-btn"
              >
                <Minus size={15} />
              </button>
              <div className="oc-zoom-sep" />
              <button
                type="button"
                onClick={handleResetZoom}
                title="Fit / Reset canvas"
                className="oc-zoom-btn"
              >
                <RefreshCw size={13} />
              </button>
            </div>

            {/* Transformable Canvas */}
            <div
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: "center top",
                transition: isPanning ? "none" : "transform 0.28s cubic-bezier(0.16, 1, 0.3, 1)",
              }}
              className="oc-canvas-surface"
            >
              {/* If multiple roots, show Organization Entity Node on top */}
              {rootNodes.length > 1 ? (
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                  <div className="oc-entity-node">
                    {data?.organization.logoUrl ? (
                      <img src={data.organization.logoUrl} alt="" className="oc-entity-logo" />
                    ) : (
                      <div className="oc-entity-avatar">
                        {data?.organization.name[0]?.toUpperCase() ?? "O"}
                      </div>
                    )}
                    <div>
                      <div className="oc-entity-title">{data?.organization.name}</div>
                      <div className="oc-entity-badge">Company Entity Root</div>
                    </div>
                  </div>

                  {/* Vertical connector down from entity root */}
                  <div className="oc-stem-down" />

                  {/* Horizontal branches to root nodes */}
                  <div className="oc-branch-container">
                    {rootNodes.map((root, idx) => (
                      <div key={root.membershipId} className="oc-branch-item">
                        {/* Horizontal branch bar */}
                        {rootNodes.length > 1 ? (
                          <div
                            className={`oc-branch-bar ${
                              idx === 0
                                ? "is-first"
                                : idx === rootNodes.length - 1
                                  ? "is-last"
                                  : "is-middle"
                            }`}
                          />
                        ) : null}
                        {/* Vertical stem down to node card */}
                        <div className="oc-stem-down" />
                        <TreeBranchNode
                          node={root}
                          childrenMap={childrenMap}
                          collapsedIds={collapsedIds}
                          toggleCollapse={toggleCollapse}
                          onSelectNode={setSelectedNodeId}
                          selectedNodeId={selectedNodeId}
                          highlightedNodeId={highlightedNodeId}
                          hasActiveFilters={hasActiveFilters}
                          matchingNodeIds={matchingNodeIds}
                          pathToMatchIds={pathToMatchIds}
                          canManagePeople={canManagePeople}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              ) : rootNodes.length === 1 ? (
                <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
                  <TreeBranchNode
                    node={rootNodes[0]!}
                    childrenMap={childrenMap}
                    collapsedIds={collapsedIds}
                    toggleCollapse={toggleCollapse}
                    onSelectNode={setSelectedNodeId}
                    selectedNodeId={selectedNodeId}
                    highlightedNodeId={highlightedNodeId}
                    hasActiveFilters={hasActiveFilters}
                    matchingNodeIds={matchingNodeIds}
                    pathToMatchIds={pathToMatchIds}
                    canManagePeople={canManagePeople}
                  />
                </div>
              ) : (
                <div style={{ color: "var(--muted)", fontStyle: "italic", fontSize: "0.85rem" }}>
                  No active members found to display in the chart.
                </div>
              )}
            </div>
          </div>
        ) : viewMode === "compact" ? (
          <OrgChartCompactView
            rootNodes={rootNodes}
            childrenMap={childrenMap}
            nodesMap={nodesMap}
            organization={data?.organization}
            collapsedIds={compactCollapsedIds}
            toggleCollapse={toggleCompactCollapse}
            onSelectNode={setSelectedNodeId}
            selectedNodeId={selectedNodeId}
            highlightedNodeId={highlightedNodeId}
            currentMembershipId={data?.currentUser.membershipId ?? null}
            hasActiveFilters={hasActiveFilters}
            matchingNodeIds={matchingNodeIds}
            pathToMatchIds={pathToMatchIds}
            canManagePeople={canManagePeople}
            drawerOpen={Boolean(selectedNode)}
          />
        ) : (
          /* Department View */
          <div className="oc-dept-container">
            <div className="oc-dept-list">
              {data?.departments.map((dept) => {
                const deptMembers = (data?.nodes ?? []).filter((n) => n.departmentId === dept.id);
                return (
                  <div key={dept.id} className="oc-dept-card">
                    {/* Department Header */}
                    <div className="oc-dept-card-header">
                      <div className="oc-dept-header-left">
                        <div className="oc-dept-icon-box">
                          <Building2 size={20} />
                        </div>
                        <div>
                          <h2 className="oc-dept-name">
                            <span>{dept.name}</span>
                            {dept.code ? <span className="oc-dept-code">{dept.code}</span> : null}
                          </h2>
                          <div className="oc-dept-count">
                            {deptMembers.length} {deptMembers.length === 1 ? "member" : "members"}
                          </div>
                        </div>
                      </div>

                      {/* Head of Department display */}
                      {dept.headName ? (
                        <div className="oc-dept-head-box">
                          <PersonAvatar
                            firstName={dept.headName.split(" ")[0]}
                            lastName={dept.headName.split(" ").slice(1).join(" ")}
                            avatarUrl={dept.headAvatarUrl}
                            size="sm"
                          />
                          <div>
                            <div className="oc-dept-head-name">{dept.headName}</div>
                            <div className="oc-dept-head-role">Department Head</div>
                          </div>
                        </div>
                      ) : canManagePeople ? (
                        <span className="oc-admin-chip is-warning">
                          ⚠️ No Department Head Assigned
                        </span>
                      ) : null}
                    </div>

                    {/* Department Members Grid */}
                    <div className="oc-dept-members-grid">
                      {deptMembers.length > 0 ? (
                        deptMembers.map((member) => (
                          <button
                            key={member.membershipId}
                            type="button"
                            onClick={() => setSelectedNodeId(member.membershipId)}
                            className="oc-dept-member-item"
                          >
                            <PersonAvatar
                              firstName={member.firstName}
                              lastName={member.lastName}
                              email={member.email}
                              avatarUrl={member.avatarUrl}
                              size="md"
                            />
                            <div style={{ minWidth: 0, flex: "1 1 auto" }}>
                              <div className="oc-card-name">{member.name}</div>
                              <div className="oc-card-title">
                                {member.designation || "No title"}
                              </div>
                              {member.workLocation ? (
                                <div className="oc-card-location">
                                  <MapPin size={10} style={{ flexShrink: 0 }} />
                                  <span>{member.workLocation}</span>
                                </div>
                              ) : null}
                            </div>
                          </button>
                        ))
                      ) : (
                        <p
                          style={{
                            color: "var(--muted)",
                            fontStyle: "italic",
                            fontSize: "0.8rem",
                            margin: 0,
                          }}
                        >
                          No members currently assigned to this department.
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Unassigned Department members */}
              {(() => {
                const unassignedMembers = (data?.nodes ?? []).filter((n) => !n.departmentId);
                if (unassignedMembers.length === 0) return null;
                return (
                  <div className="oc-dept-card">
                    <div className="oc-dept-card-header">
                      <div>
                        <h2 className="oc-dept-name">
                          Unassigned Department ({unassignedMembers.length})
                        </h2>
                        <div className="oc-dept-count">
                          Employees not yet allocated to any department
                        </div>
                      </div>
                    </div>
                    <div className="oc-dept-members-grid">
                      {unassignedMembers.map((member) => (
                        <button
                          key={member.membershipId}
                          type="button"
                          onClick={() => setSelectedNodeId(member.membershipId)}
                          className="oc-dept-member-item"
                        >
                          <PersonAvatar
                            firstName={member.firstName}
                            lastName={member.lastName}
                            email={member.email}
                            avatarUrl={member.avatarUrl}
                            size="md"
                          />
                          <div style={{ minWidth: 0, flex: "1 1 auto" }}>
                            <div className="oc-card-name">{member.name}</div>
                            <div className="oc-card-title">{member.designation || "No title"}</div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {/* Side Detail Drawer (Employee Profile) */}
        {selectedNode ? (
          <aside className="oc-drawer">
            {/* Drawer Header */}
            <div className="oc-drawer-header">
              <span className="oc-drawer-title">Employee Details</span>
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                className="oc-drawer-close"
                title="Close drawer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Drawer Content */}
            <div className="oc-drawer-body">
              {/* Avatar & Core Profile */}
              <div className="oc-drawer-hero">
                <PersonAvatar
                  firstName={selectedNode.firstName}
                  lastName={selectedNode.lastName}
                  email={selectedNode.email}
                  avatarUrl={selectedNode.avatarUrl}
                  size="lg"
                />
                <div style={{ minWidth: 0, flex: "1 1 auto" }}>
                  <h3 className="oc-drawer-name">{selectedNode.name}</h3>
                  <p className="oc-drawer-designation">
                    {selectedNode.designation || "No job title"}
                  </p>
                  {selectedNode.employeeNumber ? (
                    <span className="oc-drawer-id">ID: {selectedNode.employeeNumber}</span>
                  ) : null}
                </div>
              </div>

              {/* Status & Badges */}
              <div className="oc-drawer-tags">
                {selectedNode.department ? (
                  <span className="oc-drawer-tag-dept">
                    <Building2 size={13} />
                    <span>{selectedNode.department}</span>
                  </span>
                ) : null}
                {selectedNode.employmentType ? (
                  <span className="oc-drawer-tag-type">{selectedNode.employmentType}</span>
                ) : null}
                {selectedNode.isNew ? (
                  <span
                    className="oc-tag-new"
                    style={{ fontSize: "0.72rem", padding: "0.2rem 0.5rem" }}
                  >
                    New Joiner
                  </span>
                ) : null}
                {selectedNode.isDepartmentHead ? (
                  <span className="oc-admin-chip is-neutral" style={{ fontSize: "0.72rem" }}>
                    Department Head
                  </span>
                ) : null}
                {selectedNode.managerExited ? (
                  <span
                    className="oc-tag-exited"
                    style={{ fontSize: "0.72rem", padding: "0.2rem 0.5rem" }}
                  >
                    Manager Exited
                  </span>
                ) : null}
              </div>

              {/* Contact & Location Info */}
              <div className="oc-drawer-section">
                <div className="oc-drawer-row">
                  <span className="oc-drawer-row-label">Work Email</span>
                  <a
                    href={`mailto:${selectedNode.email}`}
                    className="oc-drawer-row-link"
                    style={{ maxWidth: "12rem", overflow: "hidden", textOverflow: "ellipsis" }}
                  >
                    {selectedNode.email}
                  </a>
                </div>
                {selectedNode.workLocation ? (
                  <div className="oc-drawer-row">
                    <span className="oc-drawer-row-label">Location</span>
                    <span className="oc-drawer-row-val">{selectedNode.workLocation}</span>
                  </div>
                ) : null}
              </div>

              {/* Reporting Manager */}
              <div className="oc-drawer-section">
                <h4 className="oc-drawer-section-title">Reports To</h4>
                {selectedNodeManager ? (
                  <button
                    type="button"
                    onClick={() => focusEmployee(selectedNodeManager.membershipId)}
                    className="oc-person-btn"
                  >
                    <div
                      style={{ display: "flex", alignItems: "center", gap: "0.65rem", minWidth: 0 }}
                    >
                      <PersonAvatar
                        firstName={selectedNodeManager.firstName}
                        lastName={selectedNodeManager.lastName}
                        avatarUrl={selectedNodeManager.avatarUrl}
                        size="sm"
                      />
                      <div style={{ minWidth: 0 }}>
                        <div className="oc-card-name">{selectedNodeManager.name}</div>
                        <div className="oc-card-title">
                          {selectedNodeManager.designation || "No title"}
                        </div>
                      </div>
                    </div>
                    <ChevronRight size={16} style={{ color: "var(--muted)", flexShrink: 0 }} />
                  </button>
                ) : selectedNode.managerExited ? (
                  <div
                    className="oc-admin-chip is-danger"
                    style={{ width: "100%", boxSizing: "border-box" }}
                  >
                    ⚠️ Reporting manager has exited the company. A new manager should be assigned.
                  </div>
                ) : (
                  <p
                    style={{
                      color: "var(--muted)",
                      fontStyle: "italic",
                      fontSize: "0.78rem",
                      margin: 0,
                    }}
                  >
                    Top-level executive (no reporting manager).
                  </p>
                )}
              </div>

              {/* Direct Reports */}
              <div className="oc-drawer-section">
                <h4 className="oc-drawer-section-title">
                  Direct Reports ({selectedNodeReports.length})
                </h4>
                {selectedNodeReports.length > 0 ? (
                  <div style={{ maxHeight: "14rem", overflowY: "auto" }}>
                    {selectedNodeReports.map((report) => (
                      <button
                        key={report.membershipId}
                        type="button"
                        onClick={() => focusEmployee(report.membershipId)}
                        className="oc-person-btn"
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: "0.65rem",
                            minWidth: 0,
                          }}
                        >
                          <PersonAvatar
                            firstName={report.firstName}
                            lastName={report.lastName}
                            avatarUrl={report.avatarUrl}
                            size="sm"
                          />
                          <div style={{ minWidth: 0 }}>
                            <div className="oc-card-name">{report.name}</div>
                            <div className="oc-card-title">{report.designation || "No title"}</div>
                          </div>
                        </div>
                        <ChevronRight size={14} style={{ color: "var(--muted)", flexShrink: 0 }} />
                      </button>
                    ))}
                  </div>
                ) : (
                  <p
                    style={{
                      color: "var(--muted)",
                      fontStyle: "italic",
                      fontSize: "0.78rem",
                      margin: 0,
                    }}
                  >
                    No direct reports.
                  </p>
                )}
              </div>
            </div>

            {/* Drawer Footer Actions */}
            {canViewPeopleDetail ? (
              <div className="oc-drawer-footer">
                <Button
                  variant="primary"
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: "0.5rem",
                  }}
                  onClick={() =>
                    navigate(orgSlug ? `/${orgSlug}/people/${selectedNode.membershipId}` : "/login")
                  }
                >
                  <span>View Full Profile</span>
                  <ExternalLink size={14} />
                </Button>
              </div>
            ) : null}
          </aside>
        ) : null}
      </div>
    </div>
  );
}

// Subtree Branch Component for recursive tree rendering
interface TreeBranchProps {
  node: OrgChartNode;
  childrenMap: Map<string, OrgChartNode[]>;
  collapsedIds: Set<string>;
  toggleCollapse: (id: string) => void;
  onSelectNode: (id: string) => void;
  selectedNodeId: string | null;
  highlightedNodeId: string | null;
  hasActiveFilters: boolean;
  matchingNodeIds: Set<string>;
  pathToMatchIds: Set<string>;
  canManagePeople: boolean;
}

function TreeBranchNode({
  node,
  childrenMap,
  collapsedIds,
  toggleCollapse,
  onSelectNode,
  selectedNodeId,
  highlightedNodeId,
  hasActiveFilters,
  matchingNodeIds,
  pathToMatchIds,
  canManagePeople,
}: TreeBranchProps) {
  const children = childrenMap.get(node.membershipId) ?? [];
  const isCollapsed = collapsedIds.has(node.membershipId);
  const isSelected = selectedNodeId === node.membershipId;
  const isHighlighted = highlightedNodeId === node.membershipId;

  // Filter styles
  const isMatch = matchingNodeIds.has(node.membershipId);
  const isPath = pathToMatchIds.has(node.membershipId);
  const isFaded = hasActiveFilters && !isMatch && isPath;

  // Pagination for large teams (50+ direct reports)
  const [showAllLimit, setShowAllLimit] = useState(25);
  const visibleChildren = children.slice(0, showAllLimit);
  const remainingCount = children.length - visibleChildren.length;

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      {/* Node Card */}
      <div
        id={`node-${node.membershipId}`}
        onClick={(e) => {
          e.stopPropagation();
          onSelectNode(node.membershipId);
        }}
        className={`oc-card${isSelected ? " is-selected" : ""}${
          isHighlighted ? " is-highlighted" : ""
        }${isFaded ? " is-faded" : ""}`}
      >
        {/* Top Department Accent */}
        <div className="oc-card-top">
          {node.department ? (
            <span className="oc-dept-pill" title={node.department}>
              {node.department}
            </span>
          ) : (
            <span className="oc-dept-pill is-unassigned">Unassigned</span>
          )}

          {/* Badges */}
          <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
            {node.isNew ? <span className="oc-tag-new">NEW</span> : null}
            {canManagePeople && node.managerExited ? (
              <span title="Reporting manager has exited" className="oc-tag-exited">
                EXITED
              </span>
            ) : null}
          </div>
        </div>

        {/* Profile info */}
        <div className="oc-card-body">
          <PersonAvatar
            firstName={node.firstName}
            lastName={node.lastName}
            email={node.email}
            avatarUrl={node.avatarUrl}
            size="md"
          />
          <div className="oc-card-meta">
            <div className="oc-card-name" title={node.name}>
              {node.name}
            </div>
            <div className="oc-card-title" title={node.designation || "No title"}>
              {node.designation || "No title"}
            </div>
            {node.workLocation ? (
              <div className="oc-card-location" title={node.workLocation}>
                <MapPin size={10} style={{ flexShrink: 0 }} />
                <span>{node.workLocation}</span>
              </div>
            ) : null}
          </div>
        </div>

        {/* Reports Badge & Collapse Toggle */}
        {children.length > 0 ? (
          <div className="oc-card-bottom">
            <span className="oc-reports-badge">
              <Users size={12} />
              <span>
                {children.length} {children.length === 1 ? "report" : "reports"}
              </span>
            </span>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleCollapse(node.membershipId);
              }}
              className="oc-toggle-btn"
            >
              <span>{isCollapsed ? "Expand" : "Collapse"}</span>
              {isCollapsed ? <Plus size={11} /> : <Minus size={11} />}
            </button>
          </div>
        ) : null}
      </div>

      {/* Children Branches */}
      {children.length > 0 && !isCollapsed ? (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
          {/* Vertical stem down from parent card */}
          <div className="oc-stem-down" />

          {/* Children row */}
          <div className="oc-branch-container">
            {visibleChildren.map((child, idx) => (
              <div key={child.membershipId} className="oc-branch-item">
                {/* Horizontal branch bar */}
                {visibleChildren.length > 1 ? (
                  <div
                    className={`oc-branch-bar ${
                      idx === 0
                        ? "is-first"
                        : idx === visibleChildren.length - 1
                          ? "is-last"
                          : "is-middle"
                    }`}
                  />
                ) : null}
                {/* Vertical stem down to child card */}
                <div className="oc-stem-down" />

                <TreeBranchNode
                  node={child}
                  childrenMap={childrenMap}
                  collapsedIds={collapsedIds}
                  toggleCollapse={toggleCollapse}
                  onSelectNode={onSelectNode}
                  selectedNodeId={selectedNodeId}
                  highlightedNodeId={highlightedNodeId}
                  hasActiveFilters={hasActiveFilters}
                  matchingNodeIds={matchingNodeIds}
                  pathToMatchIds={pathToMatchIds}
                  canManagePeople={canManagePeople}
                />
              </div>
            ))}

            {/* Show all control for very large teams (50+ reports) */}
            {remainingCount > 0 ? (
              <div className="oc-branch-item" style={{ paddingTop: "1.5rem" }}>
                <button
                  type="button"
                  onClick={() => setShowAllLimit((prev) => prev + 50)}
                  className="oc-more-btn"
                >
                  +{remainingCount} more
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
