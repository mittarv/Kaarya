import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Ban,
  Check,
  Filter,
  History,
  Info,
  Layers,
  Lightbulb,
  Pencil,
  Plus,
  Trash2,
  UserRoundPlus,
  Wallet,
  X,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { activeMembership, readUser } from "../lib/auth";
import { formatFinanceNumber } from "../lib/finance-money";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";
import AssignCtcModal from "../ui/AssignCtcModal";
import Select from "../ui/Select";
import ProfessionalTaxModal from "../ui/ProfessionalTaxModal";
import TdsSettingsModal from "../ui/TdsSettingsModal";
import PagedTable from "../ui/PagedTable";
import SalaryTemplateModal from "../ui/SalaryTemplateModal";
import {
  asComponentType,
  COMPONENT_TYPE_INFO,
  componentTypeInfo,
  formatAmount,
  formatCtcEmployeeDetails,
  formatDisplayDate,
  FORMULA_PRESETS,
  METHOD_INFO,
  METHOD_ORDER,
  PAY_FREQUENCY_INFO,
  PAY_FREQUENCY_ORDER,
  type CalcMethod,
  type ComponentAppliesIn,
  type PayFrequency,
  type Compensation,
  type ComponentType,
  type EmployeeOption,
  type ComponentUsage,
  type SalaryComponent,
  type SalaryTemplate,
} from "../lib/salary-structure";
import type { TdsHistoryRow } from "../lib/salary-tds";
import SearchField from "../ui/SearchField";

function SalaryEditDeleteActions({
  onEdit,
  onDelete,
  status,
}: {
  onEdit: () => void;
  onDelete: () => void;
  /** For a row whose edit form has no on/off control of its own. */
  status?: { active: boolean; onToggle: () => void };
}) {
  return (
    <div className="salary-actions-wrap">
      {status ? (
        <>
          <button type="button" className="salary-action-edit" onClick={status.onToggle}>
            {status.active ? "Deactivate" : "Activate"}
          </button>
          <span className="salary-action-divider" aria-hidden>
            |
          </span>
        </>
      ) : null}
      <button type="button" className="salary-action-edit" onClick={onEdit}>
        <Pencil size={14} aria-hidden /> Edit
      </button>
      <span className="salary-action-divider" aria-hidden>
        |
      </span>
      <button type="button" className="salary-action-deactivate" onClick={onDelete}>
        <Trash2 size={14} aria-hidden /> Delete
      </button>
    </div>
  );
}

/** Components tab order: the two everyday types first. */
const COMPONENT_TAB_ORDER: ComponentType[] = ["earning", "deduction", "employer_contribution"];

const describeComponentRule = (c: SalaryComponent, currency: string) => {
  if (c.isSalaryTds) return "Income tax slabs + cess";
  if (c.professionalTaxSlabs) return "Slabs on monthly gross";
  switch (c.calculationMethod) {
    case "percent_of_ctc":
      return c.defaultPercent ? `${Number(c.defaultPercent)}% of CTC` : "Percentage of CTC";
    case "percent_of_component":
      return c.defaultPercent
        ? `${Number(c.defaultPercent)}% of another component`
        : "Percentage of another component";
    case "fixed":
      return c.defaultAmount
        ? `Fixed: ${formatFinanceNumber(c.defaultAmount, currency)} a year`
        : "Fixed amount";
    case "remaining_of_ctc":
      return "Balance of CTC";
    case "remaining_of_gross":
      return "Balance of monthly gross";
    case "custom_formula":
      return c.defaultFormula?.trim() ? `Formula: ${c.defaultFormula.trim()}` : "Custom formula";
  }
};

const describeTds = (row: TdsHistoryRow) => {
  const { details } = row;
  if (!details) return "Amounts hidden";
  const money = (value: number) => formatAmount(value, "INR");
  const parts = [
    details.ownPay
      ? `Paid before Kaarya ${money(details.ownPay)}, TDS ${money(details.ownTax)}`
      : null,
    details.previousCompany
      ? `${details.previousCompany} paid ${money(details.previousPay)}, TDS ${money(details.previousTax)}`
      : null,
  ].filter(Boolean);
  return parts.join(" · ") || "No other pay";
};

const isPercentMethod = (method: CalcMethod) =>
  method === "percent_of_ctc" || method === "percent_of_component";

const isRemainingMethod = (method: CalcMethod) =>
  method === "remaining_of_ctc" || method === "remaining_of_gross";

