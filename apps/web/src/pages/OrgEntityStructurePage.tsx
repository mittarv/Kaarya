import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  ArrowUpDown,
  Ban,
  Briefcase,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Layers,
  Lightbulb,
  MoreVertical,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  TrendingUp,
  Users,
  Wallet,
  X,
} from "lucide-react";
import LoadingMark from "../ui/LoadingMark";
import { api } from "../lib/api";
import { readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgPath } from "../lib/paths";
import ConfirmDialog from "../ui/ConfirmDialog";
import FieldLabel from "../ui/FieldLabel";
import Select from "../ui/Select";

export type EntityTabKey =
  "departments" | "titles" | "levels" | "employeeTypes" | "costCenters" | "revenueCenters";

export interface EntityTabConfig {
  key: EntityTabKey;
  label: string;
  singular: string;
  columnHeader: string;
  searchPlaceholder: string;
  endpoint: string;
}

const ALL_ENTITY_TABS: EntityTabConfig[] = [
  {
    key: "departments",
    label: "Departments",
    singular: "Department",
    columnHeader: "Departments",
    searchPlaceholder: "Search departments...",
    endpoint: "/api/org/departments",
  },
  {
    key: "titles",
    label: "Job titles",
    singular: "Job title",
    columnHeader: "Job titles",
    searchPlaceholder: "Search job titles...",
    endpoint: "/api/org/job-roles",
  },
  {
    key: "levels",
    label: "Levels",
    singular: "Level",
    columnHeader: "Levels",
    searchPlaceholder: "Search levels...",
    endpoint: "/api/org/salary-grades",
  },
  {
    key: "employeeTypes",
    label: "Employee types",
    singular: "Employee type",
    columnHeader: "Employee types",
    searchPlaceholder: "Search employee types...",
    endpoint: "/api/org/employee-types",
  },
  {
    key: "costCenters",
    label: "Cost centers",
    singular: "Cost center",
    columnHeader: "Cost centers",
    searchPlaceholder: "Search cost centers...",
    endpoint: "/api/org/cost-centers",
  },
  {
    key: "revenueCenters",
    label: "Revenue centers",
    singular: "Revenue center",
    columnHeader: "Revenue centers",
    searchPlaceholder: "Search revenue centers...",
    endpoint: "/api/org/revenue-centers",
  },
];

export interface EntityRow {
  id: string;
  name: string;
  employeesCount: number;
  status: "active" | "inactive";
  createdAt: string;
  code?: string | null;
  description?: string | null;
  raw: Record<string, unknown>;
}

export type SortField =
  | "name"
  | "employees"
  | "status"
  | "createdAt"
  | "rank"
  | "code"
  | "department"
  | "owner"
  | "budget"
  | "isDefault";
export type SortOrder = "asc" | "desc";
export type StatusFilter = "all" | "active" | "inactive";

const PAGE_SIZE = 10;

const formatCreatedDate = (value?: string | null): string => {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const day = String(date.getDate()).padStart(2, "0");
  const month = date.toLocaleDateString("en-US", { month: "short" });
  const year = date.getFullYear();
  return `${day} ${month} ${year}`;
};

const formatEmployeeCount = (count?: number | null): string => {
  if (count === undefined || count === null) return "00";
  return String(count).padStart(2, "0");
};

