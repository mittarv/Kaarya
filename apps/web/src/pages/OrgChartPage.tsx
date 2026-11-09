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
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";
import { buildTreeMaps, expandPathToNode, filterTreeNodes } from "../lib/org-chart-utils";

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

export default function OrgChartPage({ permissions = [] }: Props) {
  const navigate = useNavigate();
  const { showError } = useAppSnackbar();

  const [data, setData] = useState<OrgChartData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // View state: "hierarchy" or "department"
  const [viewMode, setViewMode] = useState<"hierarchy" | "department">("hierarchy");

  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDeptFilter, setSelectedDeptFilter] = useState<string>("all");
  const [selectedLocationFilter, setSelectedLocationFilter] = useState<string>("all");
  const [selectedTypeFilter, setSelectedTypeFilter] = useState<string>("all");
  const [showFilters, setShowFilters] = useState(false);

  // Focus & selection
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [highlightedNodeId, setHighlightedNodeId] = useState<string | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());

  // Canvas pan & zoom
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const startPanRef = useRef({ x: 0, y: 0 });
  const canvasRef = useRef<HTMLDivElement>(null);

  const canManagePeople = permissions.includes("people.edit");
  const canViewPeopleDetail = permissions.includes("people.read");

  // Load org chart data from API
  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await api<{ success: true; data: OrgChartData }>("/api/org/org-chart");
      setData(res.data);
    } catch (err) {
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

  // Tree maps: nodesMap, childrenMap, rootNodes
  const { nodesMap, childrenMap, rootNodes } = useMemo(() => {
    return buildTreeMaps(data?.nodes ?? []);
  }, [data?.nodes]);

  // Available filter options
  const filterOptions = useMemo(() => {
    const locations = new Set<string>();
    const types = new Set<string>();
    for (const node of data?.nodes ?? []) {
      if (node.workLocation) locations.add(node.workLocation);
      if (node.employmentType) types.add(node.employmentType);
    }
    return {
      locations: Array.from(locations).sort(),
      types: Array.from(types).sort(),
    };
  }, [data?.nodes]);

  const { hasActiveFilters, matchingNodeIds, pathToMatchIds } = useMemo(() => {
    return filterTreeNodes(data?.nodes ?? [], nodesMap, {
      dept: selectedDeptFilter,
      location: selectedLocationFilter,
      type: selectedTypeFilter,
    });
  }, [data?.nodes, nodesMap, selectedDeptFilter, selectedLocationFilter, selectedTypeFilter]);

  // Search results
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || !data?.nodes) return [];
    return data.nodes
      .filter(
        (n) =>
          n.name.toLowerCase().includes(q) ||
          (n.employeeNumber && n.employeeNumber.toLowerCase().includes(q)) ||
          (n.designation && n.designation.toLowerCase().includes(q)) ||
          (n.department && n.department.toLowerCase().includes(q)),
      )
      .slice(0, 10);
  }, [data?.nodes, searchQuery]);

  // Initial expand to show logged-in user's chain
  useEffect(() => {
    if (!data?.nodes.length) return;
    const currentMemberId = data.currentUser.membershipId;
    const newCollapsed = new Set<string>();

    // By default, collapse nodes at level 3 and deeper to keep chart clean for 2000+ employees
    const collapseDeepNodes = (node: OrgChartNode, level: number) => {
      const children = childrenMap.get(node.membershipId) ?? [];
      if (level >= 2 && children.length > 0) {
        newCollapsed.add(node.membershipId);
      }
      for (const child of children) {
        collapseDeepNodes(child, level + 1);
      }
    };

    for (const root of rootNodes) {
      collapseDeepNodes(root, 0);
    }

    // Ensure path to current logged-in employee is expanded
    if (currentMemberId && nodesMap.has(currentMemberId)) {
      let cur: OrgChartNode | undefined = nodesMap.get(currentMemberId);
      while (cur?.reportsToMembershipId) {
        newCollapsed.delete(cur.reportsToMembershipId);
        cur = nodesMap.get(cur.reportsToMembershipId);
      }
      // Also expand direct reports of current user
      newCollapsed.delete(currentMemberId);
    }

    setCollapsedIds(newCollapsed);
  }, [childrenMap, data?.currentUser.membershipId, data?.nodes.length, nodesMap, rootNodes]);

  // Toggle collapse for a node
  const toggleCollapse = useCallback((membershipId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(membershipId)) {
        next.delete(membershipId);
      } else {
        next.add(membershipId);
      }
      return next;
    });
  }, []);

  // Expand all (up to 3 levels)
  const handleExpandAll = () => {
    setCollapsedIds(new Set());
  };

  // Collapse all below root level
  const handleCollapseAll = () => {
    const allParentIds = new Set<string>();
    for (const [parentId, children] of childrenMap.entries()) {
      if (children.length > 0) {
        allParentIds.add(parentId);
      }
    }
    setCollapsedIds(allParentIds);
  };

  // Zoom controls
  const handleZoomIn = () => setZoom((z) => Math.min(1.8, Number((z + 0.15).toFixed(2))));
  const handleZoomOut = () => setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))));
  const handleResetZoom = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  // Center on logged-in user
  const handleMyPosition = useCallback(() => {
    const currentMemberId = data?.currentUser.membershipId;
    if (!currentMemberId || !nodesMap.has(currentMemberId)) return;

    // Expand path to user
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      for (const id of expandPathToNode(currentMemberId, nodesMap)) {
        next.delete(id);
      }
      return next;
    });

    setHighlightedNodeId(currentMemberId);
    setSelectedNodeId(currentMemberId);
    setPan({ x: 0, y: 50 });
    setZoom(1);

    setTimeout(() => {
      const el = document.getElementById(`node-${currentMemberId}`);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
      }
    }, 150);
  }, [data?.currentUser.membershipId, nodesMap]);

  // Center on any employee from search result or manager click
  const focusEmployee = useCallback(
    (membershipId: string) => {
      if (!nodesMap.has(membershipId)) return;

      // Expand all ancestors
      setCollapsedIds((prev) => {
        const next = new Set(prev);
        for (const id of expandPathToNode(membershipId, nodesMap)) {
          next.delete(id);
        }
        return next;
      });

      setHighlightedNodeId(membershipId);
      setSelectedNodeId(membershipId);
      setSearchQuery("");

      setTimeout(() => {
        const el = document.getElementById(`node-${membershipId}`);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
        }
      }, 150);
    },
    [nodesMap],
  );

  // Pan canvas via drag
  const onMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return; // primary click only
    setIsPanning(true);
    startPanRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
  };

  const onMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (!isPanning) return;
    setPan({
      x: e.clientX - startPanRef.current.x,
      y: e.clientY - startPanRef.current.y,
    });
  };

  const onMouseUp = () => setIsPanning(false);

  // Wheel zoom
  const onWheel = (e: WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.08 : -0.08;
      setZoom((z) => Math.min(1.8, Math.max(0.4, Number((z + delta).toFixed(2)))));
    }
  };

  // Selected employee detail
  const selectedNode = selectedNodeId ? nodesMap.get(selectedNodeId) : null;
  const selectedNodeReports = selectedNodeId ? (childrenMap.get(selectedNodeId) ?? []) : [];
  const selectedNodeManager = selectedNode?.reportsToMembershipId
    ? nodesMap.get(selectedNode.reportsToMembershipId)
    : null;

  if (loading && !data) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[480px]">
        <LoadingMark label="Loading organizational chart..." />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="p-8 text-center max-w-lg mx-auto">
        <div className="w-12 h-12 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto mb-4">
          <Network size={24} />
        </div>
        <h2 className="text-lg font-semibold text-slate-900 mb-2">Unable to load chart</h2>
        <p className="text-sm text-slate-500 mb-6">{error}</p>
        <Button variant="primary" onClick={() => void loadData()}>
          Try Again
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-[calc(100vh-64px)] overflow-hidden bg-slate-50 relative">
      {/* Top Header & Toolbar */}
      <div className="flex-none bg-white border-b border-slate-200 px-6 py-3.5 z-20 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          {/* Title & View toggle */}
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <div className="w-9 h-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <Network size={20} />
              </div>
              <div>
                <h1 className="text-base font-bold text-slate-900 leading-tight">
                  Organizational Chart
                </h1>
                <p className="text-xs text-slate-500">
                  {data?.nodes.length ?? 0} active members across {data?.departments.length ?? 0}{" "}
                  departments
                </p>
              </div>
            </div>

            {/* View Mode Toggle */}
            <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 ml-2">
              <button
                type="button"
                onClick={() => setViewMode("hierarchy")}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-all ${
                  viewMode === "hierarchy"
                    ? "bg-white text-indigo-600 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Network size={14} />
                  Hierarchy View
                </span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("department")}
                className={`px-3 py-1 text-xs font-semibold rounded-md transition-all ${
                  viewMode === "department"
                    ? "bg-white text-indigo-600 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Building2 size={14} />
                  By Department
                </span>
              </button>
            </div>
          </div>

          {/* Search bar & Controls */}
          <div className="flex items-center gap-3">
            {/* Search Input */}
            <div className="relative w-64 md:w-72">
              <Search
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, ID, title..."
                className="w-full pl-9 pr-8 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-indigo-500 focus:bg-white transition-all"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X size={14} />
                </button>
              ) : null}

              {/* Live search dropdown */}
              {searchResults.length > 0 ? (
                <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-lg shadow-lg z-50 max-h-80 overflow-y-auto divide-y divide-slate-100">
                  {searchResults.map((emp) => (
                    <button
                      key={emp.membershipId}
                      type="button"
                      onClick={() => focusEmployee(emp.membershipId)}
                      className="w-full px-3 py-2 text-left hover:bg-indigo-50/60 flex items-center gap-2.5 transition-colors"
                    >
                      <PersonAvatar
                        firstName={emp.firstName}
                        lastName={emp.lastName}
                        email={emp.email}
                        avatarUrl={emp.avatarUrl}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {emp.name}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {emp.designation || "No title"}
                          {emp.department ? ` · ${emp.department}` : ""}
                        </div>
                      </div>
                      {emp.employeeNumber ? (
                        <span className="text-[10px] font-mono text-slate-400">
                          {emp.employeeNumber}
                        </span>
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
              className={`p-1.5 text-xs font-medium rounded-lg border flex items-center gap-1.5 transition-all ${
                hasActiveFilters || showFilters
                  ? "bg-indigo-50 border-indigo-200 text-indigo-700"
                  : "bg-white border-slate-300 text-slate-700 hover:bg-slate-50"
              }`}
            >
              <Filter size={15} />
              <span className="hidden sm:inline">Filters</span>
              {hasActiveFilters ? <span className="w-2 h-2 rounded-full bg-indigo-600" /> : null}
            </button>

            {/* My Position shortcut */}
            {data?.currentUser.membershipId ? (
              <button
                type="button"
                onClick={handleMyPosition}
                title="Center on my position"
                className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 shadow-2xs"
              >
                <Zap size={14} className="text-amber-500" />
                <span>My position</span>
              </button>
            ) : null}

            {/* Tree expansion toggles (hierarchy view only) */}
            {viewMode === "hierarchy" ? (
              <div className="flex items-center gap-1 border-l border-slate-200 pl-3">
                <button
                  type="button"
                  onClick={handleExpandAll}
                  title="Expand all levels"
                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md text-xs font-medium"
                >
                  Expand
                </button>
                <span className="text-slate-300">/</span>
                <button
                  type="button"
                  onClick={handleCollapseAll}
                  title="Collapse all levels"
                  className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md text-xs font-medium"
                >
                  Collapse
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {/* Filter bar collapsible drawer */}
        {showFilters ? (
          <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center gap-3">
            {/* Department */}
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-slate-500">Department:</span>
              <select
                value={selectedDeptFilter}
                onChange={(e) => setSelectedDeptFilter(e.target.value)}
                className="text-xs border border-slate-300 rounded-md px-2 py-1 bg-white focus:outline-hidden focus:ring-1 focus:ring-indigo-500"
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
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-slate-500">Location:</span>
                <select
                  value={selectedLocationFilter}
                  onChange={(e) => setSelectedLocationFilter(e.target.value)}
                  className="text-xs border border-slate-300 rounded-md px-2 py-1 bg-white focus:outline-hidden focus:ring-1 focus:ring-indigo-500"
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
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-slate-500">Type:</span>
                <select
                  value={selectedTypeFilter}
                  onChange={(e) => setSelectedTypeFilter(e.target.value)}
                  className="text-xs border border-slate-300 rounded-md px-2 py-1 bg-white focus:outline-hidden focus:ring-1 focus:ring-indigo-500"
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
                className="text-xs text-indigo-600 hover:text-indigo-800 font-medium ml-auto"
              >
                Clear filters
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Admin indicators bar (HR / Admins with people.edit) */}
        {canManagePeople && data?.adminSummary ? (
          <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-slate-700 flex items-center gap-1">
              <SlidersHorizontal size={13} className="text-slate-500" />
              Admin checks:
            </span>
            {data.adminSummary.missingManagerCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-0.5 rounded-full">
                <UserMinus size={13} className="text-amber-600" />
                <span>
                  <strong>{data.adminSummary.missingManagerCount}</strong> employees without
                  reporting manager
                </span>
                <button
                  type="button"
                  onClick={() => navigate("/app/people?view=directory")}
                  className="underline font-medium hover:text-amber-950 ml-1"
                >
                  View
                </button>
              </span>
            ) : null}

            {data.adminSummary.managerExitedCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 bg-rose-50 text-rose-800 border border-rose-200 px-2.5 py-0.5 rounded-full">
                <UserCheck size={13} className="text-rose-600" />
                <span>
                  <strong>{data.adminSummary.managerExitedCount}</strong> manager exited
                </span>
              </span>
            ) : null}

            {data.adminSummary.departmentsWithoutHeadCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 bg-slate-100 text-slate-700 border border-slate-200 px-2.5 py-0.5 rounded-full">
                <Building2 size={13} className="text-slate-500" />
                <span>
                  <strong>{data.adminSummary.departmentsWithoutHeadCount}</strong> departments
                  without head
                </span>
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Main Content Area */}
      <div className="flex-1 relative overflow-hidden flex">
        {viewMode === "hierarchy" ? (
          /* Hierarchy Interactive Canvas */
          <div
            ref={canvasRef}
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={onMouseUp}
            onWheel={onWheel}
            className={`flex-1 h-full overflow-hidden relative ${
              isPanning ? "cursor-grabbing" : "cursor-grab"
            }`}
          >
            {/* Zoom & Canvas controls overlay */}
            <div className="absolute bottom-5 left-5 z-20 flex items-center gap-1 bg-white border border-slate-200 rounded-lg shadow-md p-1">
              <button
                type="button"
                onClick={handleZoomIn}
                title="Zoom in"
                className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md"
              >
                <Plus size={16} />
              </button>
              <span className="text-[11px] font-mono font-medium text-slate-500 w-12 text-center select-none">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={handleZoomOut}
                title="Zoom out"
                className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md"
              >
                <Minus size={16} />
              </button>
              <div className="w-px h-4 bg-slate-200 mx-1" />
              <button
                type="button"
                onClick={handleResetZoom}
                title="Fit to screen"
                className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md"
              >
                <RefreshCw size={14} />
              </button>
            </div>

            {/* Transformable Canvas */}
            <div
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: "center top",
                transition: isPanning ? "none" : "transform 0.15s ease-out",
              }}
              className="min-w-max p-16 flex flex-col items-center select-none"
            >
              {/* If multiple roots, show Organization Entity Node on top */}
              {rootNodes.length > 1 ? (
                <div className="flex flex-col items-center">
                  <div className="bg-slate-900 text-white px-5 py-3 rounded-2xl shadow-md border border-slate-800 flex items-center gap-3">
                    {data?.organization.logoUrl ? (
                      <img
                        src={data.organization.logoUrl}
                        alt=""
                        className="w-8 h-8 rounded-full object-cover bg-white p-0.5"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-indigo-500 text-white flex items-center justify-center font-bold text-xs">
                        {data?.organization.name[0]?.toUpperCase() ?? "O"}
                      </div>
                    )}
                    <div>
                      <div className="text-sm font-bold tracking-tight">
                        {data?.organization.name}
                      </div>
                      <div className="text-[10px] text-slate-400 font-medium">Entity Root</div>
                    </div>
                  </div>

                  {/* Vertical connector down from entity root */}
                  <div className="w-0.5 h-8 bg-slate-300" />

                  {/* Horizontal branches to root nodes */}
                  <div className="flex items-start">
                    {rootNodes.map((root, idx) => (
                      <div
                        key={root.membershipId}
                        className="flex flex-col items-center relative px-4"
                      >
                        {/* Horizontal branch bar */}
                        {rootNodes.length > 1 ? (
                          <div
                            className={`absolute top-0 h-0.5 bg-slate-300 ${
                              idx === 0
                                ? "left-1/2 right-0"
                                : idx === rootNodes.length - 1
                                  ? "left-0 right-1/2"
                                  : "left-0 right-0"
                            }`}
                          />
                        ) : null}
                        {/* Vertical stem down to node card */}
                        <div className="w-0.5 h-6 bg-slate-300" />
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
                <div className="flex flex-col items-center">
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
                <div className="text-slate-400 text-sm italic">
                  No active members found to display in the chart.
                </div>
              )}
            </div>
          </div>
        ) : (
          /* Department View */
          <div className="flex-1 h-full overflow-y-auto p-6 md:p-8">
            <div className="max-w-6xl mx-auto space-y-8">
              {data?.departments.map((dept) => {
                const deptMembers = (data?.nodes ?? []).filter((n) => n.departmentId === dept.id);
                return (
                  <div
                    key={dept.id}
                    className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden"
                  >
                    {/* Department Header */}
                    <div className="bg-slate-50/80 px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center font-bold">
                          <Building2 size={20} />
                        </div>
                        <div>
                          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                            {dept.name}
                            {dept.code ? (
                              <span className="text-xs font-mono font-medium bg-slate-200 text-slate-700 px-2 py-0.5 rounded">
                                {dept.code}
                              </span>
                            ) : null}
                          </h2>
                          <div className="text-xs text-slate-500">
                            {deptMembers.length} {deptMembers.length === 1 ? "member" : "members"}
                          </div>
                        </div>
                      </div>

                      {/* Head of Department display */}
                      {dept.headName ? (
                        <div className="flex items-center gap-2.5 bg-white border border-slate-200 px-3 py-1.5 rounded-lg shadow-2xs">
                          <PersonAvatar
                            firstName={dept.headName.split(" ")[0]}
                            lastName={dept.headName.split(" ").slice(1).join(" ")}
                            avatarUrl={dept.headAvatarUrl}
                            size="sm"
                          />
                          <div>
                            <div className="text-[11px] font-semibold text-slate-900">
                              {dept.headName}
                            </div>
                            <div className="text-[10px] text-indigo-600 font-medium">
                              Department Head
                            </div>
                          </div>
                        </div>
                      ) : canManagePeople ? (
                        <div className="text-xs text-amber-700 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg font-medium">
                          ⚠️ No Department Head Assigned
                        </div>
                      ) : null}
                    </div>

                    {/* Department Members Grid */}
                    <div className="p-6">
                      {deptMembers.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                          {deptMembers.map((member) => (
                            <button
                              key={member.membershipId}
                              type="button"
                              onClick={() => setSelectedNodeId(member.membershipId)}
                              className="p-3.5 rounded-lg border border-slate-200 hover:border-indigo-300 hover:shadow-xs transition-all text-left flex items-start gap-3 bg-white"
                            >
                              <PersonAvatar
                                firstName={member.firstName}
                                lastName={member.lastName}
                                email={member.email}
                                avatarUrl={member.avatarUrl}
                                size="md"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-semibold text-slate-900 truncate">
                                  {member.name}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                  {member.designation || "No title"}
                                </div>
                                {member.workLocation ? (
                                  <div className="text-[10px] text-slate-400 flex items-center gap-1 mt-1">
                                    <MapPin size={10} />
                                    <span className="truncate">{member.workLocation}</span>
                                  </div>
                                ) : null}
                              </div>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-400 italic">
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
                  <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
                    <div className="bg-slate-50 px-6 py-4 border-b border-slate-200">
                      <h2 className="text-base font-bold text-slate-800">
                        Unassigned Department ({unassignedMembers.length})
                      </h2>
                      <p className="text-xs text-slate-500">
                        Employees not yet allocated to any department
                      </p>
                    </div>
                    <div className="p-6 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                      {unassignedMembers.map((member) => (
                        <button
                          key={member.membershipId}
                          type="button"
                          onClick={() => setSelectedNodeId(member.membershipId)}
                          className="p-3.5 rounded-lg border border-slate-200 hover:border-indigo-300 hover:shadow-xs transition-all text-left flex items-start gap-3 bg-white"
                        >
                          <PersonAvatar
                            firstName={member.firstName}
                            lastName={member.lastName}
                            email={member.email}
                            avatarUrl={member.avatarUrl}
                            size="md"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-slate-900 truncate">
                              {member.name}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">
                              {member.designation || "No title"}
                            </div>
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
          <aside className="w-80 md:w-96 flex-none bg-white border-l border-slate-200 shadow-xl flex flex-col z-30 animate-in slide-in-from-right duration-200">
            {/* Drawer Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Employee Details
              </span>
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                className="p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            {/* Drawer Content */}
            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {/* Avatar & Core Profile */}
              <div className="flex items-center gap-4">
                <PersonAvatar
                  firstName={selectedNode.firstName}
                  lastName={selectedNode.lastName}
                  email={selectedNode.email}
                  avatarUrl={selectedNode.avatarUrl}
                  size="lg"
                  className="w-16 h-16 text-lg rounded-2xl"
                />
                <div className="min-w-0 flex-1">
                  <h3 className="text-base font-bold text-slate-900 leading-snug">
                    {selectedNode.name}
                  </h3>
                  <p className="text-xs font-medium text-slate-600 mt-0.5">
                    {selectedNode.designation || "No job title"}
                  </p>
                  {selectedNode.employeeNumber ? (
                    <span className="inline-block mt-1 text-[11px] font-mono text-slate-400 bg-slate-100 px-2 py-0.5 rounded">
                      ID: {selectedNode.employeeNumber}
                    </span>
                  ) : null}
                </div>
              </div>

              {/* Status & Badges */}
              <div className="flex flex-wrap gap-2">
                {selectedNode.department ? (
                  <span className="inline-flex items-center gap-1 text-xs bg-indigo-50 text-indigo-700 px-2.5 py-1 rounded-md font-medium border border-indigo-100">
                    <Building2 size={13} />
                    {selectedNode.department}
                  </span>
                ) : null}
                {selectedNode.employmentType ? (
                  <span className="text-xs bg-slate-100 text-slate-700 px-2.5 py-1 rounded-md font-medium">
                    {selectedNode.employmentType}
                  </span>
                ) : null}
                {selectedNode.isNew ? (
                  <span className="text-xs bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-1 rounded-md font-medium">
                    New Joiner
                  </span>
                ) : null}
                {selectedNode.isDepartmentHead ? (
                  <span className="text-xs bg-amber-50 text-amber-700 border border-amber-200 px-2.5 py-1 rounded-md font-medium">
                    Department Head
                  </span>
                ) : null}
                {selectedNode.managerExited ? (
                  <span className="text-xs bg-rose-50 text-rose-700 border border-rose-200 px-2.5 py-1 rounded-md font-medium">
                    Manager Exited
                  </span>
                ) : null}
              </div>

              {/* Contact & Location Info */}
              <div className="space-y-3 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-500">Work Email</span>
                  <a
                    href={`mailto:${selectedNode.email}`}
                    className="text-indigo-600 hover:underline font-medium truncate max-w-[200px]"
                  >
                    {selectedNode.email}
                  </a>
                </div>
                {selectedNode.workLocation ? (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500">Location</span>
                    <span className="text-slate-900 font-medium">{selectedNode.workLocation}</span>
                  </div>
                ) : null}
              </div>

              {/* Reporting Manager */}
              <div className="pt-2 border-t border-slate-100">
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wide mb-2.5">
                  Reports To
                </h4>
                {selectedNodeManager ? (
                  <button
                    type="button"
                    onClick={() => focusEmployee(selectedNodeManager.membershipId)}
                    className="w-full p-3 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 transition-all text-left flex items-center justify-between gap-3 group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <PersonAvatar
                        firstName={selectedNodeManager.firstName}
                        lastName={selectedNodeManager.lastName}
                        avatarUrl={selectedNodeManager.avatarUrl}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate group-hover:text-indigo-600">
                          {selectedNodeManager.name}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {selectedNodeManager.designation || "No title"}
                        </div>
                      </div>
                    </div>
                    <ChevronRight
                      size={16}
                      className="text-slate-400 group-hover:text-indigo-600 flex-none"
                    />
                  </button>
                ) : selectedNode.managerExited ? (
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">
                    ⚠️ Reporting manager has exited the company. A new manager should be assigned.
                  </div>
                ) : (
                  <div className="p-3 bg-slate-50 rounded-lg text-xs text-slate-500 italic">
                    Top-level executive (no reporting manager).
                  </div>
                )}
              </div>

              {/* Direct Reports */}
              <div className="pt-2 border-t border-slate-100">
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wide mb-2.5">
                  Direct Reports ({selectedNodeReports.length})
                </h4>
                {selectedNodeReports.length > 0 ? (
                  <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                    {selectedNodeReports.map((report) => (
                      <button
                        key={report.membershipId}
                        type="button"
                        onClick={() => focusEmployee(report.membershipId)}
                        className="w-full p-2.5 rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 transition-all text-left flex items-center justify-between gap-2.5 group"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <PersonAvatar
                            firstName={report.firstName}
                            lastName={report.lastName}
                            avatarUrl={report.avatarUrl}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 truncate group-hover:text-indigo-600">
                              {report.name}
                            </div>
                            <div className="text-[10px] text-slate-500 truncate">
                              {report.designation || "No title"}
                            </div>
                          </div>
                        </div>
                        <ChevronRight
                          size={14}
                          className="text-slate-400 group-hover:text-indigo-600 flex-none"
                        />
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-400 italic">No direct reports.</p>
                )}
              </div>
            </div>

            {/* Drawer Footer Actions */}
            {canViewPeopleDetail ? (
              <div className="p-4 border-t border-slate-200 bg-slate-50">
                <Button
                  variant="primary"
                  className="w-full flex items-center justify-center gap-2"
                  onClick={() => navigate(`/app/people/${selectedNode.membershipId}`)}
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
    <div className="flex flex-col items-center">
      {/* Node Card */}
      <div
        id={`node-${node.membershipId}`}
        onClick={() => onSelectNode(node.membershipId)}
        className={`w-60 rounded-xl border bg-white p-3.5 shadow-xs hover:shadow-md transition-all cursor-pointer relative ${
          isSelected
            ? "border-indigo-500 ring-2 ring-indigo-500/20 shadow-md"
            : isHighlighted
              ? "border-amber-400 ring-4 ring-amber-300/40"
              : "border-slate-200 hover:border-slate-300"
        } ${isFaded ? "opacity-45 hover:opacity-90" : "opacity-100"}`}
      >
        {/* Top Department Accent */}
        <div className="flex items-center justify-between mb-2">
          {node.department ? (
            <span className="text-[10px] font-semibold bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-full truncate max-w-[140px]">
              {node.department}
            </span>
          ) : (
            <span className="text-[10px] font-medium text-slate-400">Unassigned</span>
          )}

          {/* Badges */}
          <div className="flex items-center gap-1">
            {node.isNew ? (
              <span className="text-[9px] font-bold bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded">
                NEW
              </span>
            ) : null}
            {canManagePeople && node.managerExited ? (
              <span
                title="Reporting manager has exited"
                className="text-[9px] font-bold bg-rose-100 text-rose-800 px-1.5 py-0.5 rounded"
              >
                EXITED
              </span>
            ) : null}
          </div>
        </div>

        {/* Profile info */}
        <div className="flex items-center gap-3">
          <PersonAvatar
            firstName={node.firstName}
            lastName={node.lastName}
            email={node.email}
            avatarUrl={node.avatarUrl}
            size="md"
            className="flex-none"
          />
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-slate-900 truncate">{node.name}</div>
            <div className="text-[11px] text-slate-500 truncate mt-0.5">
              {node.designation || "No title"}
            </div>
            {node.workLocation ? (
              <div className="text-[10px] text-slate-400 flex items-center gap-1 mt-1 truncate">
                <MapPin size={10} className="flex-none" />
                <span className="truncate">{node.workLocation}</span>
              </div>
            ) : null}
          </div>
        </div>

        {/* Reports Badge & Collapse Toggle */}
        {children.length > 0 ? (
          <div className="mt-3 pt-2 border-t border-slate-100 flex items-center justify-between">
            <span className="text-[10px] text-slate-500 flex items-center gap-1">
              <Users size={12} />
              {children.length} {children.length === 1 ? "report" : "reports"}
            </span>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleCollapse(node.membershipId);
              }}
              className="text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 px-2 py-0.5 rounded-md hover:bg-indigo-50 flex items-center gap-1 transition-colors"
            >
              <span>{isCollapsed ? "Expand" : "Collapse"}</span>
              {isCollapsed ? <Plus size={12} /> : <Minus size={12} />}
            </button>
          </div>
        ) : null}
      </div>

      {/* Children Branches */}
      {children.length > 0 && !isCollapsed ? (
        <div className="flex flex-col items-center">
          {/* Vertical stem down from parent card */}
          <div className="w-0.5 h-6 bg-slate-300" />

          {/* Children row */}
          <div className="flex items-start">
            {visibleChildren.map((child, idx) => (
              <div key={child.membershipId} className="flex flex-col items-center relative px-3">
                {/* Horizontal branch bar */}
                {visibleChildren.length > 1 ? (
                  <div
                    className={`absolute top-0 h-0.5 bg-slate-300 ${
                      idx === 0
                        ? "left-1/2 right-0"
                        : idx === visibleChildren.length - 1
                          ? "left-0 right-1/2"
                          : "left-0 right-0"
                    }`}
                  />
                ) : null}
                {/* Vertical stem down to child card */}
                <div className="w-0.5 h-6 bg-slate-300" />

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
              <div className="flex flex-col items-center px-3 pt-6">
                <button
                  type="button"
                  onClick={() => setShowAllLimit((prev) => prev + 50)}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-indigo-50 text-indigo-700 text-xs font-semibold rounded-lg border border-slate-300 shadow-2xs transition-colors"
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