export default function OrgSalaryStructurePage({ permissions }: { permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const canComponents = permissions.includes("compensation.components.manage");
  const canTemplates = permissions.includes("compensation.templates.manage");
  const canAssign = permissions.includes("compensation.assign");
  const canView =
    permissions.includes("compensation.view") || canAssign || canTemplates || canComponents;

  const [tab, setTab] = useState<"components" | "templates" | "assignments">("components");
  const [components, setComponents] = useState<SalaryComponent[] | null>(null);
  const [templates, setTemplates] = useState<SalaryTemplate[] | null>(null);
  const [compensations, setCompensations] = useState<Compensation[] | null>(null);
  const [scheduledCompensations, setScheduledCompensations] = useState<Compensation[]>([]);
  const orgCurrency =
    activeMembership(readUser())?.organization?.currency ||
    templates?.find((t) => t.currency)?.currency ||
    compensations?.find((c) => c.currency)?.currency ||
    "INR";

  const [componentModal, setComponentModal] = useState<"create" | SalaryComponent | null>(null);
  const [componentForm, setComponentForm] = useState({
    name: "",
    code: "",
    componentType: "earning" as ComponentType,
    calculationMethod: "percent_of_ctc" as CalcMethod,
    defaultPercent: "",
    defaultAmount: "",
    defaultFormula: "",
    appliesIn: "structure" as ComponentAppliesIn,
    appliesToAll: true,
    variablePay: false,
    prorate: true,
    referenceComponentId: "",
    taxable: true,
    payFrequency: "monthly" as PayFrequency,
    description: "",
  });
  const [formulaCheck, setFormulaCheck] = useState<
    { state: "idle" } | { state: "ok"; sample: number } | { state: "error"; message: string }
  >({ state: "idle" });
  const [componentUsage, setComponentUsage] = useState<{
    component: SalaryComponent;
    usage: ComponentUsage;
  } | null>(null);
  const [componentBusy, setComponentBusy] = useState(false);
  const [componentTypeTab, setComponentTypeTab] = useState<string>("earning");
  const [deleteComponentFor, setDeleteComponentFor] = useState<SalaryComponent | null>(null);
  const [deleteComponentBusy, setDeleteComponentBusy] = useState(false);
  const [deleteTemplateFor, setDeleteTemplateFor] = useState<SalaryTemplate | null>(null);
  const [deleteTemplateBusy, setDeleteTemplateBusy] = useState(false);
  const [reassignTemplate, setReassignTemplate] = useState<SalaryTemplate | null>(null);
  const [templateAssignments, setTemplateAssignments] = useState<
    Compensation[] | "unavailable" | null
  >(null);

  const [templateEditor, setTemplateEditor] = useState<{ template: SalaryTemplate | null } | null>(
    null,
  );

  const [assignFor, setAssignFor] = useState<{
    membershipId?: string;
    reassignment?: Compensation;
  } | null>(null);
  const [employees, setEmployees] = useState<EmployeeOption[] | null>(null);
  const [employeesTotal, setEmployeesTotal] = useState(0);
  const [ctcSearch, setCtcSearch] = useState("");
  const [historyFor, setHistoryFor] = useState<Compensation | null>(null);
  const [history, setHistory] = useState<Compensation[] | null>(null);
  const [tdsHistory, setTdsHistory] = useState<TdsHistoryRow[]>([]);
  const [editTds, setEditTds] = useState(false);
  const [editProfessionalTax, setEditProfessionalTax] = useState(false);
  const [showGuide, setShowGuide] = useState(false);

  const [componentSearch, setComponentSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [templateSearch, setTemplateSearch] = useState("");
  const [templateStatusFilter, setTemplateStatusFilter] = useState<
    "all" | "active" | "inactive" | "draft"
  >("all");

  const loadId = useRef(0);
  const employeesRequested = useRef(false);

  const filteredComponents = useMemo(() => {
    if (!components) return [];
    const q = componentSearch.toLowerCase().trim();
    return components.filter((c) => {
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.code && c.code.toLowerCase().includes(q)) ||
        METHOD_INFO[c.calculationMethod].label.toLowerCase().includes(q)
      );
    });
  }, [components, componentSearch, statusFilter]);

  /** One tab per type that has components: known types in a fixed order, then any others. */
  const componentTypeTabs = useMemo(() => {
    const present = new Set<string>((components ?? []).map((c) => c.componentType));
    const known: string[] = COMPONENT_TAB_ORDER.filter((type) => present.has(type));
    const others = [...present].filter((type) => !known.includes(type)).toSorted();
    const tabs = [...known, ...others];
    return tabs.length ? tabs : ["earning"];
  }, [components]);

  const componentsByType = useMemo(() => {
    const map = new Map<string, SalaryComponent[]>();
    for (const c of filteredComponents) {
      const list = map.get(c.componentType) ?? [];
      list.push(c);
      map.set(c.componentType, list);
    }
    return map;
  }, [filteredComponents]);

  const activeTypeTab = componentTypeTabs.includes(componentTypeTab)
    ? componentTypeTab
    : componentTypeTabs[0]!;

  const filteredTemplates = useMemo(() => {
    if (!templates) return [];
    const q = templateSearch.toLowerCase().trim();
    return templates.filter(
      (t) =>
        (templateStatusFilter === "all" || t.status === templateStatusFilter) &&
        (!q ||
          t.name.toLowerCase().includes(q) ||
          t.currency.toLowerCase().includes(q) ||
          t.status.toLowerCase().includes(q)),
    );
  }, [templates, templateSearch, templateStatusFilter]);

  const activeComponents = useMemo(
    () => (components ?? []).filter((c) => c.status === "active"),
    [components],
  );
  const upcomingByMember = useMemo(() => {
    const map = new Map<string, Compensation>();
    for (const row of scheduledCompensations) {
      const existing = map.get(row.membershipId);
      if (!existing || row.effectiveFrom < existing.effectiveFrom) map.set(row.membershipId, row);
    }
    return map;
  }, [scheduledCompensations]);
  const activeTemplates = useMemo(
    () => (templates ?? []).filter((t) => t.status === "active"),
    [templates],
  );
  const reassignTemplateId = reassignTemplate?.id;
  const canReviewAssignments = canAssign && permissions.includes("compensation.view");
  useEffect(() => {
    if (!reassignTemplateId || assignFor || !canReviewAssignments) return;
    const controller = new AbortController();
    setTemplateAssignments(null);
    api<{ success: true; data: Compensation[] }>(
      `/api/org/payroll/compensations?status=assigned&templateId=${encodeURIComponent(reassignTemplateId)}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (!controller.signal.aborted) setTemplateAssignments(res.data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setTemplateAssignments("unavailable");
      });
    return () => controller.abort();
  }, [reassignTemplateId, assignFor, canReviewAssignments]);

  const employeeById = useMemo(
    () => new Map((employees ?? []).map((e) => [e.membershipId, e])),
    [employees],
  );

  const filteredCompensations = useMemo(() => {
    if (!compensations) return [];
    const q = ctcSearch.toLowerCase().trim();
    if (!q) return compensations;
    return compensations.filter((row) =>
      [row.employee?.name, row.employee?.email, row.employee?.employeeNumber, row.templateName]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q)),
    );
  }, [compensations, ctcSearch]);

  const employeesWithoutCtc = useMemo(() => {
    if (!employees || !compensations) return [];
    const withCtc = new Set(compensations.map((c) => c.membershipId));
    return employees.filter((e) => !withCtc.has(e.membershipId));
  }, [employees, compensations]);

  const loadComponents = async () => {
    const res = await api<{ success: true; data: SalaryComponent[] }>(
      "/api/org/payroll/salary-components",
    );
    setComponents(res.data);
  };

  const loadTemplates = async () => {
    const res = await api<{ success: true; data: SalaryTemplate[] }>(
      "/api/org/payroll/salary-templates",
    );
    setTemplates(res.data);
  };

  const loadCompensations = async () => {
    const [current, scheduled] = await Promise.all([
      api<{ success: true; data: Compensation[] }>("/api/org/payroll/compensations?status=current"),
      api<{ success: true; data: Compensation[] }>(
        "/api/org/payroll/compensations?status=scheduled",
      ),
    ]);
    setCompensations(current.data);
    setScheduledCompensations(scheduled.data);
  };

  const loadEmployees = async () => {
    try {
      const res = await api<{
        success: true;
        data: {
          members: Array<{
            membershipId: string;
            firstName: string | null;
            lastName: string | null;
            email: string;
            avatarUrl: string | null;
            employeeNumber: string | null;
            department: string | null;
          }>;
          pagination?: { total: number };
        };
      }>("/api/org/employees?perPage=100");
      setEmployees(
        res.data.members.map((row) => ({
          membershipId: row.membershipId,
          firstName: row.firstName,
          lastName: row.lastName,
          name: `${row.firstName ?? ""} ${row.lastName ?? ""}`.trim() || row.email,
          email: row.email,
          avatarUrl: row.avatarUrl,
          employeeNumber: row.employeeNumber,
          department: row.department,
        })),
      );
      setEmployeesTotal(res.data.pagination?.total ?? res.data.members.length);
    } catch (err) {
      employeesRequested.current = false;
      showError(err instanceof Error ? err.message : "Could not load employees.");
    }
  };

  useEffect(() => {
    if (!canView) return;
    const id = ++loadId.current;
    void (async () => {
      try {
        await Promise.all([loadComponents(), loadTemplates(), loadCompensations()]);
      } catch (err) {
        if (id !== loadId.current) return;
        showError(err instanceof Error ? err.message : "Could not load salary structure.");
      }
    })();
  }, [canView]);

  // Payroll links here with ?assign=<membershipId> for people who got no payslip.
  const [searchParams, setSearchParams] = useSearchParams();
  const assignParam = searchParams.get("assign");
  const navigate = useNavigate();
  // Where to go back to once the Assign CTC form opened from payroll closes.
  const assignReturnTo = useRef<string | null>(null);
  useEffect(() => {
    if (!assignParam) return;
    const returnTo = searchParams.get("returnTo");
    // Same-app paths only, so the link cannot send people to another site.
    assignReturnTo.current =
      returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : null;
    setSearchParams(
      (params) => {
        params.delete("assign");
        params.delete("returnTo");
        return params;
      },
      { replace: true },
    );
    if (!canAssign) return;
    setTab("assignments");
    // Same as openAssign, which is declared after this page's early returns.
    if (!employeesRequested.current) {
      employeesRequested.current = true;
      void loadEmployees();
    }
    setAssignFor({ membershipId: assignParam });
  }, [assignParam]);

  useEffect(() => {
    if (tab !== "assignments" || !canAssign || employeesRequested.current) return;
    employeesRequested.current = true;
    void loadEmployees();
  }, [tab, canAssign]);

  const payrollOnlyForm =
    componentForm.componentType === "deduction" && componentForm.appliesIn === "payroll";
  const formulaToCheck =
    componentModal && componentForm.calculationMethod === "custom_formula"
      ? componentForm.defaultFormula.trim()
      : "";
  const editingComponentId =
    componentModal && componentModal !== "create" ? componentModal.id : null;
  useEffect(() => {
    if (!formulaToCheck) {
      setFormulaCheck({ state: "idle" });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void api<{
        success: true;
        data: { ok: true; sample: number } | { ok: false; message: string };
      }>("/api/org/payroll/salary-components/validate-formula", {
        method: "POST",
        body: JSON.stringify({ formula: formulaToCheck, componentId: editingComponentId }),
      })
        .then((res) => {
          if (cancelled) return;
          setFormulaCheck(
            res.data.ok
              ? { state: "ok", sample: res.data.sample }
              : { state: "error", message: res.data.message },
          );
        })
        .catch(() => {
          if (!cancelled) setFormulaCheck({ state: "idle" });
        });
    }, 400);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [formulaToCheck, editingComponentId]);

  if (!canView) {
    return <p className="muted">You do not have permission to view salary structure.</p>;
  }

  if (!components || !templates || !compensations) {
    return (
      <div className="page-loading">
        <LoadingMark />
      </div>
    );
  }

  const openCreateComponent = (
    type: ComponentType = asComponentType(activeTypeTab) ?? "earning",
  ) => {
    setComponentForm({
      name: "",
      code: "",
      componentType: type,
      calculationMethod: type === "earning" ? "percent_of_ctc" : "fixed",
      defaultPercent: "",
      defaultAmount: "",
      defaultFormula: "",
      appliesIn: "structure",
      appliesToAll: true,
      variablePay: false,
      prorate: true,
      referenceComponentId: "",
      taxable: type === "earning",
      payFrequency: "monthly",
      description: "",
    });
    setComponentModal("create");
  };

  const openEditComponent = (row: SalaryComponent) => {
    setComponentForm({
      name: row.name,
      code: row.code ?? "",
      componentType: row.componentType,
      calculationMethod: row.calculationMethod,
      defaultPercent: row.defaultPercent ?? "",
      defaultAmount: row.defaultAmount ?? "",
      defaultFormula: row.defaultFormula ?? "",
      appliesIn: row.appliesIn ?? "structure",
      appliesToAll: row.appliesToAll ?? true,
      variablePay: row.variablePay ?? false,
      prorate: row.prorate ?? true,
      referenceComponentId: row.referenceComponentId ?? "",
      taxable: row.taxable,
      payFrequency: row.payFrequency ?? "monthly",
      description: row.description ?? "",
    });
    setComponentModal(row);
  };

  const saveComponent = async (e: React.FormEvent) => {
    e.preventDefault();
    setComponentBusy(true);
    try {
      const method = componentForm.calculationMethod;
      const payload = {
        name: componentForm.name.trim(),
        code: componentForm.code.trim() || null,
        componentType: componentForm.componentType,
        calculationMethod: method,
        defaultPercent:
          isPercentMethod(method) && componentForm.defaultPercent
            ? Number(componentForm.defaultPercent)
            : null,
        defaultAmount:
          method === "fixed" && componentForm.defaultAmount
            ? Number(componentForm.defaultAmount)
            : null,
        defaultFormula:
          method === "custom_formula" ? componentForm.defaultFormula.trim() || null : null,
        appliesIn:
          componentForm.componentType === "deduction" ? componentForm.appliesIn : "structure",
        appliesToAll:
          componentForm.appliesToAll || isRemainingMethod(componentForm.calculationMethod),
        variablePay: componentForm.componentType === "earning" && componentForm.variablePay,
        prorate: payrollOnlyForm ? componentForm.prorate : true,
        referenceComponentId:
          method === "percent_of_component" && componentForm.referenceComponentId
            ? componentForm.referenceComponentId
            : null,
        taxable: componentForm.taxable,
        payFrequency: componentForm.payFrequency,
        description: componentForm.description.trim() || null,
      };
      if (componentModal === "create") {
        await api("/api/org/payroll/salary-components", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showSuccess("Component created.");
      } else if (componentModal) {
        await api(`/api/org/payroll/salary-components/${componentModal.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        showSuccess("Component updated.");
      }
      setComponentModal(null);
      setComponentTypeTab(componentForm.componentType);
      await loadComponents();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not save component.");
    } finally {
      setComponentBusy(false);
    }
  };

  const toggleComponentStatus = async (row: SalaryComponent) => {
    try {
      await api(`/api/org/payroll/salary-components/${row.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: row.status === "active" ? "inactive" : "active" }),
      });
      showSuccess(row.status === "active" ? "Component deactivated." : "Component activated.");
      setComponentModal(null);
      await loadComponents();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update status.");
    }
  };

  const addBuiltIn = async (path: "tds" | "professional-tax", name: string) => {
    try {
      await api(`/api/org/payroll/salary-components/${path}`, { method: "POST" });
      showSuccess(`Added ${name}. Activate it when you are ready.`);
      setComponentTypeTab("deduction");
      await loadComponents();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : `Could not add ${name}.`);
    }
  };

  const deleteComponent = async () => {
    if (!deleteComponentFor) return;
    setDeleteComponentBusy(true);
    try {
      await api(`/api/org/payroll/salary-components/${deleteComponentFor.id}`, {
        method: "DELETE",
      });
      showSuccess(`Deleted ${deleteComponentFor.name}.`);
      setDeleteComponentFor(null);
      setComponentModal(null);
      await loadComponents();
    } catch (err) {
      if (err instanceof ApiError && err.code === "component_in_use" && err.data) {
        setComponentUsage({ component: deleteComponentFor, usage: err.data as ComponentUsage });
        setDeleteComponentFor(null);
      } else {
        showError(err instanceof ApiError ? err.message : "Could not delete component.");
      }
    } finally {
      setDeleteComponentBusy(false);
    }
  };

  const openEditTemplate = async (row: SalaryTemplate) => {
    try {
      const res = await api<{ success: true; data: SalaryTemplate }>(
        `/api/org/payroll/salary-templates/${row.id}`,
      );
      setTemplateEditor({ template: res.data });
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load template.");
    }
  };

  const deleteTemplate = async (target = deleteTemplateFor) => {
    if (!target || deleteTemplateBusy) return;
    setDeleteTemplateBusy(true);
    try {
      await api(`/api/org/payroll/salary-templates/${target.id}`, {
        method: "DELETE",
      });
      showSuccess(`Deleted ${target.name}.`);
      setDeleteTemplateFor(null);
      setReassignTemplate(null);
      await loadTemplates();
    } catch (err) {
      if (err instanceof ApiError && err.code === "template_in_use") {
        setDeleteTemplateFor(null);
        if (reassignTemplate?.id === target.id) {
          showError(err.message);
        } else {
          setTemplateAssignments(null);
          setReassignTemplate(target);
        }
      } else {
        showError(err instanceof ApiError ? err.message : "Could not delete template.");
      }
    } finally {
      setDeleteTemplateBusy(false);
    }
  };

  const reassignFromUsage = async (compensationId: string) => {
    try {
      const res = await api<{ success: true; data: Compensation }>(
        `/api/org/payroll/compensations/${encodeURIComponent(compensationId)}`,
      );
      setComponentUsage(null);
      openAssign(res.data.membershipId, res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not open this salary.");
    }
  };

  const openAssign = (membershipId?: string, reassignment?: Compensation) => {
    if (!employeesRequested.current) {
      employeesRequested.current = true;
      void loadEmployees();
    }
    setAssignFor({ membershipId, reassignment });
  };

  const openHistory = async (row: Compensation) => {
    setHistoryFor(row);
    setHistory(null);
    try {
      const res = await api<{ success: true; data: Compensation[]; tdsHistory: TdsHistoryRow[] }>(
        `/api/org/payroll/compensations/members/${row.membershipId}`,
      );
      setTdsHistory(res.tdsHistory);
      setHistory(res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load history.");
      setHistoryFor(null);
    }
  };

  const typeTabItems = componentsByType.get(activeTypeTab) ?? [];
  const typeInfo = componentTypeInfo(activeTypeTab);
  const missingPreview = employeesWithoutCtc.slice(0, 3).map((e) => e.name);
  const employeesComplete = employees !== null && employees.length >= employeesTotal;

  return (
    <div className="org-stack org-stack-compact salary-structure-page">
      <header className="salary-page-head">
        <div className="salary-page-title-wrap">
          <h1 className="salary-page-title">Salary Structure</h1>
          <p className="salary-page-subtitle">
            Set up how pay is broken down, then assign CTC to people.
          </p>
        </div>
        <button type="button" className="salary-btn-guide" onClick={() => setShowGuide(true)}>
          <Info size={15} aria-hidden />
          How it works
        </button>
      </header>

      <div className="salary-stat-grid" aria-label="Salary Structure Overview">
        <button
          type="button"
          className="salary-stat-card"
          title="Show all components"
          onClick={() => {
            setTab("components");
            setStatusFilter("all");
          }}
        >
          <div className="salary-stat-icon is-primary">
            <Wallet size={20} aria-hidden />
          </div>
          <div className="salary-stat-content">
            <span className="salary-stat-val">{components.length}</span>
            <span className="salary-stat-label">Total Components</span>
            <span className="salary-stat-sub">{activeComponents.length} active</span>
          </div>
        </button>

        <button
          type="button"
          className="salary-stat-card"
          title="Show earning components"
          onClick={() => {
            setTab("components");
            setComponentTypeTab("earning");
          }}
        >
          <div className="salary-stat-icon is-success">
            <Plus size={20} aria-hidden />
          </div>
          <div className="salary-stat-content">
            <span className="salary-stat-val">
              {components.filter((c) => c.componentType === "earning").length}
            </span>
            <span className="salary-stat-label">Earnings</span>
            <span className="salary-stat-sub">Additions to pay</span>
          </div>
        </button>

        <button
          type="button"
          className="salary-stat-card"
          title="Show deduction components"
          onClick={() => {
            setTab("components");
            setComponentTypeTab("deduction");
          }}
        >
          <div className="salary-stat-icon is-warning">
            <Filter size={20} aria-hidden />
          </div>
          <div className="salary-stat-content">
            <span className="salary-stat-val">
              {components.filter((c) => c.componentType === "deduction").length}
            </span>
            <span className="salary-stat-label">Deductions</span>
            <span className="salary-stat-sub">Statutory & other cuts</span>
          </div>
        </button>

        <button
          type="button"
          className="salary-stat-card"
          title="Show salary templates"
          onClick={() => {
            setTab("templates");
          }}
        >
          <div className="salary-stat-icon is-info">
            <Layers size={20} aria-hidden />
          </div>
          <div className="salary-stat-content">
            <span className="salary-stat-val">{activeTemplates.length}</span>
            <span className="salary-stat-label">Active Structures</span>
            <span className="salary-stat-sub">{templates.length} total templates</span>
          </div>
        </button>
      </div>

      <div className="salary-tabs-bar" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "components"}
          className={`salary-tab-pill ${tab === "components" ? "is-active" : ""}`}
          onClick={() => setTab("components")}
        >
          Components ({components.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "templates"}
          className={`salary-tab-pill ${tab === "templates" ? "is-active" : ""}`}
          onClick={() => setTab("templates")}
        >
          Templates ({templates.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "assignments"}
          className={`salary-tab-pill ${tab === "assignments" ? "is-active" : ""}`}
          onClick={() => setTab("assignments")}
        >
          Employee CTC ({compensations.length})
        </button>
      </div>

      {tab === "components" ? (
        <section className="salary-main-card">
          <div className="salary-card-header">
            <div className="salary-card-title-group">
              <h2>Salary Components</h2>
              <p className="salary-card-meta">
                The building blocks of pay. Combine them into templates.
              </p>
            </div>
            <div className="salary-card-actions">
              <SearchField
                containerClassName="salary-search-box"

                type="text"
                placeholder="Search components..."
                value={componentSearch}
                onChange={(e) => setComponentSearch(e.target.value)}

                aria-label="Search components"
              />
              <Select
                compact
                className="salary-filter-select"
                leadingIcon={<Filter size={14} aria-hidden />}
                aria-label="Filter components by status"
                value={statusFilter}
                onChange={(next) => setStatusFilter(next as "all" | "active" | "inactive")}
                options={[
                  { value: "all", label: "All Status" },
                  { value: "active", label: "Active" },
                  { value: "inactive", label: "Inactive" },
                ]}
              />
              {canComponents ? (
                <button
                  type="button"
                  className="salary-btn-add"
                  onClick={() => openCreateComponent()}
                >
                  <Plus size={16} /> Add component
                </button>
              ) : null}
            </div>
          </div>

          {components.length === 0 ? (
            <div className="structure-empty">
              <Wallet size={28} strokeWidth={1.6} aria-hidden />
              <div>
                <h3>No salary components yet</h3>
                <p>
                  Create the building blocks for your templates — Basic, HRA, PF, and similar
                  components.
                </p>
              </div>
              {canComponents ? (
                <Button type="button" onClick={() => openCreateComponent("earning")}>
                  <Plus size={16} /> Add component
                </Button>
              ) : null}
            </div>
          ) : (
            <>
              <div className="sal-type-tabs" role="tablist" aria-label="Component type">
                {componentTypeTabs.map((type) => (
                  <button
                    key={type}
                    type="button"
                    role="tab"
                    aria-selected={activeTypeTab === type}
                    className={`sal-type-tab is-${type}${activeTypeTab === type ? " is-active" : ""}`}
                    onClick={() => setComponentTypeTab(type)}
                  >
                    <span
                      className={`sal-dot is-${type === "employer_contribution" ? "employer" : type}`}
                    />
                    {componentTypeInfo(type).plural}
                    <span className="sal-type-count">
                      {componentsByType.get(type)?.length ?? 0}
                    </span>
                  </button>
                ))}
              </div>
              {canComponents &&
              activeTypeTab === "deduction" &&
              !components.some((row) => row.isSalaryTds) ? (
                <button
                  type="button"
                  className="sal-btn-secondary tds-add"
                  onClick={() => void addBuiltIn("tds", "TDS (India)")}
                >
                  <Plus size={15} aria-hidden /> Add TDS (India)
                </button>
              ) : null}
              {canComponents &&
              activeTypeTab === "deduction" &&
              !components.some((row) => row.professionalTaxSlabs) ? (
                <button
                  type="button"
                  className="sal-btn-secondary tds-add"
                  onClick={() => void addBuiltIn("professional-tax", "Professional Tax (India)")}
                >
                  <Plus size={15} aria-hidden /> Add Professional Tax (India)
                </button>
              ) : null}
              {typeInfo.hint ? (
                <p className="sal-type-hint">
                  {typeInfo.hint} <span>Examples: {typeInfo.examples}.</span>
                </p>
              ) : null}

              {typeTabItems.length === 0 ? (
                <div className="sal-type-empty">
                  <p>
                    {componentSearch || statusFilter !== "all"
                      ? `No ${typeInfo.plural.toLowerCase()} match your search or filter.`
                      : `No ${typeInfo.plural.toLowerCase()} yet.`}
                  </p>
                  {canComponents && !componentSearch && statusFilter === "all" ? (
                    <button
                      type="button"
                      className="sal-btn-secondary"
                      onClick={() => openCreateComponent()}
                    >
                      <Plus size={15} /> Add {typeInfo.label.toLowerCase()}
                    </button>
                  ) : null}
                </div>
              ) : (
                <PagedTable
                  items={typeTabItems}
                  resetKey={`${activeTypeTab}|${componentSearch}|${statusFilter}`}
                  itemLabel="components"
                  className="salary-table-wrap"
                >
                  {(rows) => (
                    <table className="salary-table">
                      <thead>
                        <tr>
                          <th>Name</th>
                          <th>How it&apos;s calculated</th>
                          <th>Paid</th>
                          <th>Status</th>
                          {canComponents ? <th>Actions</th> : null}
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row) => (
                          <tr key={row.id}>
                            <td className="salary-td-name">
                              <div className="salary-td-template-name">
                                <span className="salary-template-title">{row.name}</span>
                                {row.code || row.appliesToAll === false || row.variablePay ? (
                                  <span className="salary-template-desc">
                                    {[
                                      row.code,
                                      row.appliesToAll === false ? "Optional" : null,
                                      row.variablePay ? "Variable pay" : null,
                                    ]
                                      .filter(Boolean)
                                      .join(" · ")}
                                  </span>
                                ) : null}
                              </div>
                            </td>
                            <td>
                              <span className="salary-formula-chip">
                                {describeComponentRule(row, orgCurrency)}
                              </span>
                            </td>
                            <td>{PAY_FREQUENCY_INFO[row.payFrequency ?? "monthly"].label}</td>
                            <td>
                              <span
                                className={`salary-status-badge ${row.status === "active" ? "is-active" : "is-inactive"}`}
                              >
                                <span className="salary-status-dot" />
                                {row.status.toUpperCase()}
                              </span>
                            </td>
                            {canComponents ? (
                              <td className="salary-td-actions">
                                <SalaryEditDeleteActions
                                  onEdit={() =>
                                    row.isSalaryTds
                                      ? setEditTds(true)
                                      : row.professionalTaxSlabs
                                        ? setEditProfessionalTax(true)
                                        : openEditComponent(row)
                                  }
                                  onDelete={() => setDeleteComponentFor(row)}
                                  status={
                                    row.isSalaryTds || row.professionalTaxSlabs
                                      ? {
                                          active: row.status === "active",
                                          onToggle: () => void toggleComponentStatus(row),
                                        }
                                      : undefined
                                  }
                                />
                              </td>
                            ) : null}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </PagedTable>
              )}
            </>
          )}
        </section>
      ) : null}

      {tab === "templates" ? (
        <section className="salary-main-card">
          <div className="salary-card-header">
            <div className="salary-card-title-group">
              <h2>Templates</h2>
              <p className="salary-card-meta">
                {filteredTemplates.length} template{filteredTemplates.length === 1 ? "" : "s"}
              </p>
            </div>
            <div className="salary-card-actions">
              <SearchField
                containerClassName="salary-search-box"

                type="text"
                placeholder="Search templates..."
                value={templateSearch}
                onChange={(e) => setTemplateSearch(e.target.value)}

                aria-label="Search templates"
              />
              <Select
                compact
                className="salary-filter-select"
                leadingIcon={<Filter size={14} aria-hidden />}
                aria-label="Filter templates by status"
                value={templateStatusFilter}
                onChange={(next) =>
                  setTemplateStatusFilter(next as "all" | "active" | "inactive" | "draft")
                }
                options={[
                  { value: "all", label: "All Status" },
                  { value: "active", label: "Active" },
                  { value: "inactive", label: "Inactive" },
                  { value: "draft", label: "Draft" },
                ]}
              />
              {canTemplates ? (
                <button
                  type="button"
                  className="salary-btn-add"
                  onClick={() => setTemplateEditor({ template: null })}
                >
                  <Plus size={16} /> Add template
                </button>
              ) : null}
            </div>
          </div>

          {templates.length === 0 ? (
            <div className="structure-empty">
              <Layers size={28} strokeWidth={1.6} aria-hidden />
              <div>
                <h3>No templates yet</h3>
                <p>
                  {activeComponents.length === 0
                    ? "Add and activate at least one component first, then combine them into a reusable structure."
                    : "Combine active components into a reusable structure. Open Edit and use Save & activate before assigning CTC."}
                </p>
              </div>
              {canTemplates && activeComponents.length > 0 ? (
                <Button type="button" onClick={() => setTemplateEditor({ template: null })}>
                  <Plus size={16} /> Add template
                </Button>
              ) : canComponents && activeComponents.length === 0 ? (
                <Button type="button" onClick={() => setTab("components")}>
                  Go to Components
                </Button>
              ) : null}
            </div>
          ) : filteredTemplates.length === 0 ? (
            <div className="salary-table-empty">
              <p>No templates match the current search or status.</p>
            </div>
          ) : (
            <PagedTable
              items={filteredTemplates}
              resetKey={`${templateSearch}|${templateStatusFilter}`}
              itemLabel="templates"
              className="salary-table-wrap"
            >
              {(rows) => (
                <table className="salary-table">
                  <thead>
                    <tr>
                      <th style={{ width: "24%" }}>Name</th>
                      <th style={{ width: "16%" }}>Status</th>
                      <th style={{ width: "16%" }}>Currency</th>
                      <th style={{ width: "14%" }}>Components</th>
                      <th style={{ width: "12%" }}>Version</th>
                      <th style={{ width: "18%" }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id}>
                        <td className="salary-td-name">
                          <div className="salary-td-template-name">
                            <span className="salary-template-title">{row.name}</span>
                          </div>
                        </td>
                        <td>
                          <span
                            className={`salary-status-badge ${
                              row.status === "active"
                                ? "is-active"
                                : row.status === "draft"
                                  ? "is-draft"
                                  : "is-inactive"
                            }`}
                          >
                            <span className="salary-status-dot" />
                            {row.status.toUpperCase()}
                          </span>
                        </td>
                        <td>{row.currency}</td>
                        <td>{row.lineCount}</td>
                        <td>{row.version}</td>
                        <td className="salary-td-actions">
                          {canTemplates ? (
                            <SalaryEditDeleteActions
                              onEdit={() => void openEditTemplate(row)}
                              onDelete={() => setDeleteTemplateFor(row)}
                            />
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </PagedTable>
          )}
        </section>
      ) : null}

      {tab === "assignments" ? (
        <section className="salary-main-card">
          <div className="salary-card-header">
            <div className="salary-card-title-group">
              <h2>Employee CTC</h2>
              <p className="salary-card-meta">
                {compensations.length === 1
                  ? "1 employee has a CTC"
                  : `${compensations.length} employees have a CTC`}
              </p>
            </div>
            <div className="salary-card-actions">
              {compensations.length ? (
                <SearchField
                  containerClassName="salary-search-box"

                  type="text"
                  placeholder="Search employee or template..."
                  value={ctcSearch}
                  onChange={(e) => setCtcSearch(e.target.value)}

                  aria-label="Search employee or template"
                />
              ) : null}
              {canAssign && activeTemplates.length > 0 ? (
                <button type="button" className="salary-btn-add" onClick={() => openAssign()}>
                  <Plus size={16} /> Assign CTC
                </button>
              ) : null}
            </div>
          </div>

          {canAssign && activeTemplates.length > 0 && employeesComplete && missingPreview.length ? (
            <div className="sal-suggestion">
              <Lightbulb size={18} aria-hidden />
              <p>
                <strong>
                  {employeesWithoutCtc.length === 1
                    ? "1 employee doesn't have a CTC yet"
                    : `${employeesWithoutCtc.length} employees don't have a CTC yet`}
                </strong>
                <span>
                  {missingPreview.join(", ")}
                  {employeesWithoutCtc.length > missingPreview.length
                    ? ` and ${employeesWithoutCtc.length - missingPreview.length} more`
                    : ""}
                  . Payroll can&apos;t run for them until they have one.
                </span>
              </p>
              <button
                type="button"
                className="sal-btn-secondary"
                onClick={() => openAssign(employeesWithoutCtc[0]?.membershipId)}
              >
                Assign now
              </button>
            </div>
          ) : null}

          {compensations.length === 0 ? (
            <div className="structure-empty">
              <UserRoundPlus size={28} strokeWidth={1.6} aria-hidden />
              <div>
                <h3>No employee CTC assigned yet</h3>
                <p>
                  {activeTemplates.length === 0
                    ? "Activate a salary template first, then assign annual CTC to employees."
                    : "Pick an employee, an active template, and an annual CTC with a start date."}
                </p>
              </div>
              {canAssign && activeTemplates.length > 0 ? (
                <Button type="button" onClick={() => openAssign()}>
                  <Plus size={16} /> Assign CTC
                </Button>
              ) : canTemplates && activeTemplates.length === 0 ? (
                <Button type="button" onClick={() => setTab("templates")}>
                  Go to Templates
                </Button>
              ) : null}
            </div>
          ) : filteredCompensations.length === 0 ? (
            <div className="salary-table-empty">
              <p>No employees match your search.</p>
            </div>
          ) : (
            <PagedTable
              items={filteredCompensations}
              resetKey={ctcSearch}
              itemLabel="employees"
              className="salary-table-wrap"
            >
              {(rows) => (
                <table className="salary-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Template</th>
                      <th>CTC</th>
                      <th>Effective from</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => {
                      const person = employeeById.get(row.membershipId);
                      const name = row.employee?.name || row.employee?.email || "Employee";
                      const [first, ...rest] = name.split(" ");
                      const detail = formatCtcEmployeeDetails(
                        person?.department,
                        person?.employeeNumber ?? row.employee?.employeeNumber,
                      );
                      const upcoming = upcomingByMember.get(row.membershipId);
                      return (
                        <tr key={row.id}>
                          <td>
                            <div className="sal-person">
                              <PersonAvatar
                                firstName={person?.firstName ?? first}
                                lastName={person?.lastName ?? rest.join(" ")}
                                email={row.employee?.email ?? undefined}
                                avatarUrl={person?.avatarUrl}
                                size="sm"
                              />
                              <div>
                                <span className="salary-template-title">{name}</span>
                                <span className="salary-template-desc">
                                  {detail || row.employee?.email || ""}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td>
                            <div className="salary-td-template-name">
                              <span className="salary-template-title">{row.templateName}</span>
                            </div>
                          </td>
                          <td>
                            <span className="salary-template-title">
                              {formatAmount(row.annualCtc, row.currency)}
                              <span className="sal-per"> / year</span>
                            </span>
                            {upcoming ? (
                              <span className="sal-upcoming-ctc">
                                Changes to {formatAmount(upcoming.annualCtc, upcoming.currency)} on{" "}
                                {formatDisplayDate(upcoming.effectiveFrom)}
                              </span>
                            ) : null}
                          </td>
                          <td>{formatDisplayDate(row.effectiveFrom)}</td>
                          <td>
                            <span
                              className={`salary-status-badge ${row.status === "current" ? "is-active" : "is-inactive"}`}
                            >
                              <span className="salary-status-dot" />
                              {row.status.toUpperCase()}
                            </span>
                          </td>
                          <td className="salary-td-actions">
                            <div className="salary-actions-wrap">
                              {canAssign && activeTemplates.length > 0 ? (
                                <>
                                  <button
                                    type="button"
                                    className="salary-action-edit"
                                    onClick={() => openAssign(row.membershipId)}
                                  >
                                    <Pencil size={14} /> Revise
                                  </button>
                                  <span className="salary-action-divider">|</span>
                                </>
                              ) : null}
                              <button
                                type="button"
                                className="salary-action-edit"
                                onClick={() => void openHistory(row)}
                              >
                                <History size={14} /> History
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </PagedTable>
          )}
        </section>
      ) : null}

      {componentModal ? (
        <div className="salary-modal-overlay" role="presentation">
          <div className="salary-modal-dialog sal-component-dialog" role="dialog" aria-modal="true">
            <div className="salary-modal-header">
              <div>
                <h2>{componentModal === "create" ? "Add component" : "Edit component"}</h2>
                <p className="salary-modal-subtitle">
                  A component is one line on a payslip, like Basic or Professional tax.
                </p>
              </div>
              <button
                type="button"
                className="salary-modal-close"
                onClick={() => setComponentModal(null)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <form className="salary-modal-form" onSubmit={(e) => void saveComponent(e)}>
              <div className="sal-basics-grid">
                <label className="sal-field">
                  <span className="sal-label">
                    Name <span className="salary-required-star">*</span>
                  </span>
                  <input
                    type="text"
                    className="salary-form-input"
                    placeholder={
                      componentForm.componentType === "deduction"
                        ? "e.g. Professional Tax"
                        : componentForm.componentType === "employer_contribution"
                          ? "e.g. Employer PF"
                          : "e.g. House Rent Allowance"
                    }
                    value={componentForm.name}
                    onChange={(e) => setComponentForm((f) => ({ ...f, name: e.target.value }))}
                    required
                  />
                </label>
                <label className="sal-field">
                  <span className="sal-label">Short code (optional)</span>
                  <input
                    type="text"
                    className="salary-form-input"
                    placeholder={
                      componentForm.componentType === "deduction"
                        ? "e.g. PT"
                        : componentForm.componentType === "employer_contribution"
                          ? "e.g. EPF"
                          : "e.g. HRA"
                    }
                    value={componentForm.code}
                    onChange={(e) => setComponentForm((f) => ({ ...f, code: e.target.value }))}
                  />
                </label>
              </div>

              <div className="sal-basics-grid">
                <div className="sal-field">
                  <span className="sal-label">
                    Type <span className="salary-required-star">*</span>
                  </span>
                  <Select
                    value={componentForm.componentType}
                    aria-label="Type"
                    options={COMPONENT_TAB_ORDER.map((type) => ({
                      value: type,
                      label: COMPONENT_TYPE_INFO[type].label,
                    }))}
                    onChange={(value) => {
                      const type = asComponentType(value) ?? "earning";
                      setComponentForm((f) => ({
                        ...f,
                        componentType: type,
                        appliesIn: type !== "deduction" ? "structure" : f.appliesIn,
                        calculationMethod:
                          type !== "earning" && isRemainingMethod(f.calculationMethod)
                            ? "fixed"
                            : f.calculationMethod,
                        payFrequency:
                          type !== "earning" && f.payFrequency === "once"
                            ? "monthly"
                            : f.payFrequency,
                      }));
                    }}
                  />
                </div>
                <div className="sal-field">
                  <span className="sal-label">
                    Paid <span className="salary-required-star">*</span>
                  </span>
                  <Select
                    value={componentForm.payFrequency}
                    aria-label="Paid"
                    options={PAY_FREQUENCY_ORDER.filter(
                      (frequency) =>
                        componentForm.componentType === "earning" || frequency !== "once",
                    ).map((frequency) => ({
                      value: frequency,
                      label: PAY_FREQUENCY_INFO[frequency].label,
                    }))}
                    onChange={(value) =>
                      setComponentForm((f) => ({ ...f, payFrequency: value as PayFrequency }))
                    }
                  />
                </div>
                <p className="sal-field-note sal-field-wide">
                  Amounts are entered per year. "Only once" pays the full amount in the first
                  eligible payroll and does not repeat for that employee and component.
                </p>
              </div>

              <fieldset className="sal-fieldset">
                <legend className="sal-label">
                  Default calculation method <span className="salary-required-star">*</span>
                </legend>
                <p className="sal-field-note">
                  How the amount is worked out. You can still change it in each template.
                </p>
                <div className="sal-method-options">
                  {METHOD_ORDER.filter((method) => {
                    if (!isRemainingMethod(method)) return true;
                    if (componentForm.componentType !== "earning") return false;
                    if (componentForm.appliesIn === "payroll") return false;
                    return true;
                  }).map((method) => (
                    <label
                      key={method}
                      className={`sal-method-option${componentForm.calculationMethod === method ? " is-selected" : ""}`}
                    >
                      <input
                        type="radio"
                        name="component-method"
                        value={method}
                        checked={componentForm.calculationMethod === method}
                        onChange={() =>
                          setComponentForm((f) => ({ ...f, calculationMethod: method }))
                        }
                      />
                      <strong>{METHOD_INFO[method].label}</strong>
                      <span>{METHOD_INFO[method].hint}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {isPercentMethod(componentForm.calculationMethod) ? (
                <label className="sal-field">
                  <span className="sal-label">Default percentage (optional)</span>
                  <span className="sal-unit-input is-wide">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.01"
                      value={componentForm.defaultPercent}
                      placeholder="e.g. 40"
                      onChange={(e) =>
                        setComponentForm((f) => ({ ...f, defaultPercent: e.target.value }))
                      }
                    />
                    <span>%</span>
                  </span>
                  <span className="sal-field-note">
                    Pre-filled when you add this component to a template.
                  </span>
                  {payrollOnlyForm && componentForm.calculationMethod === "percent_of_component" ? (
                    <span className="sal-field">
                      <span className="sal-label">Percentage of</span>
                      <Select
                        value={componentForm.referenceComponentId}
                        aria-label="Percentage of component"
                        placeholder="Choose a component"
                        options={(components ?? [])
                          .filter(
                            (c) =>
                              c.status === "active" &&
                              c.appliesIn !== "payroll" &&
                              (componentModal === "create" || c.id !== componentModal?.id),
                          )
                          .map((c) => ({ value: c.id, label: c.name }))}
                        onChange={(value) =>
                          setComponentForm((f) => ({ ...f, referenceComponentId: value }))
                        }
                      />
                    </span>
                  ) : null}
                </label>
              ) : componentForm.calculationMethod === "fixed" ? (
                <label className="sal-field">
                  <span className="sal-label">Default yearly amount (optional)</span>
                  <span className="sal-unit-input is-wide">
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={componentForm.defaultAmount}
                      placeholder="e.g. 2400"
                      onChange={(e) =>
                        setComponentForm((f) => ({ ...f, defaultAmount: e.target.value }))
                      }
                    />
                    <span>per year</span>
                  </span>
                  <span className="sal-field-note">
                    Pre-filled when you add this component to a template.
                  </span>
                </label>
              ) : componentForm.calculationMethod === "custom_formula" ? (
                <div className="sal-field">
                  <span className="sal-label">Default formula, yearly amount (optional)</span>
                  <input
                    type="text"
                    className="salary-form-input"
                    placeholder="e.g. min(BASIC * 0.12, 36000)"
                    value={componentForm.defaultFormula}
                    onChange={(e) =>
                      setComponentForm((f) => ({ ...f, defaultFormula: e.target.value }))
                    }
                  />
                  <span className="sal-field-note">
                    Gives the yearly amount. Pre-filled when you add this component to a template.
                    Use CTC, GROSS, or a component code/name.
                  </span>
                  {formulaCheck.state === "error" ? (
                    <span className="field-error" role="alert">
                      {formulaCheck.message}
                    </span>
                  ) : formulaCheck.state === "ok" ? (
                    <span className="sal-field-note">
                      Looks right. With every component at ₹1,000/year it gives ₹
                      {formatFinanceNumber(formulaCheck.sample)}/year.
                    </span>
                  ) : null}
                  <div className="sal-formula-presets">
                    {FORMULA_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className="sal-btn-secondary"
                        title={preset.hint}
                        onClick={() =>
                          setComponentForm((f) => ({ ...f, defaultFormula: preset.formula }))
                        }
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {componentForm.componentType === "deduction" ? (
                <div className="sal-field">
                  <span className="sal-label">Where this deduction applies</span>
                  <Select
                    value={componentForm.appliesIn}
                    aria-label="Applies in"
                    options={[
                      { value: "structure", label: "Salary structure — appears on template CTC" },
                      {
                        value: "payroll",
                        label: "Payroll only — deducted at payroll, not on template",
                      },
                    ]}
                    onChange={(value) =>
                      setComponentForm((f) => ({
                        ...f,
                        appliesIn: value as ComponentAppliesIn,
                        calculationMethod:
                          value === "payroll" && isRemainingMethod(f.calculationMethod)
                            ? "fixed"
                            : f.calculationMethod,
                      }))
                    }
                  />
                  <p className="sal-field-note">
                    Payroll-only components (e.g. PT, TDS) are deducted on the payslip and are not
                    shown in the template builder. PF is deducted only from salaries that have
                    Employer PF.
                  </p>
                </div>
              ) : null}

              {payrollOnlyForm ? (
                <div className="salary-toggle-field">
                  <label className="salary-toggle-switch" htmlFor="comp-prorate">
                    <input
                      id="comp-prorate"
                      type="checkbox"
                      checked={componentForm.prorate}
                      onChange={(e) =>
                        setComponentForm((f) => ({ ...f, prorate: e.target.checked }))
                      }
                    />
                    <span className="salary-toggle-slider" />
                  </label>
                  <div className="salary-toggle-meta">
                    <span className="salary-toggle-title">Split by paid days</span>
                    <span className="salary-toggle-desc">
                      Off deducts the full monthly amount even with leave without pay (usual for
                      Professional Tax).
                    </span>
                  </div>
                </div>
              ) : null}

              {componentForm.componentType === "earning" ? (
                <div className="salary-toggle-field">
                  <label className="salary-toggle-switch" htmlFor="comp-variable-pay">
                    <input
                      id="comp-variable-pay"
                      type="checkbox"
                      checked={componentForm.variablePay}
                      onChange={(e) =>
                        setComponentForm((f) => ({ ...f, variablePay: e.target.checked }))
                      }
                    />
                    <span className="salary-toggle-slider" />
                  </label>
                  <div className="salary-toggle-meta">
                    <span className="salary-toggle-title">Variable pay</span>
                    <span className="salary-toggle-desc">
                      Loss of pay is not taken from it, only from the other earnings.
                    </span>
                  </div>
                </div>
              ) : null}

              <div className="salary-toggle-field">
                <label className="salary-toggle-switch" htmlFor="comp-applies-to-all">
                  <input
                    id="comp-applies-to-all"
                    type="checkbox"
                    checked={componentForm.appliesToAll}
                    disabled={isRemainingMethod(componentForm.calculationMethod)}
                    onChange={(e) =>
                      setComponentForm((f) => ({ ...f, appliesToAll: e.target.checked }))
                    }
                  />
                  <span className="salary-toggle-slider" />
                </label>
                <div className="salary-toggle-meta">
                  <span className="salary-toggle-title">Applies to every employee</span>
                  <span className="salary-toggle-desc">
                    {payrollOnlyForm
                      ? "Turn off if only some people have it, like lunch. Nobody has it until you tick it for them in Assign CTC or Revise, and you can switch it off for a month on the payslip."
                      : "Turn off if only some people have it, like lunch allowance. You choose who when assigning salary, and can switch it off for a month on the payslip."}
                  </span>
                </div>
              </div>

              <div className="salary-toggle-field">
                <label className="salary-toggle-switch" htmlFor="comp-taxable">
                  <input
                    id="comp-taxable"
                    type="checkbox"
                    checked={componentForm.taxable}
                    onChange={(e) => setComponentForm((f) => ({ ...f, taxable: e.target.checked }))}
                  />
                  <span className="salary-toggle-slider" />
                </label>
                <div className="salary-toggle-meta">
                  <span className="salary-toggle-title">Taxable</span>
                  <span className="salary-toggle-desc">
                    Counts towards the employee&apos;s taxable income.
                  </span>
                </div>
              </div>

              <div className="salary-modal-actions">
                {componentModal !== "create" ? (
                  <button
                    type="button"
                    className={`salary-action-deactivate ${componentModal.status === "active" ? "is-deactivate" : "is-activate"}`}
                    disabled={componentBusy}
                    onClick={() => void toggleComponentStatus(componentModal)}
                  >
                    {componentModal.status === "active" ? (
                      <>
                        <Ban size={14} /> Deactivate
                      </>
                    ) : (
                      <>
                        <Check size={14} /> Activate
                      </>
                    )}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="salary-modal-cancel-btn"
                  onClick={() => setComponentModal(null)}
                >
                  Cancel
                </button>
                <button type="submit" className="salary-modal-save-btn" disabled={componentBusy}>
                  {componentBusy ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(deleteComponentFor)}
        title="Delete component?"
        description={
          deleteComponentFor ? (
            <>
              <strong>{deleteComponentFor.name}</strong> will no longer be offered. Past salaries
              and payslips keep it. If a template, a current salary or a formula still uses it, you
              will see where so you can change those first.
            </>
          ) : null
        }
        confirmLabel="Delete"
        danger
        busy={deleteComponentBusy}
        onConfirm={() => void deleteComponent()}
        onClose={() => {
          if (!deleteComponentBusy) setDeleteComponentFor(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTemplateFor)}
        title="Delete template?"
        description={
          deleteTemplateFor ? (
            <>
              This removes <strong>{deleteTemplateFor.name}</strong> from Salary Structure. Current
              and scheduled assignments must be reassigned first.
            </>
          ) : null
        }
        confirmLabel="Delete"
        danger
        busy={deleteTemplateBusy}
        onConfirm={() => void deleteTemplate()}
        onClose={() => {
          if (!deleteTemplateBusy) setDeleteTemplateFor(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(componentUsage)}
        title="Component still in use"
        confirmLabel="Try delete again"
        cancelLabel="Close"
        onClose={() => setComponentUsage(null)}
        onConfirm={() => {
          if (!componentUsage) return;
          setDeleteComponentFor(componentUsage.component);
          setComponentUsage(null);
        }}
        description={
          componentUsage ? (
            <>
              <p>
                <strong>{componentUsage.component.name}</strong> is still used below. Change these,
                then delete again.
              </p>
              <ul className="sal-reassign-list">
                {componentUsage.usage.templates.map((row) => {
                  const template = templates?.find((t) => t.id === row.id);
                  return (
                    <li key={`t-${row.id}`}>
                      <span>
                        <strong>{row.name}</strong>
                        <small>Salary template</small>
                      </span>
                      <Button
                        variant="ghost"
                        disabled={!template}
                        onClick={() => {
                          if (!template) return;
                          setComponentUsage(null);
                          void openEditTemplate(template);
                        }}
                      >
                        Open template
                      </Button>
                    </li>
                  );
                })}
                {componentUsage.usage.employees.map((row) => (
                  <li key={`e-${row.compensationId}`}>
                    <span>
                      <strong>{row.name}</strong>
                      <small>Current or scheduled salary</small>
                    </span>
                    <Button
                      variant="ghost"
                      disabled={!canAssign}
                      onClick={() => void reassignFromUsage(row.compensationId)}
                    >
                      Reassign
                    </Button>
                  </li>
                ))}
                {componentUsage.usage.formulas.map((row) => {
                  const component =
                    row.kind === "component" ? components?.find((c) => c.id === row.id) : undefined;
                  const template =
                    row.kind === "template" ? templates?.find((t) => t.id === row.id) : undefined;
                  return (
                    <li key={`f-${row.kind}-${row.id}-${row.name}`}>
                      <span>
                        <strong>{row.name}</strong>
                        <small>Formula or percentage base</small>
                      </span>
                      <Button
                        variant="ghost"
                        disabled={!component && !template}
                        onClick={() => {
                          setComponentUsage(null);
                          if (component) openEditComponent(component);
                          else if (template) void openEditTemplate(template);
                        }}
                      >
                        Edit
                      </Button>
                    </li>
                  );
                })}
                {componentUsage.usage.runs.map((row) => (
                  <li key={`r-${row.id}`}>
                    <span>
                      <strong>
                        {new Date(row.periodYear, row.periodMonth - 1).toLocaleString("en-IN", {
                          month: "long",
                          year: "numeric",
                        })}
                      </strong>
                      <small>Draft payroll run: finalize or delete it first</small>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : null
        }
      />

      <ConfirmDialog
        open={Boolean(reassignTemplate && !assignFor)}
        title="Reassign employees before deleting"
        confirmLabel="Delete template"
        danger
        busy={deleteTemplateBusy}
        confirmDisabled={
          !canReviewAssignments ||
          !Array.isArray(templateAssignments) ||
          templateAssignments.length > 0
        }
        cancelLabel="Close"
        onClose={() => setReassignTemplate(null)}
        onConfirm={() => deleteTemplate(reassignTemplate)}
        description={
          <>
            <p>
              Choose a replacement for each remaining assignment on{" "}
              <strong>{reassignTemplate?.name}</strong>.
            </p>
            {!canReviewAssignments ? (
              <p>An admin with permission to view and assign CTC can reassign these employees.</p>
            ) : templateAssignments === null ? (
              <LoadingMark label="Loading template assignments" />
            ) : templateAssignments === "unavailable" ? (
              <p>Could not load assignments. Close this dialog and try Delete again.</p>
            ) : templateAssignments.length === 0 ? (
              <p>No remaining assignments are visible. You can retry deletion.</p>
            ) : (
              <ul className="sal-reassign-list">
                {templateAssignments.map((row) => (
                  <li key={row.id}>
                    <span>
                      <strong>{row.employee?.name || row.employee?.email || "Employee"}</strong>
                      <small>
                        {row.status === "scheduled" ? "Scheduled" : "Current"} ·{" "}
                        {formatDisplayDate(row.effectiveFrom)}
                      </small>
                    </span>
                    <Button
                      variant="ghost"
                      disabled={
                        !activeTemplates.some(
                          (item) => item.id !== row.templateId && item.currency === row.currency,
                        )
                      }
                      onClick={() => openAssign(row.membershipId, row)}
                    >
                      Reassign
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {Array.isArray(templateAssignments) &&
            templateAssignments.some(
              (row) =>
                !activeTemplates.some(
                  (item) => item.id !== row.templateId && item.currency === row.currency,
                ),
            ) ? (
              <p>An active replacement template in the same currency is required.</p>
            ) : null}
          </>
        }
      />

      {templateEditor ? (
        <SalaryTemplateModal
          template={templateEditor.template}
          components={components}
          onClose={() => setTemplateEditor(null)}
          onSaved={loadTemplates}
        />
      ) : null}

      {assignFor ? (
        <AssignCtcModal
          employees={employees ?? []}
          templates={
            assignFor.reassignment
              ? activeTemplates.filter(
                  (item) =>
                    item.id !== assignFor.reassignment?.templateId &&
                    item.currency === assignFor.reassignment?.currency,
                )
              : activeTemplates
          }
          compensations={compensations}
          initialMembershipId={assignFor.membershipId}
          reassignment={assignFor.reassignment}
          canAddToPayroll={permissions.includes("payroll.edit")}
          onClose={() => {
            setAssignFor(null);
            const returnTo = assignReturnTo.current;
            assignReturnTo.current = null;
            if (returnTo) navigate(returnTo);
          }}
          onAssigned={loadCompensations}
        />
      ) : null}

      {editTds && components.find((row) => row.isSalaryTds)?.tdsYears ? (
        <TdsSettingsModal
          years={components.find((row) => row.isSalaryTds)!.tdsYears!}
          onClose={() => setEditTds(false)}
          onSaved={loadComponents}
        />
      ) : null}

      {editProfessionalTax && components.find((row) => row.professionalTaxSlabs) ? (
        <ProfessionalTaxModal
          slabs={components.find((row) => row.professionalTaxSlabs)!.professionalTaxSlabs!}
          state={components.find((row) => row.professionalTaxSlabs)!.professionalTaxState ?? null}
          onClose={() => setEditProfessionalTax(false)}
          onSaved={loadComponents}
        />
      ) : null}

      {historyFor ? (
        <div className="salary-modal-overlay" role="presentation">
          <div className="salary-modal-dialog sal-history-dialog" role="dialog" aria-modal="true">
            <div className="salary-modal-header">
              <div>
                <h2>CTC history</h2>
                <p className="salary-modal-subtitle">
                  {historyFor.employee?.name || historyFor.employee?.email || "Employee"} — every
                  change is kept, newest first.
                </p>
              </div>
              <button
                type="button"
                className="salary-modal-close"
                onClick={() => setHistoryFor(null)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            {!history ? (
              <LoadingMark />
            ) : (
              <PagedTable
                items={history}
                resetKey={historyFor.membershipId}
                itemLabel="records"
                className="salary-table-wrap"
              >
                {(rows) => (
                  <table className="salary-table">
                    <thead>
                      <tr>
                        <th>Period</th>
                        <th>CTC</th>
                        <th>Template</th>
                        <th>Reason</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.id}>
                          <td>
                            {formatDisplayDate(row.effectiveFrom)} –{" "}
                            {row.effectiveTo ? formatDisplayDate(row.effectiveTo) : "now"}
                          </td>
                          <td>
                            <div className="salary-td-template-name">
                              <span className="salary-template-title">
                                {formatAmount(row.annualCtc, row.currency)}
                              </span>
                            </div>
                          </td>
                          <td>{row.templateName}</td>
                          <td className="muted">{row.changeReason || "—"}</td>
                          <td>
                            <span
                              className={`salary-status-badge ${row.status === "current" ? "is-active" : row.status === "scheduled" ? "is-draft" : "is-inactive"}`}
                            >
                              <span className="salary-status-dot" />
                              {row.status.toUpperCase()}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </PagedTable>
            )}
            {history && tdsHistory.length ? (
              <>
                <h3 className="tds-history-title">TDS details</h3>
                <PagedTable
                  items={tdsHistory}
                  resetKey={historyFor.membershipId}
                  itemLabel="records"
                  className="salary-table-wrap"
                >
                  {(rows) => (
                    <table className="salary-table">
                      <thead>
                        <tr>
                          <th>Saved</th>
                          <th>Tax year</th>
                          <th>Details</th>
                          <th>Saved by</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((row) => (
                          <tr key={row.id}>
                            <td>{new Date(row.savedAt).toLocaleString("en-IN")}</td>
                            <td>{row.yearLabel}</td>
                            <td>{describeTds(row)}</td>
                            <td>{row.savedBy}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </PagedTable>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      {showGuide ? (
        <div
          className="salary-modal-overlay"
          role="presentation"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="salary-guide-dialog"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="salary-modal-header">
              <div>
                <h2>How salary structure works</h2>
                <p className="salary-modal-subtitle">
                  Understand how components, templates, and employee CTC work together.
                </p>
              </div>
              <button
                type="button"
                className="salary-modal-close"
                onClick={() => setShowGuide(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="salary-guide-stepper">
              <div className="salary-stepper-item">
                <div className="salary-stepper-left">
                  <div className="salary-stepper-circle">01</div>
                  <div className="salary-stepper-line" />
                </div>
                <div className="salary-stepper-content">
                  <h3 className="salary-stepper-title">Add pay pieces (Components)</h3>
                  <p className="salary-stepper-desc">
                    Things like Basic, HRA, or Employer PF. Each piece has a type (earning,
                    deduction, or employer contribution) and a simple rule for how its amount is
                    calculated.
                  </p>
                </div>
              </div>

              <div className="salary-stepper-item">
                <div className="salary-stepper-left">
                  <div className="salary-stepper-circle">02</div>
                  <div className="salary-stepper-line" />
                </div>
                <div className="salary-stepper-content">
                  <h3 className="salary-stepper-title">Make a package (Templates)</h3>
                  <p className="salary-stepper-desc">
                    Group those pieces into a reusable package - for example &quot;IC
                    Standard&quot;. Open Edit and use Save &amp; activate when it is ready to
                    assign.
                  </p>
                </div>
              </div>

              <div className="salary-stepper-item">
                <div className="salary-stepper-left">
                  <div className="salary-stepper-circle">03</div>
                  <div className="salary-stepper-line" />
                </div>
                <div className="salary-stepper-content">
                  <h3 className="salary-stepper-title">Give it to someone (Employee CTC)</h3>
                  <p className="salary-stepper-desc">
                    Choose the person, pick the template, enter their CTC, and set when it starts.
                    The breakup updates as you type.
                  </p>
                </div>
              </div>

              <div className="salary-stepper-item">
                <div className="salary-stepper-left">
                  <div className="salary-stepper-circle">04</div>
                </div>
                <div className="salary-stepper-content">
                  <h3 className="salary-stepper-title">Safe to change later</h3>
                  <p className="salary-stepper-desc">
                    Editing a template does not change people who already have CTC assigned.
                    Changing someone&apos;s pay creates a new record with a new start date - older
                    ones stay in history.
                  </p>
                </div>
              </div>
            </div>

            <div className="salary-modal-actions">
              <button
                type="button"
                className="salary-modal-save-btn"
                onClick={() => setShowGuide(false)}
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