export default function OrgEntityStructurePage({
  permissions = [],
  onChanged,
}: {
  permissions?: string[];
  onChanged?: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const { orgSlug = "" } = useParams<{ orgSlug: string }>();
  const user = readUser();
  const isSuperadmin = Boolean(
    user?.isPlatformSuperadmin ||
    user?.isInstanceOwner ||
    user?.memberships?.some((m) => m.accessMode === "organization_superadmin"),
  );
  const canManage = permissions.includes("structure.manage") || isSuperadmin;
  const roleView: "superadmin" | "admin" | "employee" = isSuperadmin
    ? "superadmin"
    : canManage
      ? "admin"
      : "employee";

  // Compute visible tabs based on permissions
  const visibleTabs = useMemo(() => {
    return ALL_ENTITY_TABS.filter((tab) => {
      if (tab.key === "costCenters") {
        return (
          isSuperadmin ||
          canManage ||
          permissions.includes("cost_center.manage") ||
          permissions.includes("cost_center.reports") ||
          permissions.includes("structure.manage") ||
          permissions.includes("structure.view") ||
          permissions.length === 0
        );
      }
      if (tab.key === "revenueCenters") {
        return (
          isSuperadmin ||
          canManage ||
          permissions.includes("revenue_center.manage") ||
          permissions.includes("revenue_center.reports") ||
          permissions.includes("structure.manage") ||
          permissions.includes("structure.view") ||
          permissions.length === 0
        );
      }
      return true;
    });
  }, [permissions, isSuperadmin, canManage]);

  // Navigation State
  const [activeTab, setActiveTab] = useState<EntityTabKey>(
    () => visibleTabs[0]?.key ?? "departments",
  );

  // Options State
  const [_departmentHeads, setDepartmentHeads] = useState<Array<{ id: string; name: string }>>([]);
  const [departmentOptions, setDepartmentOptions] = useState<Array<{ id: string; name: string }>>(
    [],
  );
  const [centerOwners, setCenterOwners] = useState<Array<{ id: string; name: string }>>([]);

  // Can the user manage the currently active tab? (Department create/edit is superadmin-only; employee views are read-only)
  const canManageCurrentTab = useMemo(() => {
    if (roleView === "employee") return false;
    if (activeTab === "departments") {
      return isSuperadmin;
    }
    if (activeTab === "costCenters") {
      return isSuperadmin || permissions.includes("cost_center.manage") || canManage;
    }
    if (activeTab === "revenueCenters") {
      return isSuperadmin || permissions.includes("revenue_center.manage") || canManage;
    }
    return canManage;
  }, [roleView, activeTab, isSuperadmin, canManage, permissions]);

  // Department creation is available for Admin / Superadmin; job titles require at least 1 department; Employee views are read-only
  const canAddCurrentEntity = useMemo(() => {
    if (!canManageCurrentTab) return false;
    if (activeTab === "departments") {
      return canManageCurrentTab;
    }
    if (activeTab === "titles") {
      return departmentOptions.length > 0;
    }
    return true;
  }, [canManageCurrentTab, activeTab, departmentOptions.length]);

  // Search & Filter State
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [typeKindFilter, setTypeKindFilter] = useState<"all" | "default" | "custom">("all");

  // Sorting State
  const [sortBy, setSortBy] = useState<SortField | null>(null);
  const [sortOrder, setSortOrder] = useState<SortOrder>("asc");

  // Pagination State
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  // Data & Request State
  const [rows, setRows] = useState<EntityRow[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const searchRequestId = useRef(0);

  // Cached Counts from Directory
  const [employeeCounts, setEmployeeCounts] = useState<{
    departments: Map<string, number>;
    designations: Map<string, number>;
    levels: Map<string, number>;
    types: Map<string, number>;
  }>({
    departments: new Map(),
    designations: new Map(),
    levels: new Map(),
    types: new Map(),
  });

  // Action Menu State
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Modals State
  const [viewingRow, setViewingRow] = useState<EntityRow | null>(null);
  const [editingRow, setEditingRow] = useState<EntityRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [deletingRow, setDeletingRow] = useState<EntityRow | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Department Details Drilldown State (Screenshot 1)
  const [selectedDepartment, setSelectedDepartment] = useState<EntityRow | null>(null);
  const [deptEmployees, setDeptEmployees] = useState<
    Array<{
      id: string;
      membershipId: string;
      firstName: string;
      lastName: string;
      employeeNumber?: string | null;
      roleName?: string | null;
      designation?: string | null;
      employmentType?: string | null;
      employmentStatus?: string | null;
    }>
  >([]);
  const [deptEmployeesLoading, setDeptEmployeesLoading] = useState(false);
  const [deptEmpPage, setDeptEmpPage] = useState(1);
  const [deptEmpTotal, setDeptEmpTotal] = useState(0);
  const [deptEmpTotalPages, setDeptEmpTotalPages] = useState(1);
  const [deptEmpSortBy, setDeptEmpSortBy] = useState<"name" | "employeeNumber">("name");
  const [deptEmpSortOrder, setDeptEmpSortOrder] = useState<"asc" | "desc">("asc");

  // Deactivate Confirmation Modal State (Screenshot 3)
  const [deactivatingRow, setDeactivatingRow] = useState<EntityRow | null>(null);

  // Creation Success Modal State (Matches Screenshot)
  const [createdSuccessInfo, setCreatedSuccessInfo] = useState<{
    name: string;
    typeSingular: string;
    typePlural: string;
  } | null>(null);

  // Create Department 2-Step Modal State (Screenshot 4 & 5)
  const [createDeptStep, setCreateDeptStep] = useState<1 | 2>(1);

  // Add Member to Department Modal State
  const [addMemberModalOpen, setAddMemberModalOpen] = useState(false);
  const [selectedMemberToAdd, setSelectedMemberToAdd] = useState<string>("");
  const [allOrgEmployees, setAllOrgEmployees] = useState<
    Array<{ id: string; name: string; departmentId?: string | null }>
  >([]);

  // Form State for Create / Edit
  const [formName, setFormName] = useState("");
  const [formCode, setFormCode] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formStatus, setFormStatus] = useState<"active" | "inactive">("active");
  const [formExtra, setFormExtra] = useState<Record<string, unknown>>({});

  // Job Titles Dedicated Section State (Screenshots 1-5)
  const [selectedJobTitleDeptId, setSelectedJobTitleDeptId] = useState<string | null>(null);
  const [deptSearchQuery, setDeptSearchQuery] = useState("");
  const [jobTitleSearchQuery, setJobTitleSearchQuery] = useState("");
  const [debouncedJobTitleSearch, setDebouncedJobTitleSearch] = useState("");
  const [jobTitlesList, setJobTitlesList] = useState<EntityRow[]>([]);
  const [jobTitlesLoading, setJobTitlesLoading] = useState(false);
  const [allJobTitlesForCounts, setAllJobTitlesForCounts] = useState<EntityRow[]>([]);
  const [jobTitleSortBy, setJobTitleSortBy] = useState<"name" | "status" | "createdAt" | null>(
    null,
  );
  const [jobTitleSortOrder, setJobTitleSortOrder] = useState<"asc" | "desc">("asc");
  const [jobTitleStatusFilter, setJobTitleStatusFilter] = useState<StatusFilter>("all");
  const [jobTitlePage, setJobTitlePage] = useState(1);
  const jobTitlePageSize = 8;
  const [deptSidebarPage, setDeptSidebarPage] = useState(1);
  const deptSidebarPageSize = 5;
  const [jobTitleModalOpen, setJobTitleModalOpen] = useState(false);
  const [jobTitleModalMode, setJobTitleModalMode] = useState<"create" | "edit">("create");
  const [editingJobTitle, setEditingJobTitle] = useState<EntityRow | null>(null);
  const [deactivatingJobTitle, setDeactivatingJobTitle] = useState<EntityRow | null>(null);
  const [activeJobTitleMenuId, setActiveJobTitleMenuId] = useState<string | null>(null);
  const [jobTitleFormName, setJobTitleFormName] = useState("");
  const [jobTitleFormDeptId, setJobTitleFormDeptId] = useState("");
  const [jobTitleFormLevel, setJobTitleFormLevel] = useState("L-1");
  const [jobTitleFormWorkArrangement, setJobTitleFormWorkArrangement] = useState("On-site");
  const [levelOptions, setLevelOptions] = useState<Array<{ id: string; name: string }>>([]);

  // Modal error feedback states
  const [jobTitleModalError, setJobTitleModalError] = useState<string | null>(null);
  const [jobTitleNameError, setJobTitleNameError] = useState<string | null>(null);
  const [deptModalError, setDeptModalError] = useState<string | null>(null);
  const [deptNameError, setDeptNameError] = useState<string | null>(null);
  const [entityModalError, setEntityModalError] = useState<string | null>(null);
  const [entityNameError, setEntityNameError] = useState<string | null>(null);

  const currentTabConfig =
    visibleTabs.find((t) => t.key === activeTab) || visibleTabs[0] || ALL_ENTITY_TABS[0];

  // Close three-dot action menu on outside click
  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      const el = e.target instanceof Element ? e.target : (e.target as Node)?.parentElement;
      if (
        el?.closest(
          ".entity-menu-wrap, .entity-action-popover, .job-titles-actions-wrap, .entity-actions-wrap",
        )
      ) {
        return;
      }
      setActiveMenuId(null);
      setActiveJobTitleMenuId(null);
    };
    document.addEventListener("click", handleOutsideClick);
    return () => document.removeEventListener("click", handleOutsideClick);
  }, []);

  // Debounce job title search input by 300ms
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedJobTitleSearch(jobTitleSearchQuery.trim());
      setJobTitlePage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [jobTitleSearchQuery]);

  // Reset department sidebar page on department search query change
  useEffect(() => {
    setDeptSidebarPage(1);
  }, [deptSearchQuery]);

  // Debounce search input by 300ms
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  // Load employee directory summaries to compute live counts per entity
  useEffect(() => {
    let unmounted = false;
    const loadCounts = async () => {
      try {
        const res = await api<{
          success: boolean;
          data: {
            items?: Array<{
              id?: string;
              membershipId?: string;
              firstName?: string;
              lastName?: string;
              email?: string;
              departmentId?: string | null;
              designationId?: string | null;
              salaryGradeId?: string | null;
              employmentType?: string | null;
              employmentStatus?: string | null;
            }>;
            members?: Array<{
              id?: string;
              membershipId?: string;
              firstName?: string;
              lastName?: string;
              email?: string;
              departmentId?: string | null;
              designationId?: string | null;
              salaryGradeId?: string | null;
              employmentType?: string | null;
              employmentStatus?: string | null;
            }>;
          };
        }>("/api/org/employees?directoryScope=all&perPage=200");

        const rawList = res?.data?.members || res?.data?.items || [];
        if (unmounted || !rawList.length) return;

        setAllOrgEmployees(
          rawList.map((item) => ({
            id: String(item.membershipId || item.id || ""),
            name:
              `${item.firstName || ""} ${item.lastName || ""}`.trim() || item.email || "Employee",
            departmentId: item.departmentId || null,
          })),
        );

        const deptMap = new Map<string, number>();
        const desigMap = new Map<string, number>();
        const levelMap = new Map<string, number>();
        const typeMap = new Map<string, number>();

        for (const item of rawList) {
          if (item.employmentStatus === "exited") continue;

          if (item.departmentId) {
            deptMap.set(item.departmentId, (deptMap.get(item.departmentId) ?? 0) + 1);
          }
          if (item.designationId) {
            desigMap.set(item.designationId, (desigMap.get(item.designationId) ?? 0) + 1);
          }
          if (item.salaryGradeId) {
            levelMap.set(item.salaryGradeId, (levelMap.get(item.salaryGradeId) ?? 0) + 1);
          }
          if (item.employmentType) {
            const key = item.employmentType.trim().toLowerCase();
            typeMap.set(key, (typeMap.get(key) ?? 0) + 1);
          }
        }

        setEmployeeCounts({
          departments: deptMap,
          designations: desigMap,
          levels: levelMap,
          types: typeMap,
        });
      } catch {
        // Non-blocking
      }
    };
    void loadCounts();
    return () => {
      unmounted = true;
    };
  }, []);

  // Fetch employees for viewing a selected department (Screenshot 1)
  const loadDepartmentEmployees = useCallback(
    async (deptId: string, pageNumber = 1) => {
      setDeptEmployeesLoading(true);
      try {
        const res = await api<{
          success: boolean;
          data: {
            members: Array<{
              id: string;
              membershipId: string;
              firstName: string;
              lastName: string;
              employeeNumber?: string | null;
              roleName?: string | null;
              designation?: string | null;
              employmentType?: string | null;
              employmentStatus?: string | null;
            }>;
            pagination?: {
              page: number;
              perPage: number;
              total: number;
              totalPages: number;
            };
          };
        }>(`/api/org/employees?departmentId=${deptId}&page=${pageNumber}&perPage=10`);

        if (res?.data?.members) {
          setDeptEmployees(res.data.members);
          setDeptEmpTotal(res.data.pagination?.total ?? res.data.members.length);
          setDeptEmpTotalPages(res.data.pagination?.totalPages ?? 1);
        }
      } catch (err) {
        showError(err instanceof Error ? err.message : "Failed to load department employees.");
      } finally {
        setDeptEmployeesLoading(false);
      }
    },
    [showError],
  );

  useEffect(() => {
    if (selectedDepartment) {
      setDeptEmpPage(1);
      void loadDepartmentEmployees(selectedDepartment.id, 1);
    } else {
      setDeptEmployees([]);
      setDeptEmpTotal(0);
    }
  }, [selectedDepartment, loadDepartmentEmployees]);

  const handleDeptEmpPageChange = (nextPage: number) => {
    if (!selectedDepartment || nextPage === deptEmpPage) return;
    setDeptEmpPage(nextPage);
    void loadDepartmentEmployees(selectedDepartment.id, nextPage);
  };

  const sortedDeptEmployees = useMemo(() => {
    return deptEmployees.toSorted((a, b) => {
      let cmp = 0;
      if (deptEmpSortBy === "name") {
        const nameA = `${a.firstName || ""} ${a.lastName || ""}`.trim();
        const nameB = `${b.firstName || ""} ${b.lastName || ""}`.trim();
        cmp = nameA.localeCompare(nameB);
      } else if (deptEmpSortBy === "employeeNumber") {
        cmp = String(a.employeeNumber || "").localeCompare(String(b.employeeNumber || ""));
      }
      return deptEmpSortOrder === "asc" ? cmp : -cmp;
    });
  }, [deptEmployees, deptEmpSortBy, deptEmpSortOrder]);

  const availableMembersToAdd = useMemo(() => {
    if (!selectedDepartment) return [];
    return allOrgEmployees.filter((e) => e.departmentId !== selectedDepartment.id);
  }, [allOrgEmployees, selectedDepartment]);

  // Load contextual options for forms and empty state checks
  useEffect(() => {
    // Always load department options and heads on mount so Job Titles knows department availability
    api<{ success: true; data: { departments: Array<{ id: string; name: string }> } }>(
      "/api/org/job-roles/options",
    )
      .then((res) => {
        if (res.data?.departments) setDepartmentOptions(res.data.departments);
      })
      .catch(() => {});

    api<{ success: true; data: { heads: Array<{ id: string; name: string }> } }>(
      "/api/org/departments/options",
    )
      .then((res) => {
        if (res.data?.heads) setDepartmentHeads(res.data.heads);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (activeTab === "departments") {
      api<{ success: true; data: { heads: Array<{ id: string; name: string }> } }>(
        "/api/org/departments/options",
      )
        .then((res) => setDepartmentHeads(res.data?.heads || []))
        .catch(() => setDepartmentHeads([]));
    } else if (activeTab === "titles") {
      api<{ success: true; data: { departments: Array<{ id: string; name: string }> } }>(
        "/api/org/job-roles/options",
      )
        .then((res) => {
          const depts = res.data?.departments || [];
          setDepartmentOptions(depts);
          if (depts.length > 0 && selectedJobTitleDeptId === null) {
            setSelectedJobTitleDeptId(depts[0].id);
          }
        })
        .catch(() => setDepartmentOptions([]));
      api<{ success: true; data: Array<{ id: string; name: string }> }>("/api/org/salary-grades")
        .then((res) => {
          if (Array.isArray(res.data)) {
            setLevelOptions(res.data.map((l) => ({ id: l.id, name: l.name })));
          }
        })
        .catch(() => {});
    } else if (activeTab === "costCenters" || activeTab === "revenueCenters") {
      api<{ success: true; data: { owners: Array<{ id: string; name: string }> } }>(
        `${currentTabConfig.endpoint}/options`,
      )
        .then((res) => setCenterOwners(res.data?.owners || []))
        .catch(() => setCenterOwners([]));
    }
  }, [activeTab, currentTabConfig.endpoint]);

  // Fetch entity data
  const fetchData = useCallback(async () => {
    const requestId = ++searchRequestId.current;
    setLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      if (debouncedSearch) {
        params.set("search", debouncedSearch);
      }
      if (statusFilter !== "all") {
        params.set("status", statusFilter);
      }
      if (sortBy) {
        params.set("sortBy", sortBy);
        params.set("sortOrder", sortOrder);
      }
      if (activeTab === "titles") {
        params.set("limit", "1000");
      } else {
        params.set("page", String(page));
        params.set("limit", String(PAGE_SIZE));
      }

      const qs = params.toString();
      const endpoint = `${currentTabConfig.endpoint}${qs ? `?${qs}` : ""}`;

      const res = await api<{
        success: boolean;
        data: unknown[];
        pagination?: { page: number; limit: number; total: number; totalPages: number };
      }>(endpoint);

      if (requestId !== searchRequestId.current) return;

      const rawItems = Array.isArray(res.data) ? res.data : [];

      // Map raw API records into normalized EntityRow records
      const mappedRows: EntityRow[] = rawItems.map((item: any) => {
        const id = String(item.id || "");
        const name = String(item.name || "");
        const createdAt = item.createdAt ? String(item.createdAt) : "";
        const code = item.code ? String(item.code) : null;
        const description = item.description ? String(item.description) : null;

        // Status normalization
        let status: "active" | "inactive" = "active";
        if (typeof item.status === "string") {
          status = item.status.toLowerCase() === "inactive" ? "inactive" : "active";
        } else if (typeof item.isActive === "boolean") {
          status = item.isActive ? "active" : "inactive";
        }

        // Count normalization from API or cached directory lookup
        let count = 0;
        if (typeof item.employeeCount === "number") {
          count = item.employeeCount;
        } else if (typeof item.employeesCount === "number") {
          count = item.employeesCount;
        } else if (typeof item.headcount === "number") {
          count = item.headcount;
        } else if (
          item &&
          typeof (item as Record<string, any>)["_count"]?.memberships === "number"
        ) {
          count = (item as Record<string, any>)["_count"].memberships;
        } else {
          if (activeTab === "departments") {
            count = employeeCounts.departments.get(id) ?? 0;
          } else if (activeTab === "titles") {
            count = employeeCounts.designations.get(id) ?? 0;
          } else if (activeTab === "levels") {
            count = employeeCounts.levels.get(id) ?? 0;
          } else if (activeTab === "employeeTypes") {
            count =
              employeeCounts.types.get(name.trim().toLowerCase()) ??
              (code ? (employeeCounts.types.get(code.trim().toLowerCase()) ?? 0) : 0);
          }
        }

        return {
          id,
          name,
          employeesCount: count,
          status,
          createdAt,
          code,
          description,
          raw: item,
        };
      });

      // Filter locally if API endpoint does not filter on status or search query params
      let filtered = mappedRows;
      if (activeTab === "employeeTypes") {
        if (typeKindFilter === "default") {
          filtered = filtered.filter((r) => Boolean(r.raw.isDefault));
        } else if (typeKindFilter === "custom") {
          filtered = filtered.filter((r) => !r.raw.isDefault);
        }
      } else if (statusFilter !== "all") {
        filtered = filtered.filter((r) => r.status === statusFilter);
      }
      if (debouncedSearch) {
        const needle = debouncedSearch.toLowerCase();
        filtered = filtered.filter(
          (r) =>
            r.name.toLowerCase().includes(needle) ||
            (r.code && r.code.toLowerCase().includes(needle)),
        );
      }

      // Sort locally if API endpoint did not sort by requested field
      if (sortBy) {
        filtered = filtered.toSorted((a, b) => {
          let cmp = 0;
          if (sortBy === "name") {
            cmp = a.name.localeCompare(b.name);
          } else if (sortBy === "employees") {
            cmp = a.employeesCount - b.employeesCount;
          } else if (sortBy === "status") {
            cmp = a.status.localeCompare(b.status);
          } else if (sortBy === "createdAt") {
            cmp = new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
          } else if (sortBy === "rank") {
            cmp = (Number(a.raw.rank) || 0) - (Number(b.raw.rank) || 0);
          } else if (sortBy === "code") {
            cmp = String(a.code || "").localeCompare(String(b.code || ""));
          } else if (sortBy === "department") {
            const deptA = String((a.raw.department as any)?.name || "");
            const deptB = String((b.raw.department as any)?.name || "");
            cmp = deptA.localeCompare(deptB);
          } else if (sortBy === "owner") {
            const ownerA = String((a.raw.owner as any)?.name || "");
            const ownerB = String((b.raw.owner as any)?.name || "");
            cmp = ownerA.localeCompare(ownerB);
          } else if (sortBy === "budget") {
            cmp = (Number(a.raw.budgetAmount) || 0) - (Number(b.raw.budgetAmount) || 0);
          } else if (sortBy === "isDefault") {
            cmp = (a.raw.isDefault ? 1 : 0) - (b.raw.isDefault ? 1 : 0);
          }
          return sortOrder === "asc" ? cmp : -cmp;
        });
      }

      // Server pagination or fallback client slicing
      const total = res.pagination?.total ?? filtered.length;
      const pages = res.pagination?.totalPages ?? Math.max(1, Math.ceil(total / PAGE_SIZE));
      setTotalCount(total);
      setTotalPages(pages);

      const finalRows = res.pagination
        ? filtered
        : filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

      setRows(finalRows);
    } catch (err) {
      if (requestId !== searchRequestId.current) return;
      const msg = err instanceof Error ? err.message : "Failed to load entity data.";
      setError(msg);
      setRows([]);
    } finally {
      if (requestId === searchRequestId.current) {
        setLoading(false);
      }
    }
  }, [
    activeTab,
    debouncedSearch,
    statusFilter,
    typeKindFilter,
    sortBy,
    sortOrder,
    page,
    currentTabConfig,
    employeeCounts,
  ]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  // Handle Tab Switch
  const handleTabChange = (key: EntityTabKey) => {
    if (key === activeTab) return;
    setActiveTab(key);
    setRows(null);
    setLoading(true);
    setSearch("");
    setDebouncedSearch("");
    setStatusFilter("all");
    setTypeKindFilter("all");
    setJobTitleStatusFilter("all");
    setSortBy(null);
    setSortOrder("asc");
    setPage(1);
    setActiveMenuId(null);
  };

  // Handle Header Click for Sorting
  const handleSort = (field: SortField) => {
    if (sortBy === field) {
      if (sortOrder === "asc") {
        setSortOrder("desc");
      } else {
        setSortBy(null);
        setSortOrder("asc");
      }
    } else {
      setSortBy(field);
      setSortOrder("asc");
    }
    setPage(1);
  };

  // Handle viewing a row (if department, open drilldown view; otherwise modal)
  const handleViewRow = (row: EntityRow) => {
    if (activeTab === "departments") {
      setSelectedDepartment(row);
    } else {
      setViewingRow(row);
    }
  };

  // Open Create Modal
  const openCreateModal = () => {
    setFormName("");
    setFormCode("");
    setFormDescription("");
    setFormStatus("active");
    setFormExtra({
      departmentId: departmentOptions[0]?.id || "",
      rank: 1,
      isDefault: false,
    });
    setDeptModalError(null);
    setDeptNameError(null);
    setEntityModalError(null);
    setEntityNameError(null);
    setCreateDeptStep(1);
    setSelectedMemberToAdd("");
    setCreating(true);
    setEditingRow(null);
  };

  // Open Edit Modal
  const openEditModal = (row: EntityRow) => {
    setFormName(row.name);
    setFormCode(row.code || "");
    setFormDescription(row.description || "");
    setFormStatus(row.status);
    setFormExtra({ ...row.raw });
    setDeptModalError(null);
    setDeptNameError(null);
    setEntityModalError(null);
    setEntityNameError(null);
    setEditingRow(row);
    setCreating(false);
    setActiveMenuId(null);
  };

  // Save changes (Create or Edit)
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setDeptModalError(null);
    setDeptNameError(null);
    setEntityModalError(null);
    setEntityNameError(null);

    const trimmed = formName.trim();
    if (!trimmed) {
      const msg = `${currentTabConfig.singular} name is required. Please enter a name.`;
      if (activeTab === "departments") {
        setDeptNameError(msg);
        setDeptModalError("Please enter a department name.");
      } else {
        setEntityNameError(msg);
        setEntityModalError(msg);
      }
      return;
    }

    setActionBusy(true);
    try {
      if (creating) {
        let payload: Record<string, unknown> = {
          name: formName.trim(),
          status: formStatus,
        };

        if (activeTab === "departments") {
          payload = {
            name: formName.trim(),
            description: formDescription.trim() || null,
            status: formStatus,
            headEmployeeId: formExtra.headEmployeeId || null,
          };
        } else if (activeTab === "titles") {
          const deptId = String(formExtra.departmentId || departmentOptions[0]?.id || "");
          if (!deptId) {
            showError("Please pick a department for this job title.");
            return;
          }
          payload = {
            name: formName.trim(),
            departmentId: deptId,
          };
        } else if (activeTab === "levels") {
          payload = {
            name: formName.trim(),
            code: formCode.trim() || formName.trim().toUpperCase().slice(0, 8),
            rank: Number(formExtra.rank) || 1,
            description: formDescription.trim() || null,
            status: formStatus,
          };
        } else if (activeTab === "employeeTypes") {
          payload = {
            name: formName.trim(),
            code: formCode.trim() || null,
            description: formDescription.trim() || null,
            isDefault: Boolean(formExtra.isDefault),
          };
        } else if (activeTab === "costCenters" || activeTab === "revenueCenters") {
          payload = {
            name: formName.trim(),
            code: formCode.trim() || formName.trim().toUpperCase().slice(0, 8),
            ownerMembershipId: formExtra.ownerMembershipId || null,
            budgetAmount: formExtra.budgetAmount ? String(formExtra.budgetAmount) : null,
            status: formStatus,
          };
        }

        const res = await api<{ success: boolean; data: { id: string } }>(
          currentTabConfig.endpoint,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
        );

        if (activeTab === "departments" && selectedMemberToAdd && res?.data?.id) {
          try {
            await api(`/api/org/employees/${selectedMemberToAdd}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ departmentId: res.data.id }),
            });
          } catch {
            // Non-blocking
          }
        }

        showSuccess(`${currentTabConfig.singular} created successfully.`);
        setCreatedSuccessInfo({
          name: formName.trim(),
          typeSingular: currentTabConfig.singular,
          typePlural: currentTabConfig.label,
        });
      } else if (editingRow) {
        let payload: Record<string, unknown> = {
          name: formName.trim(),
          status: formStatus,
        };

        if (activeTab === "departments") {
          payload = {
            name: formName.trim(),
            description: formDescription.trim() || null,
            status: formStatus,
            headEmployeeId: formExtra.headEmployeeId || null,
          };
        } else if (activeTab === "titles") {
          payload = {
            name: formName.trim(),
            isActive: formStatus === "active",
          };
        } else if (activeTab === "levels") {
          payload = {
            name: formName.trim(),
            code: formCode.trim() || editingRow.raw.code,
            rank: Number(formExtra.rank) || Number(editingRow.raw.rank) || 1,
            description: formDescription.trim() || null,
            status: formStatus,
          };
        } else if (activeTab === "employeeTypes") {
          payload = {
            name: formName.trim(),
            code: formCode.trim() || null,
            description: formDescription.trim() || null,
            isDefault: Boolean(formExtra.isDefault),
          };
        } else if (activeTab === "costCenters" || activeTab === "revenueCenters") {
          payload = {
            name: formName.trim(),
            code: formCode.trim() || editingRow.raw.code,
            ownerMembershipId: formExtra.ownerMembershipId || null,
            budgetAmount: formExtra.budgetAmount ? String(formExtra.budgetAmount) : null,
            status: formStatus,
          };
        }

        const method = activeTab === "titles" ? "PUT" : "PATCH";
        await api(`${currentTabConfig.endpoint}/${editingRow.id}`, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        if (activeTab === "departments" && selectedDepartment?.id === editingRow.id) {
          setSelectedDepartment((prev) =>
            prev
              ? {
                  ...prev,
                  name: formName.trim(),
                  description: formDescription.trim() || null,
                  status: formStatus,
                }
              : null,
          );
        }

        showSuccess(`${currentTabConfig.singular} updated successfully.`);
      }

      setCreating(false);
      setEditingRow(null);
      setDeptModalError(null);
      setDeptNameError(null);
      setEntityModalError(null);
      setEntityNameError(null);
      setCreateDeptStep(1);
      setSelectedMemberToAdd("");
      void fetchData();
      onChanged?.();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : `Failed to save ${currentTabConfig.singular.toLowerCase()}.`;
      if (activeTab === "departments") {
        setDeptModalError(msg);
        setDeptNameError(msg);
      } else {
        setEntityModalError(msg);
        setEntityNameError(msg);
      }
      showError(msg);
    } finally {
      setActionBusy(false);
    }
  };

  // Toggle status
  const handleToggleStatus = async (row: EntityRow) => {
    setActionBusy(true);
    setActiveMenuId(null);
    try {
      const nextStatus = row.status === "active" ? "inactive" : "active";
      if (activeTab === "departments") {
        await api(`/api/org/departments/${row.id}/status`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        });
      } else if (activeTab === "titles") {
        await api(`/api/org/job-roles/${row.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: row.name, isActive: nextStatus === "active" }),
        });
      } else if (activeTab === "levels") {
        await api(`/api/org/salary-grades/${row.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        });
      } else if (activeTab === "employeeTypes") {
        await api(`/api/org/employee-types/${row.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        });
      } else if (activeTab === "costCenters") {
        await api(`/api/org/cost-centers/${row.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        });
      } else if (activeTab === "revenueCenters") {
        await api(`/api/org/revenue-centers/${row.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        });
      }
      showSuccess(`Status changed to ${nextStatus}.`);
      void fetchData();
      onChanged?.();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to update status.");
    } finally {
      setActionBusy(false);
    }
  };

  // Confirm delete
  const handleDeleteConfirm = async () => {
    if (!deletingRow) return;
    setActionBusy(true);
    try {
      await api(`${currentTabConfig.endpoint}/${deletingRow.id}`, {
        method: "DELETE",
      });
      showSuccess(`${currentTabConfig.singular} deleted successfully.`);
      setDeletingRow(null);
      void fetchData();
      onChanged?.();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to delete record.");
    } finally {
      setActionBusy(false);
    }
  };

  const hasRows = Boolean(rows && rows.length > 0);
  const isSearchingOrFiltering =
    Boolean(debouncedSearch.trim()) ||
    (activeTab === "employeeTypes" ? typeKindFilter !== "all" : statusFilter !== "all");
  const isTitlesWithoutDepartments = activeTab === "titles" && departmentOptions.length === 0;

  // Only show the search/filter bar when there are actual records in the tab,
  // or when the user is actively searching/filtering (to allow adjusting/clearing),
  // and not when blocked by "titles without departments".
  const showFilterBar =
    !loading && (hasRows || isSearchingOrFiltering) && !isTitlesWithoutDepartments;

  const isFilteredEmpty = !loading && !error && !hasRows && isSearchingOrFiltering;

  const getEmptyStateIcon = () => {
    if (isFilteredEmpty) {
      return <Search size={28} />;
    }
    switch (activeTab) {
      case "departments":
        return <Network size={28} />;
      case "titles":
        return <Briefcase size={28} />;
      case "levels":
        return <Layers size={28} />;
      case "employeeTypes":
        return <Users size={28} />;
      case "costCenters":
        return <Wallet size={28} />;
      case "revenueCenters":
        return <TrendingUp size={28} />;
      default:
        return <Network size={28} />;
    }
  };

  const getEmptyStateTitle = () => {
    if (isTitlesWithoutDepartments) {
      return "No departments yet";
    }
    if (isFilteredEmpty) {
      return `No ${currentTabConfig.label.toLowerCase()} match your search`;
    }
    return `No ${currentTabConfig.label.toLowerCase()} yet`;
  };

  const getEmptyStateDescription = () => {
    if (isTitlesWithoutDepartments) {
      return "Job titles belong to a department. Your platform administrator has not added departments yet — ask them to create departments in platform settings, then return here to add titles.";
    }
    if (isFilteredEmpty) {
      return "Try adjusting your search terms or status filters.";
    }
    if (roleView === "employee") {
      return `No ${currentTabConfig.label.toLowerCase()} have been added to your organization yet.`;
    }
    switch (activeTab) {
      case "titles":
        return `You have ${departmentOptions.length} department${departmentOptions.length === 1 ? "" : "s"}, but no job titles yet. Add job titles under your departments, then configure their access before inviting team members.`;
      case "departments":
        return "Your platform administrator has not added departments yet. Job titles and assignments need departments before you can use them here.";
      case "levels":
        return "Create levels with a name, unique code (e.g. JNR, MID, SNR), and rank to define hierarchy order.";
      case "employeeTypes":
        return "Create an employee type to standardize roles across your entity.";
      case "costCenters":
        return "Create cost centers to tag payroll and reporting by business unit.";
      case "revenueCenters":
        return "Create revenue centers to attribute income and manage team budgets.";
      default:
        return `Get started by adding your first ${currentTabConfig.singular.toLowerCase()}.`;
    }
  };

  const renderEmptyStateAction = () => {
    if (isTitlesWithoutDepartments) {
      return (
        <button
          type="button"
          className="entity-secondary-btn"
          onClick={() => handleTabChange("departments")}
        >
          View departments
        </button>
      );
    }
    if (isFilteredEmpty) {
      return (
        <button
          type="button"
          className="entity-secondary-btn"
          onClick={() => {
            setSearch("");
            setDebouncedSearch("");
            setStatusFilter("all");
          }}
        >
          Clear filters
        </button>
      );
    }
    if (roleView === "employee") {
      return null;
    }
    if (activeTab === "departments" && !canAddCurrentEntity) {
      return <p className="hint">Departments are managed by platform administrators.</p>;
    }
    if (canAddCurrentEntity) {
      const actionLabel =
        activeTab === "titles"
          ? "Add first job title"
          : activeTab === "departments"
            ? "Add first department"
            : `Add ${currentTabConfig.singular.toLowerCase()}`;
      return (
        <button type="button" className="entity-add-btn" onClick={openCreateModal}>
          <Plus size={16} aria-hidden="true" />
          <span>{actionLabel}</span>
        </button>
      );
    }
    return null;
  };

  // Effective departments (fallback to extracting from rows if options not loaded)
  const effectiveDepartmentOptions = useMemo(() => {
    if (departmentOptions.length > 0) return departmentOptions;
    if (!rows) return [];
    const map = new Map<string, string>();
    for (const r of rows) {
      const dept = (r.raw.department as { id?: string; name?: string }) || null;
      if (dept?.id && dept?.name) {
        map.set(dept.id, dept.name);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [departmentOptions, rows]);

  // Set default selected department on load
  useEffect(() => {
    if (
      activeTab === "titles" &&
      effectiveDepartmentOptions.length > 0 &&
      selectedJobTitleDeptId === null
    ) {
      setSelectedJobTitleDeptId(effectiveDepartmentOptions[0].id);
    }
  }, [activeTab, effectiveDepartmentOptions, selectedJobTitleDeptId]);

  // Fetch live job titles from API for currently selected department and search
  const fetchJobTitles = useCallback(
    async (deptId?: string | null, query = debouncedJobTitleSearch) => {
      const activeDeptId = deptId !== undefined ? deptId : selectedJobTitleDeptId;
      setJobTitlesLoading(true);
      try {
        const params = new URLSearchParams();
        if (activeDeptId && activeDeptId !== "ALL") {
          params.set("departmentId", activeDeptId);
        }
        if (query.trim()) {
          params.set("search", query.trim());
        }
        const qs = params.toString();
        const res = await api<{
          success: boolean;
          data: Array<{
            id: string;
            name: string;
            status?: string;
            isActive?: boolean;
            createdAt?: string;
            departmentId?: string;
            department?: { id: string; name: string };
            _count?: { memberships: number };
          }>;
        }>(`/api/org/job-roles${qs ? `?${qs}` : ""}`);

        const items = Array.isArray(res.data) ? res.data : [];
        const mapped: EntityRow[] = items.map((item) => {
          let st: "active" | "inactive" = "active";
          if (typeof item.status === "string") {
            st = item.status.toLowerCase() === "inactive" ? "inactive" : "active";
          } else if (typeof item.isActive === "boolean") {
            st = item.isActive ? "active" : "inactive";
          }
          return {
            id: item.id,
            name: item.name,
            status: st,
            createdAt: item.createdAt || new Date().toISOString(),
            employeesCount: item._count?.memberships ?? 0,
            raw: item,
          };
        });
        setJobTitlesList(mapped);
      } catch (err) {
        showError(err instanceof Error ? err.message : "Failed to load job titles.");
      } finally {
        setJobTitlesLoading(false);
      }
    },
    [selectedJobTitleDeptId, debouncedJobTitleSearch, showError],
  );

  // Load all job titles for computing department counts in sidebar
  const loadJobTitleCounts = useCallback(async () => {
    try {
      const res = await api<{
        success: boolean;
        data: Array<{
          id: string;
          name: string;
          status?: string;
          isActive?: boolean;
          createdAt?: string;
          departmentId?: string;
          department?: { id: string; name: string };
          _count?: { memberships: number };
        }>;
      }>("/api/org/job-roles");
      if (Array.isArray(res.data)) {
        const mapped: EntityRow[] = res.data.map((item) => ({
          id: item.id,
          name: item.name,
          status: item.isActive === false || item.status === "inactive" ? "inactive" : "active",
          createdAt: item.createdAt || "",
          employeesCount: item._count?.memberships ?? 0,
          raw: item,
        }));
        setAllJobTitlesForCounts(mapped);
      }
    } catch {
      // Non-blocking
    }
  }, []);

  // Fetch API data when tab or department or search changes
  useEffect(() => {
    if (activeTab === "titles") {
      void loadJobTitleCounts();
      void fetchJobTitles(selectedJobTitleDeptId, debouncedJobTitleSearch);
    }
  }, [
    activeTab,
    selectedJobTitleDeptId,
    debouncedJobTitleSearch,
    loadJobTitleCounts,
    fetchJobTitles,
  ]);

  // Map department ID -> count of job titles
  const deptJobTitleCounts = useMemo(() => {
    const counts = new Map<string, number>();
    const source = allJobTitlesForCounts.length > 0 ? allJobTitlesForCounts : rows || [];
    for (const r of source) {
      const deptId = String((r.raw.departmentId as string) || (r.raw.department as any)?.id || "");
      if (deptId) {
        counts.set(deptId, (counts.get(deptId) ?? 0) + 1);
      }
    }
    return counts;
  }, [allJobTitlesForCounts, rows]);

  const totalAllJobTitlesCount =
    allJobTitlesForCounts.length > 0 ? allJobTitlesForCounts.length : rows ? rows.length : 0;

  // Filter departments by sidebar search query
  const filteredDeptOptions = useMemo(() => {
    if (!deptSearchQuery.trim()) return effectiveDepartmentOptions;
    const q = deptSearchQuery.toLowerCase();
    return effectiveDepartmentOptions.filter((d) => d.name.toLowerCase().includes(q));
  }, [effectiveDepartmentOptions, deptSearchQuery]);

  const totalDeptSidebarPages = Math.max(
    1,
    Math.ceil(filteredDeptOptions.length / deptSidebarPageSize),
  );
  const paginatedDeptOptions = useMemo(() => {
    const start = (deptSidebarPage - 1) * deptSidebarPageSize;
    return filteredDeptOptions.slice(start, start + deptSidebarPageSize);
  }, [filteredDeptOptions, deptSidebarPage, deptSidebarPageSize]);

  useEffect(() => {
    if (deptSidebarPage > totalDeptSidebarPages) {
      setDeptSidebarPage(totalDeptSidebarPages);
    }
  }, [deptSidebarPage, totalDeptSidebarPages]);

  // Current selected department object
  const selectedJobTitleDept = useMemo(() => {
    if (!selectedJobTitleDeptId || selectedJobTitleDeptId === "ALL") return null;
    return effectiveDepartmentOptions.find((d) => d.id === selectedJobTitleDeptId) || null;
  }, [effectiveDepartmentOptions, selectedJobTitleDeptId]);

  // Filter and sort job titles for the right card
  const sortedJobTitles = useMemo(() => {
    let list = jobTitlesList;
    if (jobTitleStatusFilter !== "all") {
      list = list.filter((item) => item.status === jobTitleStatusFilter);
    }
    if (jobTitleSortBy) {
      list = list.slice().sort((a, b) => {
        if (jobTitleSortBy === "createdAt") {
          const timeA = new Date(a.createdAt).getTime();
          const timeB = new Date(b.createdAt).getTime();
          return jobTitleSortOrder === "asc" ? timeA - timeB : timeB - timeA;
        }
        const valA = String(a[jobTitleSortBy] || "");
        const valB = String(b[jobTitleSortBy] || "");
        if (valA < valB) return jobTitleSortOrder === "asc" ? -1 : 1;
        if (valA > valB) return jobTitleSortOrder === "asc" ? 1 : -1;
        return 0;
      });
    }
    return list;
  }, [jobTitlesList, jobTitleStatusFilter, jobTitleSortBy, jobTitleSortOrder]);

  const totalJobTitles = sortedJobTitles.length;
  const totalJobTitlePages = Math.max(1, Math.ceil(totalJobTitles / jobTitlePageSize));
  const paginatedJobTitles = useMemo(() => {
    const start = (jobTitlePage - 1) * jobTitlePageSize;
    return sortedJobTitles.slice(start, start + jobTitlePageSize);
  }, [sortedJobTitles, jobTitlePage, jobTitlePageSize]);

  const fromIndex = totalJobTitles === 0 ? 0 : (jobTitlePage - 1) * jobTitlePageSize + 1;
  const toIndex = Math.min(jobTitlePage * jobTitlePageSize, totalJobTitles);

  const handleJobTitleSort = (field: "name" | "status" | "createdAt") => {
    if (jobTitleSortBy === field) {
      setJobTitleSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setJobTitleSortBy(field);
      setJobTitleSortOrder("asc");
    }
    setJobTitlePage(1);
  };

  const openEditJobTitleModal = (title: EntityRow) => {
    setJobTitleModalMode("edit");
    setEditingJobTitle(title);
    setJobTitleFormName(title.name);
    setJobTitleModalError(null);
    setJobTitleNameError(null);
    const deptId = (title.raw.departmentId as string) || (title.raw.department as any)?.id || "";
    setJobTitleFormDeptId(
      deptId ||
        (selectedJobTitleDeptId !== "ALL" && selectedJobTitleDeptId
          ? selectedJobTitleDeptId
          : "") ||
        (effectiveDepartmentOptions[0]?.id ?? ""),
    );
    setJobTitleFormLevel("L-1");
    setJobTitleFormWorkArrangement("On-site");
    setJobTitleModalOpen(true);
  };

  const handleSaveJobTitle = async (e: React.FormEvent) => {
    e.preventDefault();
    setJobTitleModalError(null);
    setJobTitleNameError(null);

    const trimmedName = jobTitleFormName.trim();
    if (!trimmedName) {
      const msg = "Job title name is required. Please enter a title.";
      setJobTitleNameError(msg);
      setJobTitleModalError("Please enter a job title name to proceed.");
      return;
    }
    if (!jobTitleFormDeptId) {
      const msg = "Please select a department for this job title.";
      setJobTitleModalError(msg);
      return;
    }
    setActionBusy(true);
    try {
      if (jobTitleModalMode === "create") {
        await api("/api/org/job-roles", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: trimmedName,
            departmentId: jobTitleFormDeptId,
          }),
        });
        showSuccess("Job title created successfully.");
        setCreatedSuccessInfo({
          name: trimmedName,
          typeSingular: "Job Title",
          typePlural: "Job Titles",
        });
      } else if (editingJobTitle) {
        await api(`/api/org/job-roles/${editingJobTitle.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: trimmedName,
            departmentId: jobTitleFormDeptId,
          }),
        });
        showSuccess("Job title updated successfully.");
      }
      setJobTitleModalOpen(false);
      setEditingJobTitle(null);
      setJobTitleModalError(null);
      setJobTitleNameError(null);
      await loadJobTitleCounts();
      await fetchJobTitles(selectedJobTitleDeptId, debouncedJobTitleSearch);
      await fetchData();
    } catch (err: any) {
      const errorMsg = err?.message || "Failed to save job title.";
      setJobTitleModalError(errorMsg);
      setJobTitleNameError(errorMsg);
    } finally {
      setActionBusy(false);
    }
  };

  const handleToggleJobTitleStatus = async (title: EntityRow) => {
    setActionBusy(true);
    try {
      const nextActive = title.status !== "active";
      await api(`/api/org/job-roles/${title.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: title.name,
          isActive: nextActive,
        }),
      });
      showSuccess(
        nextActive ? "Job title reactivated successfully." : "Job title deactivated successfully.",
      );
      await loadJobTitleCounts();
      await fetchJobTitles(selectedJobTitleDeptId, debouncedJobTitleSearch);
      await fetchData();
    } catch (err: any) {
      showError(err?.message || "Failed to update job title status.");
    } finally {
      setActionBusy(false);
    }
  };

  const renderJobTitlesSection = () => {
    const selectedDeptName =
      selectedJobTitleDeptId === "ALL" || !selectedJobTitleDeptId
        ? "All Departments"
        : selectedJobTitleDept?.name || "Department";

    return (
      <div className="job-titles-layout">
        {/* Left Sidebar: Select Department */}
        <aside className="job-titles-sidebar">
          <div className="job-titles-sidebar-header">
            <h3>Select Department</h3>
          </div>
          <div className="job-titles-dept-search">
            <Search size={15} className="job-titles-dept-search-icon" aria-hidden="true" />
            <input
              type="text"
              placeholder="Search departments..."
              value={deptSearchQuery}
              onChange={(e) => setDeptSearchQuery(e.target.value)}
              className="job-titles-dept-search-input"
            />
          </div>
          <div className="job-titles-dept-list" role="list">
            <button
              type="button"
              className={`job-titles-dept-item ${
                selectedJobTitleDeptId === "ALL" ? "is-selected" : ""
              }`}
              onClick={() => {
                setSelectedJobTitleDeptId("ALL");
                setJobTitlePage(1);
                void fetchJobTitles("ALL", debouncedJobTitleSearch);
              }}
            >
              <span className="job-titles-dept-name">All Departments</span>
              <span className="job-titles-dept-count">{totalAllJobTitlesCount}</span>
            </button>

            {paginatedDeptOptions.map((dept) => {
              const count = deptJobTitleCounts.get(dept.id) ?? 0;
              const isSelected = selectedJobTitleDeptId === dept.id;
              return (
                <button
                  key={dept.id}
                  type="button"
                  className={`job-titles-dept-item ${isSelected ? "is-selected" : ""}`}
                  onClick={() => {
                    setSelectedJobTitleDeptId(dept.id);
                    setJobTitlePage(1);
                    void fetchJobTitles(dept.id, debouncedJobTitleSearch);
                  }}
                >
                  <span className="job-titles-dept-name">{dept.name}</span>
                  <span className="job-titles-dept-count">{count}</span>
                </button>
              );
            })}
          </div>

          {/* Department sidebar pagination with < 1 > */}
          <div className="dept-sidebar-pagination" aria-label="Department list pagination">
            <button
              type="button"
              className="dept-sidebar-page-btn"
              disabled={deptSidebarPage <= 1}
              onClick={() => setDeptSidebarPage((p) => Math.max(1, p - 1))}
              aria-label="Previous department page"
            >
              <ChevronLeft size={13} />
            </button>
            {Array.from({ length: Math.max(1, totalDeptSidebarPages) }).map((_, idx) => {
              const pageNum = idx + 1;
              return (
                <button
                  key={pageNum}
                  type="button"
                  className={`dept-sidebar-page-btn${pageNum === deptSidebarPage ? " is-active" : ""}`}
                  onClick={() => setDeptSidebarPage(pageNum)}
                  aria-current={pageNum === deptSidebarPage ? "page" : undefined}
                >
                  {pageNum}
                </button>
              );
            })}
            <button
              type="button"
              className="dept-sidebar-page-btn"
              disabled={deptSidebarPage >= totalDeptSidebarPages}
              onClick={() => setDeptSidebarPage((p) => Math.min(totalDeptSidebarPages, p + 1))}
              aria-label="Next department page"
            >
              <ChevronRight size={13} />
            </button>
          </div>
        </aside>

        {/* Right Main Card: Job Titles Table */}
        <main className="job-titles-main-card">
          <div className="job-titles-main-header">
            <div className="job-titles-title-wrap">
              <h2>Job Titles in {selectedDeptName}</h2>
              <p className="job-titles-count-subtitle">
                {totalJobTitles} {totalJobTitles === 1 ? "job title" : "job titles"}
              </p>
            </div>

            {/* Right: Statuses filter & + Add job title button */}
            <div className="job-titles-header-actions">
              <div className="entity-status-select-wrap">
                <label htmlFor="job-title-status-filter" className="entity-status-label">
                  Statuses
                </label>
                <select
                  id="job-title-status-filter"
                  className="entity-status-select"
                  value={jobTitleStatusFilter}
                  onChange={(e) => {
                    const next = e.target.value as StatusFilter;
                    setJobTitlesLoading(true);
                    setJobTitleStatusFilter(next);
                    setJobTitlePage(1);
                    setTimeout(() => setJobTitlesLoading(false), 120);
                  }}
                >
                  <option value="all">All Statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>

              {/* + Add job title button - Hidden in employee view */}
              {roleView !== "employee" && canManageCurrentTab && (
                <button
                  type="button"
                  className="job-titles-add-btn"
                  onClick={() => {
                    setJobTitleModalMode("create");
                    setEditingJobTitle(null);
                    setJobTitleFormName("");
                    setJobTitleModalError(null);
                    setJobTitleNameError(null);
                    setJobTitleFormDeptId(
                      selectedJobTitleDeptId !== "ALL" && selectedJobTitleDeptId
                        ? selectedJobTitleDeptId
                        : (effectiveDepartmentOptions[0]?.id ?? ""),
                    );
                    setJobTitleFormLevel("L-1");
                    setJobTitleFormWorkArrangement("On-site");
                    setJobTitleModalOpen(true);
                  }}
                >
                  <Plus size={16} aria-hidden="true" />
                  <span>Add job title</span>
                </button>
              )}
            </div>
          </div>

          {/* Search bar */}
          <div className="job-titles-search-wrap">
            <Search size={16} className="job-titles-search-icon" aria-hidden="true" />
            <input
              type="text"
              placeholder="Search job titles..."
              value={jobTitleSearchQuery}
              onChange={(e) => {
                setJobTitleSearchQuery(e.target.value);
                setJobTitlePage(1);
              }}
              className="job-titles-search-input"
            />
          </div>

          {/* Job Titles Table */}
          <div className="job-titles-table-wrap">
            <table className="job-titles-table">
              <thead>
                <tr>
                  <th className="th-num">#</th>
                  <th className="is-sortable" onClick={() => handleJobTitleSort("name")}>
                    <div className="th-sort-inner">
                      <span>Job Titles</span>
                      <ArrowUpDown size={12} className="sort-icon" />
                    </div>
                  </th>
                  <th className="is-sortable" onClick={() => handleJobTitleSort("status")}>
                    <div className="th-sort-inner">
                      <span>Status</span>
                      <ArrowUpDown size={12} className="sort-icon" />
                    </div>
                  </th>
                  <th className="is-sortable" onClick={() => handleJobTitleSort("createdAt")}>
                    <div className="th-sort-inner">
                      <span>Created On</span>
                      <ArrowUpDown size={12} className="sort-icon" />
                    </div>
                  </th>
                  {/* Actions column - NOT implemented in employee view */}
                  {roleView !== "employee" && <th className="th-actions">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {jobTitlesLoading ? (
                  <tr>
                    <td colSpan={roleView !== "employee" ? 5 : 4} className="table-empty-cell">
                      <LoadingMark label="Loading job titles…" />
                    </td>
                  </tr>
                ) : paginatedJobTitles.length === 0 ? (
                  <tr>
                    <td colSpan={roleView !== "employee" ? 5 : 4} className="table-empty-cell">
                      No job titles found.
                    </td>
                  </tr>
                ) : (
                  paginatedJobTitles.map((title, index) => {
                    const rowNumber = (jobTitlePage - 1) * jobTitlePageSize + index + 1;
                    const isMenuOpen = activeJobTitleMenuId === title.id;
                    return (
                      <tr
                        key={title.id}
                        className={`${title.status === "inactive" ? "is-inactive-row " : ""}${
                          isMenuOpen ? "has-active-menu" : ""
                        }`}
                        style={isMenuOpen ? { position: "relative", zIndex: 60 } : undefined}
                      >
                        <td className="td-num">{rowNumber}</td>
                        <td className="td-name">{title.name}</td>
                        <td className="td-status">
                          <span
                            className={`entity-status-pill ${
                              title.status === "active" ? "is-active" : "is-inactive"
                            }`}
                          >
                            <span className="entity-status-dot" aria-hidden="true" />
                            <span>{title.status === "active" ? "Active" : "Inactive"}</span>
                          </span>
                        </td>
                        <td className="td-created">{formatCreatedDate(title.createdAt)}</td>
                        {/* Actions cell - NOT implemented in employee view */}
                        {roleView !== "employee" && (
                          <td className="td-actions" onClick={(e) => e.stopPropagation()}>
                            <div className="job-titles-actions-wrap">
                              <button
                                type="button"
                                className="job-titles-edit-link"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  openEditJobTitleModal(title);
                                }}
                                title={`Edit ${title.name}`}
                              >
                                Edit
                              </button>

                              <div className={`entity-menu-wrap ${isMenuOpen ? "is-open" : ""}`}>
                                <button
                                  type="button"
                                  className="entity-menu-btn"
                                  aria-label={`More options for ${title.name}`}
                                  onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setActiveJobTitleMenuId((prev) =>
                                      prev === title.id ? null : title.id,
                                    );
                                  }}
                                >
                                  <MoreVertical size={16} />
                                </button>

                                {isMenuOpen && (
                                  <div
                                    className="entity-action-popover"
                                    role="menu"
                                    onClick={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      className="entity-action-item"
                                      role="menuitem"
                                      onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setActiveJobTitleMenuId(null);
                                        openEditJobTitleModal(title);
                                      }}
                                    >
                                      <Pencil size={14} aria-hidden="true" />
                                      <span>Edit</span>
                                    </button>

                                    <button
                                      type="button"
                                      className={`entity-action-item ${
                                        title.status === "active"
                                          ? "is-deactivate"
                                          : "is-reactivate"
                                      }`}
                                      role="menuitem"
                                      onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setActiveJobTitleMenuId(null);
                                        if (title.status === "active") {
                                          setDeactivatingJobTitle(title);
                                        } else {
                                          void handleToggleJobTitleStatus(title);
                                        }
                                      }}
                                      disabled={actionBusy}
                                    >
                                      {title.status === "active" ? (
                                        <>
                                          <Trash2 size={14} aria-hidden="true" />
                                          <span>Deactivate</span>
                                        </>
                                      ) : (
                                        <>
                                          <Lightbulb size={14} aria-hidden="true" />
                                          <span>Reactivate</span>
                                        </>
                                      )}
                                    </button>

                                    {/* Access link (dev branch feature) */}
                                    <Link
                                      to={orgPath(orgSlug, `access?jobRole=${title.id}`)}
                                      className="entity-action-item"
                                      role="menuitem"
                                      onClick={() => setActiveJobTitleMenuId(null)}
                                    >
                                      <Shield size={14} aria-hidden="true" />
                                      <span>Access</span>
                                    </Link>
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="job-titles-pagination">
            <span className="job-titles-pagination-info">
              Showing {fromIndex}-{toIndex} of {totalJobTitles} job titles
            </span>
            <div className="job-titles-pagination-btns">
              <button
                type="button"
                disabled={jobTitlePage <= 1}
                onClick={() => setJobTitlePage((p) => Math.max(1, p - 1))}
                className="pagination-btn"
                aria-label="Previous page"
              >
                <ChevronLeft size={16} />
              </button>
              {Array.from({ length: Math.max(1, totalJobTitlePages) }).map((_, idx) => {
                const pageNum = idx + 1;
                return (
                  <button
                    key={pageNum}
                    type="button"
                    className={`pagination-page-btn${pageNum === jobTitlePage ? " is-active" : ""}`}
                    onClick={() => setJobTitlePage(pageNum)}
                    aria-current={pageNum === jobTitlePage ? "page" : undefined}
                  >
                    {pageNum}
                  </button>
                );
              })}
              <button
                type="button"
                disabled={jobTitlePage >= totalJobTitlePages}
                onClick={() => setJobTitlePage((p) => Math.min(totalJobTitlePages, p + 1))}
                className="pagination-btn"
                aria-label="Next page"
              >
                <ChevronRight size={16} />
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  };

  return (
    <div className="entity-management-container">
      {selectedDepartment ? (
        <div className="dept-detail-container">
          <button
            type="button"
            className="dept-back-btn"
            onClick={() => setSelectedDepartment(null)}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            <span>Go Back</span>
          </button>

          <div className="dept-detail-header">
            <div className="dept-detail-title-wrap">
              <h2>{selectedDepartment.name}</h2>
              <p>View department details and the employees in this department.</p>
            </div>
            {canManageCurrentTab && (
              <div className="dept-detail-header-actions">
                <button
                  type="button"
                  className="dept-action-btn"
                  onClick={() => {
                    setSelectedMemberToAdd("");
                    setAddMemberModalOpen(true);
                  }}
                >
                  <Plus size={16} aria-hidden="true" />
                  <span>Add Member</span>
                </button>
                <button
                  type="button"
                  className="dept-action-btn"
                  onClick={() => openEditModal(selectedDepartment)}
                >
                  <Pencil size={15} aria-hidden="true" />
                  <span>Edit Department</span>
                </button>
              </div>
            )}
          </div>

          <div className="dept-summary-card">
            <div className="dept-summary-col">
              <div className="dept-summary-label">Department Name</div>
              <div className="dept-summary-val">{selectedDepartment.name}</div>
            </div>
            <div className="dept-summary-divider" />
            <div className="dept-summary-col">
              <div className="dept-summary-label">Total Employees</div>
              <div className="dept-summary-val">
                <Users size={18} className="dept-summary-icon" aria-hidden="true" />
                <span>{deptEmpTotal}</span>
              </div>
            </div>
            <div className="dept-summary-divider" />
            <div className="dept-summary-col">
              <div className="dept-summary-label">Status</div>
              <div className="dept-summary-val">
                <span
                  className={`entity-status-pill ${
                    selectedDepartment.status === "active" ? "is-active" : "is-inactive"
                  }`}
                >
                  <span className="entity-status-dot" aria-hidden="true" />
                  <span>{selectedDepartment.status === "active" ? "Active" : "Inactive"}</span>
                </span>
              </div>
            </div>
          </div>

          <div className="entity-table-card dept-employees-card">
            <div className="entity-table-wrap">
              <table className="entity-table" aria-label="Department employees">
                <thead>
                  <tr>
                    <th
                      className="is-sortable"
                      onClick={() => {
                        if (deptEmpSortBy === "name") {
                          setDeptEmpSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
                        } else {
                          setDeptEmpSortBy("name");
                          setDeptEmpSortOrder("asc");
                        }
                      }}
                    >
                      <div className="th-sort-inner">
                        <span>Employee Name</span>
                        <ArrowUpDown size={12} className="sort-icon" />
                      </div>
                    </th>
                    <th
                      className="is-sortable"
                      onClick={() => {
                        if (deptEmpSortBy === "employeeNumber") {
                          setDeptEmpSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
                        } else {
                          setDeptEmpSortBy("employeeNumber");
                          setDeptEmpSortOrder("asc");
                        }
                      }}
                    >
                      <div className="th-sort-inner">
                        <span>Employee ID</span>
                        <ArrowUpDown size={12} className="sort-icon" />
                      </div>
                    </th>
                    <th>Job Role</th>
                    <th>Employment Type</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {deptEmployeesLoading ? (
                    <tr>
                      <td colSpan={5} className="entity-loading-cell">
                        <LoadingMark label="Loading department employees…" />
                      </td>
                    </tr>
                  ) : sortedDeptEmployees.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="entity-empty-cell">
                        <div className="entity-table-empty-notice">
                          <Users size={24} />
                          <p>No employees in this department yet.</p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    sortedDeptEmployees.map((emp) => {
                      const fullName =
                        `${emp.firstName || ""} ${emp.lastName || ""}`.trim() || "Employee";
                      const role = emp.designation || emp.roleName || "—";
                      const type = emp.employmentType || "Full-time";
                      const statusLabel =
                        emp.employmentStatus === "active"
                          ? "Onboarded"
                          : emp.employmentStatus === "invited"
                            ? "Invited"
                            : emp.employmentStatus === "exited"
                              ? "Exited"
                              : "Onboarded";

                      return (
                        <tr key={emp.id || emp.membershipId}>
                          <td className="entity-name-cell">
                            <span className="entity-name-text">{fullName}</span>
                          </td>
                          <td className="is-muted-cell">{emp.employeeNumber || "—"}</td>
                          <td className="is-muted-cell">{role}</td>
                          <td className="is-muted-cell">{type}</td>
                          <td className="entity-status-cell">
                            <span className="entity-status-pill is-active">
                              <span className="entity-status-dot" aria-hidden="true" />
                              <span>{statusLabel}</span>
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="dept-table-footer">
              <div className="dept-table-count">
                {deptEmpTotal > 0
                  ? `Showing ${(deptEmpPage - 1) * 10 + 1}-${Math.min(deptEmpPage * 10, deptEmpTotal)} of ${deptEmpTotal} employees`
                  : "Showing 0 employees"}
              </div>

              {sortedDeptEmployees.length > 0 && (
                <div className="entity-pagination-bar" aria-label="Department employees pagination">
                  <button
                    type="button"
                    className="entity-page-btn"
                    disabled={deptEmpPage <= 1}
                    onClick={() => handleDeptEmpPageChange(deptEmpPage - 1)}
                    aria-label="Previous page"
                  >
                    <ChevronLeft size={16} />
                  </button>

                  {Array.from({ length: Math.max(1, deptEmpTotalPages) }).map((_, idx) => {
                    const pageNum = idx + 1;
                    return (
                      <button
                        key={pageNum}
                        type="button"
                        className={`entity-page-btn${pageNum === deptEmpPage ? " is-active" : ""}`}
                        onClick={() => handleDeptEmpPageChange(pageNum)}
                      >
                        {pageNum}
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    className="entity-page-btn"
                    disabled={deptEmpPage >= deptEmpTotalPages}
                    onClick={() => handleDeptEmpPageChange(deptEmpPage + 1)}
                    aria-label="Next page"
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Hero Header matching dev branch */}
          <header className="structure-hero">
            <div className="structure-hero-icon" aria-hidden="true">
              <Network size={20} strokeWidth={2} />
            </div>
            <div className="structure-hero-copy">
              <h1>Entity structure</h1>
              <p>
                Define departments, job titles, and employment details used to manage and onboard
                employees.
              </p>
            </div>
          </header>

          {/* Top Tab Bar: Departments, Job titles, Levels, Employee types, Cost centers, Revenue centers */}
          <nav className="entity-nav-bar" role="tablist" aria-label="Entity structure sections">
            {visibleTabs.map((tab) => {
              const isActive = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`entity-nav-tab${isActive ? " is-active" : ""}`}
                  onClick={() => handleTabChange(tab.key)}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Render dedicated Job Titles section or standard table layout */}
          {activeTab === "titles" ? (
            renderJobTitlesSection()
          ) : (
            <>
              {/* Search & Filter Bar - only rendered when details exist or search/filter is active */}
              {showFilterBar ? (
                <div className="entity-filter-bar">
                  {/* Left: Search input with search icon & dynamic placeholder */}
                  <div className="entity-search-box">
                    <Search size={18} className="entity-search-icon" aria-hidden="true" />
                    <input
                      type="text"
                      className="entity-search-input"
                      placeholder={currentTabConfig.searchPlaceholder}
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      aria-label={currentTabConfig.searchPlaceholder}
                    />
                  </div>

                  {/* Right: Statuses/Types dropdown filter & Create button */}
                  <div className="entity-filter-controls">
                    {activeTab === "employeeTypes" ? (
                      <div className="entity-status-select-wrap">
                        <label htmlFor="entity-type-kind-filter" className="entity-status-label">
                          Type
                        </label>
                        <select
                          id="entity-type-kind-filter"
                          className="entity-status-select"
                          value={typeKindFilter}
                          onChange={(e) => {
                            setLoading(true);
                            setTypeKindFilter(e.target.value as "all" | "default" | "custom");
                            setPage(1);
                          }}
                        >
                          <option value="all">All types</option>
                          <option value="default">Default</option>
                          <option value="custom">Custom</option>
                        </select>
                      </div>
                    ) : (
                      <div className="entity-status-select-wrap">
                        <label htmlFor="entity-status-filter" className="entity-status-label">
                          Statuses
                        </label>
                        <select
                          id="entity-status-filter"
                          className="entity-status-select"
                          value={statusFilter}
                          onChange={(e) => {
                            setLoading(true);
                            setStatusFilter(e.target.value as StatusFilter);
                            setPage(1);
                          }}
                        >
                          <option value="all">All Statuses</option>
                          <option value="active">Active</option>
                          <option value="inactive">Inactive</option>
                        </select>
                      </div>
                    )}

                    {canAddCurrentEntity ? (
                      <button
                        type="button"
                        className="entity-add-btn"
                        onClick={openCreateModal}
                        title={
                          activeTab === "departments"
                            ? "Create Department"
                            : `Add ${currentTabConfig.singular}`
                        }
                      >
                        <Plus size={16} aria-hidden="true" />
                        <span>
                          {activeTab === "departments"
                            ? "Create Department"
                            : `Add ${currentTabConfig.singular}`}
                        </span>
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {/* Main Table Card (100% width, no horizontal/vertical scrollbars) */}
              <div className="entity-table-card">
                {error ? (
                  <div className="entity-error-state" role="alert">
                    <Ban size={24} className="entity-error-icon" aria-hidden="true" />
                    <div className="entity-error-copy">
                      <h4>Failed to load {currentTabConfig.label.toLowerCase()}</h4>
                      <p>{error}</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => void fetchData()}
                    >
                      <RefreshCw size={14} aria-hidden="true" />
                      <span>Retry</span>
                    </button>
                  </div>
                ) : loading ? (
                  <div className="entity-loading-wrap">
                    <LoadingMark label={`Loading ${currentTabConfig.label.toLowerCase()}…`} />
                  </div>
                ) : hasRows && rows ? (
                  <div className="entity-table-wrap">
                    <table className="entity-table" aria-label={`${currentTabConfig.label} table`}>
                      <thead>
                        {activeTab === "departments" && (
                          <tr>
                            <th className="is-sortable" onClick={() => handleSort("name")}>
                              <div className="th-sort-inner">
                                <span>Departments</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("employees")}>
                              <div className="th-sort-inner">
                                <span>Employees</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("status")}>
                              <div className="th-sort-inner">
                                <span>Status</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("createdAt")}>
                              <div className="th-sort-inner">
                                <span>Created On</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            {roleView !== "employee" && (
                              <th className="is-actions th-col-actions">Actions</th>
                            )}
                          </tr>
                        )}

                        {activeTab === "levels" && (
                          <tr>
                            <th className="is-sortable" onClick={() => handleSort("rank")}>
                              <div className="th-sort-inner">
                                <span>Rank</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("name")}>
                              <div className="th-sort-inner">
                                <span>Levels</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("code")}>
                              <div className="th-sort-inner">
                                <span>Code</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("employees")}>
                              <div className="th-sort-inner">
                                <span>Employees</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("status")}>
                              <div className="th-sort-inner">
                                <span>Status</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            {roleView !== "employee" && (
                              <th className="is-actions th-col-actions">Actions</th>
                            )}
                          </tr>
                        )}

                        {activeTab === "employeeTypes" && (
                          <tr>
                            <th className="is-sortable" onClick={() => handleSort("name")}>
                              <div className="th-sort-inner">
                                <span>Employee types</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("code")}>
                              <div className="th-sort-inner">
                                <span>Code</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("employees")}>
                              <div className="th-sort-inner">
                                <span>Employees</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("isDefault")}>
                              <div className="th-sort-inner">
                                <span>Default</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th>Description</th>
                            {roleView !== "employee" && (
                              <th className="is-actions th-col-actions">Actions</th>
                            )}
                          </tr>
                        )}

                        {activeTab === "costCenters" && (
                          <tr>
                            <th className="is-sortable" onClick={() => handleSort("name")}>
                              <div className="th-sort-inner">
                                <span>Cost centers</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("code")}>
                              <div className="th-sort-inner">
                                <span>Code</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("owner")}>
                              <div className="th-sort-inner">
                                <span>Owner</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("employees")}>
                              <div className="th-sort-inner">
                                <span>Employees</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("budget")}>
                              <div className="th-sort-inner">
                                <span>Budget</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("status")}>
                              <div className="th-sort-inner">
                                <span>Status</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            {roleView !== "employee" && (
                              <th className="is-actions th-col-actions">Actions</th>
                            )}
                          </tr>
                        )}

                        {activeTab === "revenueCenters" && (
                          <tr>
                            <th className="is-sortable" onClick={() => handleSort("name")}>
                              <div className="th-sort-inner">
                                <span>Revenue centers</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("code")}>
                              <div className="th-sort-inner">
                                <span>Code</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("owner")}>
                              <div className="th-sort-inner">
                                <span>Owner</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("employees")}>
                              <div className="th-sort-inner">
                                <span>Employees</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            <th className="is-sortable" onClick={() => handleSort("status")}>
                              <div className="th-sort-inner">
                                <span>Status</span>
                                <ArrowUpDown size={12} className="sort-icon" />
                              </div>
                            </th>
                            {roleView !== "employee" && (
                              <th className="is-actions th-col-actions">Actions</th>
                            )}
                          </tr>
                        )}
                      </thead>
                      <tbody>
                        {rows.map((row) => (
                          <tr
                            key={row.id}
                            className={
                              `${row.status === "inactive" ? "is-muted-row" : ""}${
                                activeMenuId === row.id ? " has-active-menu" : ""
                              }`.trim() || undefined
                            }
                          >
                            {/* 1. Departments tab */}
                            {activeTab === "departments" && (
                              <>
                                <td className="entity-name-cell">
                                  <span className="entity-name-text">{row.name}</span>
                                </td>
                                <td className="entity-employees-cell">
                                  {formatEmployeeCount(row.employeesCount)}
                                </td>
                                <td className="entity-status-cell">
                                  <span
                                    className={`entity-status-pill ${
                                      row.status === "active" ? "is-active" : "is-inactive"
                                    }`}
                                  >
                                    <span className="entity-status-dot" aria-hidden="true" />
                                    <span>{row.status === "active" ? "Active" : "Inactive"}</span>
                                  </span>
                                </td>
                                <td className="is-muted-cell">
                                  {formatCreatedDate(row.createdAt)}
                                </td>
                              </>
                            )}

                            {/* 3. Levels tab */}
                            {activeTab === "levels" && (
                              <>
                                <td className="is-muted-cell">
                                  {row.raw.rank !== undefined ? String(row.raw.rank) : "—"}
                                </td>
                                <td className="entity-name-cell">
                                  <span className="entity-name-text">{row.name}</span>
                                  {row.description ? (
                                    <div className="entity-subtext">{row.description}</div>
                                  ) : null}
                                </td>
                                <td className="is-muted-cell">{row.code || "—"}</td>
                                <td className="entity-employees-cell">
                                  {formatEmployeeCount(row.employeesCount)}
                                </td>
                                <td className="entity-status-cell">
                                  <span
                                    className={`entity-status-pill ${
                                      row.status === "active" ? "is-active" : "is-inactive"
                                    }`}
                                  >
                                    <span className="entity-status-dot" aria-hidden="true" />
                                    <span>{row.status === "active" ? "Active" : "Inactive"}</span>
                                  </span>
                                </td>
                              </>
                            )}

                            {/* 4. Employee Types tab */}
                            {activeTab === "employeeTypes" && (
                              <>
                                <td className="entity-name-cell">
                                  <span className="entity-name-text">{row.name}</span>
                                </td>
                                <td className="is-muted-cell">{row.code || "—"}</td>
                                <td className="entity-employees-cell">
                                  {formatEmployeeCount(row.employeesCount)}
                                </td>
                                <td>
                                  {row.raw.isDefault ? (
                                    <span className="entity-default-badge">Default</span>
                                  ) : (
                                    <span className="is-muted-cell">—</span>
                                  )}
                                </td>
                                <td className="is-muted-cell">{row.description || "—"}</td>
                              </>
                            )}

                            {/* 5. Cost Centers tab */}
                            {activeTab === "costCenters" && (
                              <>
                                <td className="entity-name-cell">
                                  <span className="entity-name-text">{row.name}</span>
                                </td>
                                <td className="is-muted-cell">{row.code || "—"}</td>
                                <td className="is-muted-cell">
                                  {(row.raw.owner as any)?.name || "—"}
                                </td>
                                <td className="entity-employees-cell">
                                  {formatEmployeeCount(row.employeesCount)}
                                </td>
                                <td className="is-muted-cell">
                                  {String(row.raw.budgetAmount || "—")}
                                </td>
                                <td className="entity-status-cell">
                                  <span
                                    className={`entity-status-pill ${
                                      row.status === "active" ? "is-active" : "is-inactive"
                                    }`}
                                  >
                                    <span className="entity-status-dot" aria-hidden="true" />
                                    <span>{row.status === "active" ? "Active" : "Inactive"}</span>
                                  </span>
                                </td>
                              </>
                            )}

                            {/* 6. Revenue Centers tab */}
                            {activeTab === "revenueCenters" && (
                              <>
                                <td className="entity-name-cell">
                                  <span className="entity-name-text">{row.name}</span>
                                </td>
                                <td className="is-muted-cell">{row.code || "—"}</td>
                                <td className="is-muted-cell">
                                  {(row.raw.owner as any)?.name || "—"}
                                </td>
                                <td className="entity-employees-cell">
                                  {formatEmployeeCount(row.employeesCount)}
                                </td>
                                <td className="entity-status-cell">
                                  <span
                                    className={`entity-status-pill ${
                                      row.status === "active" ? "is-active" : "is-inactive"
                                    }`}
                                  >
                                    <span className="entity-status-dot" aria-hidden="true" />
                                    <span>{row.status === "active" ? "Active" : "Inactive"}</span>
                                  </span>
                                </td>
                              </>
                            )}

                            {/* Actions: View Link Button + Three-dot Menu */}
                            {roleView !== "employee" && (
                              <td
                                className="entity-actions-cell th-col-actions"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="entity-actions-wrap">
                                  <button
                                    type="button"
                                    className="entity-view-btn"
                                    onClick={() => handleViewRow(row)}
                                    title={`View ${row.name} details`}
                                  >
                                    View
                                  </button>

                                  {canManageCurrentTab ? (
                                    <div
                                      className={`entity-menu-wrap${activeMenuId === row.id ? " is-open" : ""}`}
                                    >
                                      <button
                                        type="button"
                                        className="entity-menu-btn"
                                        aria-label={`More options for ${row.name}`}
                                        aria-haspopup="true"
                                        aria-expanded={activeMenuId === row.id}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setActiveMenuId((prev) =>
                                            prev === row.id ? null : row.id,
                                          );
                                        }}
                                      >
                                        <MoreVertical size={16} />
                                      </button>

                                      {activeMenuId === row.id ? (
                                        <div
                                          className="entity-action-popover"
                                          ref={menuRef}
                                          role="menu"
                                        >
                                          <button
                                            type="button"
                                            className="entity-action-item is-view"
                                            role="menuitem"
                                            onClick={() => {
                                              setActiveMenuId(null);
                                              handleViewRow(row);
                                            }}
                                          >
                                            <Eye size={14} aria-hidden="true" />
                                            <span>View</span>
                                          </button>

                                          <button
                                            type="button"
                                            className="entity-action-item"
                                            role="menuitem"
                                            onClick={() => openEditModal(row)}
                                          >
                                            <Pencil size={14} aria-hidden="true" />
                                            <span>Edit</span>
                                          </button>

                                          {/* Deactivate/Reactivate only for entities with status (not employeeTypes) */}
                                          {activeTab !== "employeeTypes" && (
                                            <button
                                              type="button"
                                              className={`entity-action-item ${
                                                row.status === "active"
                                                  ? "is-deactivate"
                                                  : "is-reactivate"
                                              }`}
                                              role="menuitem"
                                              onClick={() => {
                                                setActiveMenuId(null);
                                                if (row.status === "active") {
                                                  setDeactivatingRow(row);
                                                } else {
                                                  void handleToggleStatus(row);
                                                }
                                              }}
                                              disabled={actionBusy}
                                            >
                                              {row.status === "active" ? (
                                                <>
                                                  <Trash2 size={14} aria-hidden="true" />
                                                  <span>Deactivate</span>
                                                </>
                                              ) : (
                                                <>
                                                  <Lightbulb size={14} aria-hidden="true" />
                                                  <span>Reactive</span>
                                                </>
                                              )}
                                            </button>
                                          )}

                                          {/* Delete option for employeeTypes or custom records */}
                                          {(activeTab === "employeeTypes" ||
                                            (activeTab === "departments"
                                              ? !row.raw.instanceManaged || isSuperadmin
                                              : true)) && (
                                            <button
                                              type="button"
                                              className="entity-action-item is-danger"
                                              role="menuitem"
                                              onClick={() => {
                                                setActiveMenuId(null);
                                                setDeletingRow(row);
                                              }}
                                            >
                                              <Trash2 size={14} aria-hidden="true" />
                                              <span>Delete</span>
                                            </button>
                                          )}
                                        </div>
                                      ) : null}
                                    </div>
                                  ) : null}
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  /* Empty State — NO table element, NO thead headings, clean standalone empty card */
                  <div className="entity-empty-wrap">
                    <div className="entity-empty-state">
                      <div className="entity-empty-icon" aria-hidden="true">
                        {getEmptyStateIcon()}
                      </div>
                      <h3>{getEmptyStateTitle()}</h3>
                      <p>{getEmptyStateDescription()}</p>
                      {renderEmptyStateAction()}
                    </div>
                  </div>
                )}

                {/* Bottom Pagination Bar - always shown with < > and page number */}
                {hasRows && totalCount > 0 ? (
                  <div className="entity-table-footer">
                    <span className="entity-table-footer-info">
                      Showing {(page - 1) * PAGE_SIZE + 1}-{Math.min(page * PAGE_SIZE, totalCount)}{" "}
                      of {totalCount} {currentTabConfig.label.toLowerCase()}
                    </span>
                    <div className="entity-pagination-bar" aria-label="Pagination Navigation">
                      <button
                        type="button"
                        className="entity-page-btn"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        aria-label="Previous page"
                        title="Previous page"
                      >
                        <ChevronLeft size={16} />
                      </button>

                      {Array.from({ length: Math.max(1, totalPages) }).map((_, idx) => {
                        const pageNumber = idx + 1;
                        return (
                          <button
                            key={pageNumber}
                            type="button"
                            className={`entity-page-btn${pageNumber === page ? " is-active" : ""}`}
                            onClick={() => setPage(pageNumber)}
                            aria-current={pageNumber === page ? "page" : undefined}
                          >
                            {pageNumber}
                          </button>
                        );
                      })}

                      <button
                        type="button"
                        className="entity-page-btn"
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        aria-label="Next page"
                        title="Next page"
                      >
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            </>
          )}
        </>
      )}

      {/* Edit Department Modal (Screenshot 2) */}
      {editingRow && activeTab === "departments" && canManageCurrentTab && (
        <div className="entity-modal-overlay" role="dialog" aria-modal="true">
          <div className="entity-modal-card is-compact">
            <header className="entity-modal-header">
              <div>
                <h2>Edit Department</h2>
                <p className="entity-modal-subtitle">Update the department details.</p>
              </div>
              <button
                type="button"
                className="entity-modal-close-btn"
                aria-label="Close modal"
                onClick={() => setEditingRow(null)}
              >
                <X size={18} />
              </button>
            </header>

            <form onSubmit={handleSave} noValidate>
              <div className="entity-modal-body">
                {deptModalError && (
                  <div className="entity-modal-error-banner" role="alert">
                    <AlertCircle size={16} />
                    <span>{deptModalError}</span>
                  </div>
                )}
                <div className="field-group">
                  <FieldLabel required>Department Name</FieldLabel>
                  <input
                    id="form-edit-dept-name"
                    type="text"
                    className={`text-input${deptNameError ? " has-error" : ""}`}
                    value={formName}
                    onChange={(e) => {
                      setFormName(e.target.value);
                      if (deptNameError) setDeptNameError(null);
                      if (deptModalError) setDeptModalError(null);
                    }}
                    placeholder="Enter department name"
                  />
                  {deptNameError ? (
                    <p className="field-error-text" role="alert">
                      <AlertCircle size={13} />
                      <span>{deptNameError}</span>
                    </p>
                  ) : (
                    <p className="field-help-text">
                      Department name must be unique within the organization.
                    </p>
                  )}
                </div>
              </div>

              <footer className="entity-modal-footer is-split">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={actionBusy}
                  onClick={() => {
                    setEditingRow(null);
                    setDeptModalError(null);
                    setDeptNameError(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={actionBusy}>
                  {actionBusy ? "Saving…" : "Save Changes"}
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}

      {/* Create Department 2-Step Modal (Screenshots 4 & 5) */}
      {creating && activeTab === "departments" && canManageCurrentTab && (
        <div className="entity-modal-overlay" role="dialog" aria-modal="true">
          <div className="entity-modal-card is-compact">
            <header className="entity-modal-header">
              <div>
                <h2>Create Department</h2>
                <p className="entity-modal-subtitle">Add a new department to your organization.</p>
              </div>
              <button
                type="button"
                className="entity-modal-close-btn"
                aria-label="Close modal"
                onClick={() => {
                  setCreating(false);
                  setCreateDeptStep(1);
                  setDeptModalError(null);
                  setDeptNameError(null);
                }}
              >
                <X size={18} />
              </button>
            </header>

            {createDeptStep === 1 ? (
              <form
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!formName.trim()) {
                    setDeptNameError("Department name is required. Please enter a name.");
                    setDeptModalError("Please enter a department name.");
                    return;
                  }
                  setDeptNameError(null);
                  setDeptModalError(null);
                  setCreateDeptStep(2);
                }}
              >
                <div className="entity-modal-body">
                  {deptModalError && (
                    <div className="entity-modal-error-banner" role="alert">
                      <AlertCircle size={16} />
                      <span>{deptModalError}</span>
                    </div>
                  )}
                  <div className="field-group">
                    <FieldLabel required>Department Name</FieldLabel>
                    <input
                      id="form-create-dept-name"
                      type="text"
                      className={`text-input${deptNameError ? " has-error" : ""}`}
                      value={formName}
                      onChange={(e) => {
                        setFormName(e.target.value);
                        if (deptNameError) setDeptNameError(null);
                        if (deptModalError) setDeptModalError(null);
                      }}
                      placeholder="Enter department name"
                      autoFocus
                    />
                    {deptNameError ? (
                      <p className="field-error-text" role="alert">
                        <AlertCircle size={13} />
                        <span>{deptNameError}</span>
                      </p>
                    ) : (
                      <p className="field-help-text">
                        Department name must be unique within the organization.
                      </p>
                    )}
                  </div>
                </div>

                <footer className="entity-modal-footer is-split">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setCreating(false);
                      setCreateDeptStep(1);
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary">
                    Next
                  </button>
                </footer>
              </form>
            ) : (
              <form onSubmit={handleSave}>
                <div className="entity-modal-body">
                  <div className="field-group">
                    <FieldLabel>Description(Optional)</FieldLabel>
                    <textarea
                      id="form-create-dept-desc"
                      className="text-input"
                      rows={3}
                      value={formDescription}
                      onChange={(e) => setFormDescription(e.target.value)}
                      placeholder="Enter a description about this department (optional)"
                    />
                  </div>

                  <div className="field-group">
                    <FieldLabel>Add in members(Optional)</FieldLabel>
                    <Select
                      id="form-create-dept-member"
                      value={selectedMemberToAdd}
                      onChange={(val) => setSelectedMemberToAdd(val)}
                      options={[
                        { value: "", label: "Select member (optional)" },
                        ...allOrgEmployees.map((emp) => ({
                          value: emp.id,
                          label: emp.name,
                        })),
                      ]}
                    />
                  </div>
                </div>

                <footer className="entity-modal-footer is-split">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setCreateDeptStep(1)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={actionBusy}>
                    {actionBusy ? "Creating…" : "Create"}
                  </button>
                </footer>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Deactivate Entity Confirmation Modal (Screenshot 3) */}
      {deactivatingRow && canManageCurrentTab && (
        <div className="entity-modal-overlay" role="dialog" aria-modal="true">
          <div className="entity-modal-card is-deactivate-dialog">
            <button
              type="button"
              className="entity-modal-close-btn deact-close-btn"
              aria-label="Close modal"
              onClick={() => setDeactivatingRow(null)}
            >
              <X size={18} />
            </button>

            <div className="deactivate-dialog-body">
              <div className="deactivate-icon-badge">
                <Trash2 size={24} aria-hidden="true" />
              </div>
              <h3>Deactivate {currentTabConfig.singular}</h3>
              <p className="deactivate-text">
                Are you sure you want to deactivate &ldquo;{deactivatingRow.name}&rdquo;?
              </p>
              <p className="deactivate-subtext">
                This {currentTabConfig.singular.toLowerCase()} will be marked as inactive and will
                no longer be available for new employee assignments.
              </p>
            </div>

            <div className="deactivate-footer-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={actionBusy}
                onClick={() => setDeactivatingRow(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger-solid"
                disabled={actionBusy}
                onClick={async () => {
                  const rowToDeact = deactivatingRow;
                  setDeactivatingRow(null);
                  await handleToggleStatus(rowToDeact);
                }}
              >
                {actionBusy ? "Deactivating…" : "Deactivate"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Creation Success Confirmation Modal (Matches Screenshot) */}
      {createdSuccessInfo && (
        <div className="entity-modal-overlay" role="dialog" aria-modal="true">
          <div className="entity-modal-card is-success-dialog">
            <button
              type="button"
              className="entity-modal-close-btn deact-close-btn"
              aria-label="Close modal"
              onClick={() => setCreatedSuccessInfo(null)}
            >
              <X size={18} />
            </button>

            <div className="success-dialog-body">
              <div className="success-icon-badge">
                <Check size={32} strokeWidth={2.5} aria-hidden="true" />
              </div>
              <h3>{createdSuccessInfo.typeSingular} Created</h3>
              <p className="success-text">
                The {createdSuccessInfo.typeSingular} has been created successfully.
              </p>
              <div className="success-footer-action">
                <button
                  type="button"
                  className="btn-success-primary"
                  onClick={() => setCreatedSuccessInfo(null)}
                >
                  View {createdSuccessInfo.typePlural}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add Member Modal (Department Detail View) */}
      {addMemberModalOpen && selectedDepartment && canManageCurrentTab && (
        <div className="entity-modal-overlay" role="dialog" aria-modal="true">
          <div className="entity-modal-card is-compact">
            <header className="entity-modal-header">
              <div>
                <h2>Add Member</h2>
                <p className="entity-modal-subtitle">
                  Add an employee to {selectedDepartment.name} department.
                </p>
              </div>
              <button
                type="button"
                className="entity-modal-close-btn"
                aria-label="Close modal"
                onClick={() => {
                  setAddMemberModalOpen(false);
                  setSelectedMemberToAdd("");
                }}
              >
                <X size={18} />
              </button>
            </header>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!selectedMemberToAdd) {
                  showError("Please select a member to add.");
                  return;
                }
                setActionBusy(true);
                try {
                  await api(`/api/org/employees/${selectedMemberToAdd}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ departmentId: selectedDepartment.id }),
                  });
                  showSuccess("Member added to department.");
                  setAddMemberModalOpen(false);
                  setSelectedMemberToAdd("");
                  void loadDepartmentEmployees(selectedDepartment.id, deptEmpPage);
                  void fetchData();
                } catch (err) {
                  showError(err instanceof Error ? err.message : "Failed to add member.");
                } finally {
                  setActionBusy(false);
                }
              }}
            >
              <div className="entity-modal-body">
                <div className="field-group">
                  <FieldLabel required>Select Member</FieldLabel>
                  <Select
                    id="form-add-member-select"
                    value={selectedMemberToAdd}
                    onChange={(val) => setSelectedMemberToAdd(val)}
                    options={[
                      { value: "", label: "Choose an employee..." },
                      ...availableMembersToAdd.map((m) => ({
                        value: m.id,
                        label: m.name,
                      })),
                    ]}
                  />
                </div>
              </div>

              <footer className="entity-modal-footer is-split">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={actionBusy}
                  onClick={() => {
                    setAddMemberModalOpen(false);
                    setSelectedMemberToAdd("");
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={actionBusy}>
                  {actionBusy ? "Adding…" : "Add Member"}
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}

      {/* Deactivate Job Title Confirmation Modal (Screenshot 3) */}
      {deactivatingJobTitle && (
        <div className="entity-modal-overlay" role="dialog" aria-modal="true">
          <div className="entity-modal-card is-deactivate-dialog">
            <button
              type="button"
              className="entity-modal-close-btn deact-close-btn"
              aria-label="Close modal"
              onClick={() => setDeactivatingJobTitle(null)}
            >
              <X size={18} />
            </button>

            <div className="deactivate-dialog-body">
              <div className="deactivate-icon-badge">
                <Trash2 size={24} aria-hidden="true" />
              </div>
              <h3>Deactivate Job Title</h3>
              <p className="deactivate-text">
                Are you sure you want to deactivate &ldquo;{deactivatingJobTitle.name}&rdquo;?
              </p>
              <p className="deactivate-subtext">
                This Job Title will be marked as inactive and will no longer be available for new
                employee assignments.
              </p>
            </div>

            <div className="deactivate-footer-actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={actionBusy}
                onClick={() => setDeactivatingJobTitle(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger-solid"
                disabled={actionBusy}
                onClick={async () => {
                  const jt = deactivatingJobTitle;
                  setDeactivatingJobTitle(null);
                  await handleToggleJobTitleStatus(jt);
                }}
              >
                {actionBusy ? "Deactivating…" : "Deactivate"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Job Title Modal (Screenshot 5) */}
      {jobTitleModalOpen && (
        <div className="entity-modal-overlay" role="dialog" aria-modal="true">
          <div className="entity-modal-card is-compact">
            <header className="entity-modal-header">
              <div>
                <h2>{jobTitleModalMode === "edit" ? "Edit Job Titles" : "Add Job Title"}</h2>
                <p className="entity-modal-subtitle">
                  {jobTitleModalMode === "edit"
                    ? "Update the job title details."
                    : "Create a new job title."}
                </p>
              </div>
              <button
                type="button"
                className="entity-modal-close-btn"
                aria-label="Close modal"
                onClick={() => {
                  setJobTitleModalOpen(false);
                  setJobTitleModalError(null);
                  setJobTitleNameError(null);
                }}
              >
                <X size={18} />
              </button>
            </header>

            <form onSubmit={handleSaveJobTitle} noValidate>
              <div className="entity-modal-body">
                {jobTitleModalError && (
                  <div className="entity-modal-error-banner" role="alert">
                    <AlertCircle size={16} />
                    <span>{jobTitleModalError}</span>
                  </div>
                )}

                <div className="field-group">
                  <FieldLabel required>Job Titles</FieldLabel>
                  <input
                    id="form-job-title-name"
                    type="text"
                    className={`text-input${jobTitleNameError ? " has-error" : ""}`}
                    value={jobTitleFormName}
                    onChange={(e) => {
                      setJobTitleFormName(e.target.value);
                      if (jobTitleNameError) setJobTitleNameError(null);
                      if (jobTitleModalError) setJobTitleModalError(null);
                    }}
                    placeholder="e.g. Software Engineer"
                  />
                  {jobTitleNameError ? (
                    <p className="field-error-text" role="alert">
                      <AlertCircle size={13} />
                      <span>{jobTitleNameError}</span>
                    </p>
                  ) : (
                    <p className="field-help-text">
                      Use clear and commonly used title(e.g, Software Engineer).
                    </p>
                  )}
                </div>

                <div className="field-group">
                  <FieldLabel required>Department</FieldLabel>
                  <Select
                    id="form-job-title-dept"
                    value={jobTitleFormDeptId}
                    onChange={(val) => {
                      setJobTitleFormDeptId(val);
                      if (jobTitleModalError) setJobTitleModalError(null);
                    }}
                    options={effectiveDepartmentOptions.map((d) => ({
                      value: d.id,
                      label: d.name,
                    }))}
                  />
                </div>

                <div className="field-group">
                  <FieldLabel required>Level</FieldLabel>
                  <Select
                    id="form-job-title-level"
                    value={jobTitleFormLevel}
                    onChange={(val) => setJobTitleFormLevel(val)}
                    options={
                      levelOptions.length > 0
                        ? levelOptions.map((l) => ({ value: l.name, label: l.name }))
                        : [
                            { value: "L-1", label: "L-1" },
                            { value: "L-2", label: "L-2" },
                            { value: "L-3", label: "L-3" },
                            { value: "L-4", label: "L-4" },
                            { value: "L-5", label: "L-5" },
                          ]
                    }
                  />
                </div>

                <div className="field-group">
                  <FieldLabel required>Work arrangement</FieldLabel>
                  <Select
                    id="form-job-title-work-arrangement"
                    value={jobTitleFormWorkArrangement}
                    onChange={(val) => setJobTitleFormWorkArrangement(val)}
                    options={[
                      { value: "On-site", label: "On-site" },
                      { value: "Remote", label: "Remote" },
                      { value: "Hybrid", label: "Hybrid" },
                    ]}
                  />
                </div>
              </div>

              <footer className="entity-modal-footer is-split">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={actionBusy}
                  onClick={() => {
                    setJobTitleModalOpen(false);
                    setJobTitleModalError(null);
                    setJobTitleNameError(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={actionBusy}>
                  {actionBusy
                    ? "Saving…"
                    : jobTitleModalMode === "edit"
                      ? "Save Changes"
                      : "Create"}
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}

      {/* View Modal */}
      {viewingRow && activeTab !== "departments" && activeTab !== "titles" ? (
        <div className="entity-modal-overlay" role="dialog" aria-modal="true">
          <div className="entity-modal-card">
            <header className="entity-modal-header">
              <div>
                <span className="entity-modal-tag">{currentTabConfig.singular} Details</span>
                <h2>{viewingRow.name}</h2>
              </div>
              <button
                type="button"
                className="entity-modal-close-btn"
                aria-label="Close modal"
                onClick={() => setViewingRow(null)}
              >
                <X size={18} />
              </button>
            </header>

            <div className="entity-modal-body">
              <div className="entity-detail-grid">
                {activeTab !== "employeeTypes" && (
                  <div className="entity-detail-item">
                    <span className="entity-detail-label">Status</span>
                    <span
                      className={`entity-status-pill ${
                        viewingRow.status === "active" ? "is-active" : "is-inactive"
                      }`}
                    >
                      <span className="entity-status-dot" aria-hidden="true" />
                      <span>{viewingRow.status === "active" ? "Active" : "Inactive"}</span>
                    </span>
                  </div>
                )}

                <div className="entity-detail-item">
                  <span className="entity-detail-label">Employees</span>
                  <span className="entity-detail-value is-strong">
                    {formatEmployeeCount(viewingRow.employeesCount)}
                  </span>
                </div>

                <div className="entity-detail-item">
                  <span className="entity-detail-label">Created On</span>
                  <span className="entity-detail-value">
                    {formatCreatedDate(viewingRow.createdAt)}
                  </span>
                </div>

                {viewingRow.code ? (
                  <div className="entity-detail-item">
                    <span className="entity-detail-label">Code</span>
                    <span className="entity-detail-value">{viewingRow.code}</span>
                  </div>
                ) : null}

                {activeTab === "levels" && viewingRow.raw.rank !== undefined ? (
                  <div className="entity-detail-item">
                    <span className="entity-detail-label">Rank</span>
                    <span className="entity-detail-value">Level {String(viewingRow.raw.rank)}</span>
                  </div>
                ) : null}

                {activeTab === "employeeTypes" ? (
                  <div className="entity-detail-item">
                    <span className="entity-detail-label">Default Type</span>
                    <span className="entity-detail-value">
                      {viewingRow.raw.isDefault ? "Yes (Default)" : "No"}
                    </span>
                  </div>
                ) : null}

                {(activeTab === "costCenters" || activeTab === "revenueCenters") &&
                viewingRow.raw.owner ? (
                  <div className="entity-detail-item">
                    <span className="entity-detail-label">Center Owner</span>
                    <span className="entity-detail-value">
                      {(viewingRow.raw.owner as any).name || "Assigned"}
                      {(viewingRow.raw.owner as any).title ? (
                        <span className="hint"> ({(viewingRow.raw.owner as any).title})</span>
                      ) : null}
                    </span>
                  </div>
                ) : null}

                {(activeTab === "costCenters" || activeTab === "revenueCenters") &&
                viewingRow.raw.budgetAmount ? (
                  <div className="entity-detail-item">
                    <span className="entity-detail-label">
                      {activeTab === "costCenters" ? "Budget Amount" : "Target Amount"}
                    </span>
                    <span className="entity-detail-value">
                      {String(viewingRow.raw.budgetAmount)}
                    </span>
                  </div>
                ) : null}
              </div>

              {viewingRow.description ? (
                <div className="entity-detail-desc">
                  <span className="entity-detail-label">Description</span>
                  <p>{viewingRow.description}</p>
                </div>
              ) : null}
            </div>

            <footer className="entity-modal-footer">
              {canManageCurrentTab ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    const row = viewingRow;
                    setViewingRow(null);
                    openEditModal(row);
                  }}
                >
                  <Pencil size={14} aria-hidden="true" />
                  <span>Edit</span>
                </button>
              ) : null}
              <button type="button" className="btn btn-primary" onClick={() => setViewingRow(null)}>
                Close
              </button>
            </footer>
          </div>
        </div>
      ) : null}

      {/* Create / Edit Modal (Non-Department tabs) */}
      {(creating || editingRow) && activeTab !== "departments" && activeTab !== "titles" ? (
        <div className="entity-modal-overlay" role="dialog" aria-modal="true">
          <div className="entity-modal-card">
            <header className="entity-modal-header">
              <h2>
                {creating
                  ? `Add ${currentTabConfig.singular}`
                  : `Edit ${currentTabConfig.singular}`}
              </h2>
              <button
                type="button"
                className="entity-modal-close-btn"
                aria-label="Close modal"
                onClick={() => {
                  setCreating(false);
                  setEditingRow(null);
                }}
              >
                <X size={18} />
              </button>
            </header>

            <form onSubmit={handleSave} noValidate>
              <div className="entity-modal-body">
                {entityModalError && (
                  <div className="entity-modal-error-banner" role="alert">
                    <AlertCircle size={16} />
                    <span>{entityModalError}</span>
                  </div>
                )}
                <div className="field-group">
                  <FieldLabel required>{currentTabConfig.singular} Name</FieldLabel>
                  <input
                    id="form-entity-name"
                    type="text"
                    className={`text-input${entityNameError ? " has-error" : ""}`}
                    value={formName}
                    onChange={(e) => {
                      setFormName(e.target.value);
                      if (entityNameError) setEntityNameError(null);
                      if (entityModalError) setEntityModalError(null);
                    }}
                    placeholder={`e.g. ${
                      activeTab === "levels"
                        ? "L1 - Entry Level"
                        : activeTab === "employeeTypes"
                          ? "Full-time"
                          : activeTab === "costCenters"
                            ? "Product R&D"
                            : "Enterprise Sales"
                    }`}
                  />
                  {entityNameError && (
                    <p className="field-error-text" role="alert">
                      <AlertCircle size={13} />
                      <span>{entityNameError}</span>
                    </p>
                  )}
                </div>

                {activeTab === "levels" ? (
                  <div className="field-row">
                    <div className="field-group">
                      <FieldLabel required>Code</FieldLabel>
                      <input
                        id="form-level-code"
                        type="text"
                        className="text-input"
                        value={formCode}
                        onChange={(e) => setFormCode(e.target.value)}
                        placeholder="e.g. L1"
                        required
                      />
                    </div>
                    <div className="field-group">
                      <FieldLabel required>Rank</FieldLabel>
                      <input
                        id="form-level-rank"
                        type="number"
                        min="1"
                        className="text-input"
                        value={String(formExtra.rank || 1)}
                        onChange={(e) =>
                          setFormExtra((prev) => ({ ...prev, rank: Number(e.target.value) }))
                        }
                        required
                      />
                    </div>
                  </div>
                ) : null}

                {activeTab === "employeeTypes" ? (
                  <>
                    <div className="field-group">
                      <FieldLabel>Code</FieldLabel>
                      <input
                        id="form-type-code"
                        type="text"
                        className="text-input"
                        value={formCode}
                        onChange={(e) => setFormCode(e.target.value)}
                        placeholder="e.g. FT"
                      />
                    </div>
                    <div className="field-group">
                      <label className="entity-checkbox-row">
                        <input
                          type="checkbox"
                          checked={Boolean(formExtra.isDefault)}
                          onChange={(e) =>
                            setFormExtra((prev) => ({ ...prev, isDefault: e.target.checked }))
                          }
                        />
                        <span>Set as Default Employee Type</span>
                      </label>
                    </div>
                  </>
                ) : null}

                {activeTab === "costCenters" || activeTab === "revenueCenters" ? (
                  <>
                    <div className="field-row">
                      <div className="field-group">
                        <FieldLabel required>Code</FieldLabel>
                        <input
                          id="form-center-code"
                          type="text"
                          className="text-input"
                          value={formCode}
                          onChange={(e) => setFormCode(e.target.value)}
                          placeholder="e.g. CC-01"
                          required
                        />
                      </div>
                      <div className="field-group">
                        <FieldLabel>
                          {activeTab === "costCenters" ? "Budget Amount" : "Target Amount"}
                        </FieldLabel>
                        <input
                          id="form-center-budget"
                          type="text"
                          className="text-input"
                          value={String(formExtra.budgetAmount || "")}
                          onChange={(e) =>
                            setFormExtra((prev) => ({ ...prev, budgetAmount: e.target.value }))
                          }
                          placeholder="e.g. 500000"
                        />
                      </div>
                    </div>
                    <div className="field-group">
                      <FieldLabel>Center Owner</FieldLabel>
                      <Select
                        id="form-center-owner"
                        value={String(formExtra.ownerMembershipId || "")}
                        onChange={(val) =>
                          setFormExtra((prev) => ({ ...prev, ownerMembershipId: val || null }))
                        }
                        options={[
                          { value: "", label: "No owner assigned" },
                          ...centerOwners.map((o) => ({ value: o.id, label: o.name })),
                        ]}
                      />
                    </div>
                  </>
                ) : null}

                {activeTab !== "employeeTypes" && (
                  <div className="field-group">
                    <FieldLabel>Status</FieldLabel>
                    <Select
                      id="form-entity-status"
                      value={formStatus}
                      onChange={(val) => setFormStatus(val as "active" | "inactive")}
                      options={[
                        { value: "active", label: "Active" },
                        { value: "inactive", label: "Inactive" },
                      ]}
                    />
                  </div>
                )}

                <div className="field-group">
                  <FieldLabel>Description</FieldLabel>
                  <textarea
                    id="form-entity-desc"
                    className="text-input"
                    rows={3}
                    value={formDescription}
                    onChange={(e) => setFormDescription(e.target.value)}
                    placeholder="Optional description or notes..."
                  />
                </div>
              </div>

              <footer className="entity-modal-footer is-split">
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={actionBusy}
                  onClick={() => {
                    setCreating(false);
                    setEditingRow(null);
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={actionBusy}>
                  {actionBusy ? "Saving…" : creating ? "Create" : "Save Changes"}
                </button>
              </footer>
            </form>
          </div>
        </div>
      ) : null}

      {/* Delete Confirmation Modal */}
      <ConfirmDialog
        open={Boolean(deletingRow)}
        title={`Delete ${currentTabConfig.singular}`}
        description={`Are you sure you want to delete "${deletingRow?.name}"? This action cannot be undone.`}
        confirmLabel={actionBusy ? "Deleting…" : "Delete"}
        danger
        busy={actionBusy}
        onConfirm={() => void handleDeleteConfirm()}
        onClose={() => setDeletingRow(null)}
      />
    </div>
  );
}
