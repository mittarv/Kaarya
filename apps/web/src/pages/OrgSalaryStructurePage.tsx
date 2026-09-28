import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BookOpen,
  Calculator,
  ChevronLeft,
  ChevronRight,
  Layers,
  MoreHorizontal,
  Plus,
  Search,
  Trash2,
  UserRoundPlus,
  Wallet,
  X,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { currencySelectOptions } from "../lib/country-options";
import {
  DEFAULT_SAMPLE_CTC,
  previewCompensation,
  type PreviewLineInput,
} from "../lib/salary-structure-preview";
import { useCountryCatalog } from "../lib/useCountryCatalog";
import Button from "../ui/Button";
import Select from "../ui/Select";
import FieldLabel from "../ui/FieldLabel";
import GuideModal from "../ui/GuideModal";
import LoadingMark from "../ui/LoadingMark";

function SalaryRowMenu({
  label,
  open,
  onToggle,
  children,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [box, setBox] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!open) {
      setBox(null);
      return;
    }
    const place = () => {
      const node = buttonRef.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      const menuHeight = 92;
      const menuWidth = 168;
      const up = rect.bottom + menuHeight + 8 > window.innerHeight;
      setBox({
        top: up ? Math.max(8, rect.top - menuHeight - 4) : rect.bottom + 4,
        left: Math.max(8, rect.right - menuWidth),
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  return (
    <div className="salary-row-menu">
      <button
        ref={buttonRef}
        type="button"
        className="icon-btn"
        aria-label={label}
        aria-expanded={open}
        onClick={(event) => {
          event.stopPropagation();
          onToggle();
        }}
      >
        <MoreHorizontal size={16} />
      </button>
      {open && box ? (
        <menu style={{ top: box.top, left: box.left }} onClick={(event) => event.stopPropagation()}>
          {children}
        </menu>
      ) : null}
    </div>
  );
}

type ComponentType = "earning" | "deduction" | "employer_contribution";
type CalcMethod = "fixed" | "percent_of_ctc" | "percent_of_component" | "remaining_of_ctc";

type SalaryComponent = {
  id: string;
  name: string;
  code: string | null;
  componentType: ComponentType;
  calculationMethod: CalcMethod;
  defaultPercent: string | null;
  defaultAmount: string | null;
  taxable: boolean;
  status: string;
  sortOrder: number;
  description: string | null;
};

type TemplateLine = {
  id?: string;
  componentId: string;
  calculationMethod: CalcMethod;
  percent: string | null;
  amount: string | null;
  referenceComponentId: string | null;
  sortOrder: number;
  component?: { id: string; name: string; componentType: string; status: string };
};

type SalaryTemplate = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  currency: string;
  version: number;
  lineCount: number;
  updatedAt?: string;
  lines?: TemplateLine[];
};

type Compensation = {
  id: string;
  membershipId: string;
  templateName: string;
  annualCtc: string;
  currency: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  status: string;
  changeReason: string | null;
  employee?: { name: string | null; email: string | null; employeeNumber: string | null };
  lines?: Array<{
    componentName: string;
    componentType: string;
    annualAmount: string;
    taxable: boolean;
  }>;
};

type EmployeeOption = {
  membershipId: string;
  name: string;
  email: string;
};

const COMPONENT_TYPE_LABEL: Record<ComponentType, string> = {
  earning: "Earning",
  deduction: "Deduction",
  employer_contribution: "Employer",
};

const COMPONENT_TYPE_LABEL_FULL: Record<ComponentType, string> = {
  earning: "Earning",
  deduction: "Deduction",
  employer_contribution: "Employer contribution",
};

const METHOD_LABEL: Record<CalcMethod, string> = {
  fixed: "Fixed amount",
  percent_of_ctc: "% of CTC",
  percent_of_component: "% of component",
  remaining_of_ctc: "Remaining CTC",
};

const METHOD_LABEL_SHORT: Record<CalcMethod, string> = {
  fixed: "Fixed",
  percent_of_ctc: "% of CTC",
  percent_of_component: "% of item",
  remaining_of_ctc: "Remaining",
};

const money = (value: string | number | null | undefined) => {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
};

/** Display-only monthly helper; annual CTC remains the stored source of truth. */
const monthlyFromAnnual = (value: string | number | null | undefined) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n / 12;
};

const PAGE_SIZE = 8;

const formatUpdated = (iso?: string) => {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};

const formatCtc = (currency: string, annual: string | number | null | undefined) => {
  const monthly = monthlyFromAnnual(annual);
  if (monthly === null) return `${currency} ${money(annual)}`;
  return `${currency} ${money(annual)} / Year · ${currency} ${money(monthly)} / Month`;
};

type FormTemplateLine = {
  componentId: string;
  calculationMethod: CalcMethod;
  percent: string;
  amount: string;
  referenceComponentId: string;
  componentName?: string;
  componentType?: ComponentType;
  componentStatus?: string;
};

const asComponentType = (value: string | undefined): ComponentType | undefined => {
  if (value === "earning" || value === "deduction" || value === "employer_contribution") {
    return value;
  }
  return undefined;
};

const linesToPreviewInputs = (
  lines: FormTemplateLine[],
  catalog: SalaryComponent[],
): PreviewLineInput[] => {
  const byId = new Map(catalog.map((c) => [c.id, c]));
  return lines
    .filter((line) => line.componentId)
    .map((line, index) => {
      const component = byId.get(line.componentId);
      const componentType =
        component?.componentType ?? line.componentType ?? ("earning" as ComponentType);
      const status = component?.status ?? line.componentStatus;
      const inactive = status === "inactive";
      const baseName = component?.name ?? line.componentName ?? "Component";
      return {
        componentId: line.componentId,
        componentName: inactive ? `${baseName} (inactive)` : baseName,
        componentType,
        calculationMethod: line.calculationMethod,
        percent: line.percent === "" ? null : Number(line.percent),
        amount: line.amount === "" ? null : Number(line.amount),
        referenceComponentId: line.referenceComponentId || null,
        sortOrder: index,
      };
    });
};

const mapTemplateLinesToForm = (lines: TemplateLine[] | undefined): FormTemplateLine[] =>
  (lines ?? []).map((line) => ({
    componentId: line.componentId,
    calculationMethod: line.calculationMethod,
    percent: line.percent ?? "",
    amount: line.amount ?? "",
    referenceComponentId: line.referenceComponentId ?? "",
    componentName: line.component?.name,
    componentType: asComponentType(line.component?.componentType),
    componentStatus: line.component?.status,
  }));

function LabeledField({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label className="stack-sm">
      <FieldLabel required={required}>{label}</FieldLabel>
      {children}
    </label>
  );
}

function CtcAllocationPanel({
  currency,
  sampleCtc,
  onSampleCtcChange,
  preview,
  showAddRemaining,
  onAddRemaining,
  compact = false,
  loading = false,
}: {
  currency: string;
  sampleCtc: string;
  onSampleCtcChange?: (value: string) => void;
  preview: ReturnType<typeof previewCompensation>;
  showAddRemaining?: boolean;
  onAddRemaining?: () => void;
  compact?: boolean;
  loading?: boolean;
}) {
  const sample = Number(sampleCtc);
  const sampleValid = Number.isFinite(sample) && sample > 0;
  const allocatedPct =
    preview.ok && sampleValid ? Math.min(100, Math.max(0, preview.allocatedPct)) : 0;
  const statusClass = loading
    ? ""
    : !sampleValid || !preview.ok
      ? "is-error"
      : preview.status === "balanced"
        ? "is-balanced"
        : preview.status === "under"
          ? "is-under"
          : "is-over";

  const statusText = loading
    ? "Loading template…"
    : !sampleValid
      ? "Enter a sample CTC to preview allocation."
      : !preview.ok
        ? preview.message
        : preview.status === "balanced"
          ? `Balanced — ${currency} ${money(preview.allocationTotal)}`
          : preview.status === "under"
            ? `${currency} ${money(preview.allocationTotal)} of ${currency} ${money(sample)} · need ${currency} ${money(preview.gap)} more`
            : `Over by ${currency} ${money(Math.abs(preview.gap))}`;

  return (
    <div className={`ctc-allocation-panel${compact ? " is-compact" : ""} ${statusClass}`.trim()}>
      <div className="ctc-allocation-head">
        <div className="ctc-allocation-summary">
          <div className="ctc-allocation-title-row">
            <strong>{compact ? "Sample CTC check" : "CTC allocation check"}</strong>
            {!loading && preview.ok && sampleValid ? (
              <span className={`ctc-allocation-chip ${statusClass}`}>
                {preview.status === "balanced"
                  ? "Ready"
                  : preview.status === "under"
                    ? `${money(preview.allocatedPct)}% filled`
                    : "Over-allocated"}
              </span>
            ) : null}
          </div>
          {!compact ? (
            <p className="muted ctc-allocation-help">
              Earnings + employer contributions must equal sample CTC. Deductions do not fill CTC.
            </p>
          ) : (
            <p className="muted ctc-allocation-help">
              Preview only. Deductions don’t count toward CTC.
            </p>
          )}
        </div>
        {onSampleCtcChange ? (
          <label className="ctc-sample-field">
            <span>Sample annual CTC</span>
            <div className="ctc-sample-input">
              <em>{currency}</em>
              <input
                type="number"
                min={1}
                step="0.01"
                value={sampleCtc}
                onChange={(e) => onSampleCtcChange(e.target.value)}
                placeholder={DEFAULT_SAMPLE_CTC}
                disabled={loading}
              />
            </div>
          </label>
        ) : null}
      </div>

      <div className="ctc-allocation-meter" aria-hidden>
        <div className="ctc-allocation-meter-fill" style={{ width: `${allocatedPct}%` }} />
      </div>

      <div className="ctc-allocation-footer">
        <p className="ctc-allocation-status">{statusText}</p>
        {showAddRemaining &&
        !loading &&
        preview.ok &&
        preview.status === "under" &&
        onAddRemaining ? (
          <Button type="button" variant="ghost" onClick={onAddRemaining}>
            <Plus size={16} /> Fill remaining with earning
          </Button>
        ) : null}
      </div>

      {!compact && !loading && preview.ok ? (
        <ul className="ctc-allocation-lines">
          {preview.lines.map((line) => (
            <li key={line.componentId}>
              <span>
                {line.componentName}
                <em>
                  {COMPONENT_TYPE_LABEL_FULL[line.componentType]} ·{" "}
                  {METHOD_LABEL[line.calculationMethod]}
                </em>
              </span>
              <strong>
                {currency} {money(line.annualAmount)}
                {line.componentType === "deduction" ? " · not in CTC" : ""}
              </strong>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export default function OrgSalaryStructurePage({ permissions }: { permissions: string[] }) {
  const countries = useCountryCatalog();
  const currencyOptions = useMemo(
    () => currencySelectOptions(countries.map((country) => country.currencyCode)),
    [countries],
  );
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

  const [componentModal, setComponentModal] = useState<"create" | SalaryComponent | null>(null);
  const [componentForm, setComponentForm] = useState({
    name: "",
    code: "",
    componentType: "earning" as ComponentType,
    calculationMethod: "percent_of_ctc" as CalcMethod,
    defaultPercent: "",
    defaultAmount: "",
    taxable: true,
    description: "",
  });
  const [componentBusy, setComponentBusy] = useState(false);

  const [templateModal, setTemplateModal] = useState<"create" | SalaryTemplate | null>(null);
  const [templateForm, setTemplateForm] = useState({
    name: "",
    description: "",
    currency: "INR",
    sampleCtc: DEFAULT_SAMPLE_CTC,
    lines: [] as FormTemplateLine[],
  });
  const [templateBusy, setTemplateBusy] = useState(false);
  const [activateLines, setActivateLines] = useState<FormTemplateLine[]>([]);
  const [activateLoading, setActivateLoading] = useState(false);
  const activateRequestId = useRef(0);

  const [assignOpen, setAssignOpen] = useState(false);
  const [assignForm, setAssignForm] = useState({
    membershipId: "",
    templateId: "",
    annualCtc: "",
    effectiveFrom: new Date().toISOString().slice(0, 10),
    changeReason: "",
  });
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [preview, setPreview] = useState<Compensation["lines"] | null>(null);
  const [assignBusy, setAssignBusy] = useState(false);
  const [historyFor, setHistoryFor] = useState<Compensation | null>(null);
  const [history, setHistory] = useState<Compensation[] | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [componentQuery, setComponentQuery] = useState("");
  const [componentStatus, setComponentStatus] = useState("all");
  const [componentPage, setComponentPage] = useState(1);
  const [templateQuery, setTemplateQuery] = useState("");
  const [templateStatus, setTemplateStatus] = useState("all");
  const [templatePage, setTemplatePage] = useState(1);
  const [activateFor, setActivateFor] = useState<SalaryTemplate | null>(null);
  const [activateSampleCtc, setActivateSampleCtc] = useState("");
  const [activateBusy, setActivateBusy] = useState(false);

  const loadId = useRef(0);

  const activeComponents = useMemo(
    () => (components ?? []).filter((c) => c.status === "active"),
    [components],
  );
  const activeTemplates = useMemo(
    () => (templates ?? []).filter((t) => t.status === "active"),
    [templates],
  );

  const componentsById = useMemo(
    () => new Map((components ?? []).map((component) => [component.id, component])),
    [components],
  );

  const templatePreview = useMemo(() => {
    const sample = Number(templateForm.sampleCtc);
    return previewCompensation(
      Number.isFinite(sample) && sample > 0 ? sample : 0,
      linesToPreviewInputs(templateForm.lines, components ?? []),
    );
  }, [templateForm.sampleCtc, templateForm.lines, components]);

  const activatePreview = useMemo(() => {
    const sample = Number(activateSampleCtc);
    return previewCompensation(
      Number.isFinite(sample) && sample > 0 ? sample : 0,
      linesToPreviewInputs(activateLines, components ?? []),
    );
  }, [activateSampleCtc, activateLines, components]);

  const annualByLineIndex = useMemo(() => {
    if (!templatePreview.ok) return new Map<number, number>();
    const map = new Map<number, number>();
    templateForm.lines.forEach((line, index) => {
      const found = templatePreview.lines.find((l) => l.componentId === line.componentId);
      if (found) map.set(index, found.annualAmount);
    });
    return map;
  }, [templatePreview, templateForm.lines]);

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
    const res = await api<{ success: true; data: Compensation[] }>(
      "/api/org/payroll/compensations?status=current",
    );
    setCompensations(res.data);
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

  useEffect(() => {
    if (!menuId) return;
    const close = () => setMenuId(null);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menuId]);

  if (!canView) {
    return <Callout message="You do not have permission to view salary structure." />;
  }

  if (!components || !templates || !compensations) {
    return (
      <div className="page-loading">
        <LoadingMark />
      </div>
    );
  }

  const filteredComponents = components.filter((row) => {
    const query = componentQuery.trim().toLowerCase();
    const matchesQuery =
      !query ||
      row.name.toLowerCase().includes(query) ||
      (row.code ?? "").toLowerCase().includes(query);
    return matchesQuery && (componentStatus === "all" || row.status === componentStatus);
  });
  const componentPageCount = Math.max(1, Math.ceil(filteredComponents.length / PAGE_SIZE));
  const componentPageSafe = Math.min(componentPage, componentPageCount);
  const componentRows = filteredComponents.slice(
    (componentPageSafe - 1) * PAGE_SIZE,
    componentPageSafe * PAGE_SIZE,
  );
  const activeComponentCount = components.filter((row) => row.status === "active").length;

  const filteredTemplates = templates.filter((row) => {
    const query = templateQuery.trim().toLowerCase();
    const matchesQuery = !query || row.name.toLowerCase().includes(query);
    return matchesQuery && (templateStatus === "all" || row.status === templateStatus);
  });
  const templatePageCount = Math.max(1, Math.ceil(filteredTemplates.length / PAGE_SIZE));
  const templatePageSafe = Math.min(templatePage, templatePageCount);
  const templateRows = filteredTemplates.slice(
    (templatePageSafe - 1) * PAGE_SIZE,
    templatePageSafe * PAGE_SIZE,
  );

  const openCreateComponent = () => {
    setComponentForm({
      name: "",
      code: "",
      componentType: "earning",
      calculationMethod: "percent_of_ctc",
      defaultPercent: "",
      defaultAmount: "",
      taxable: true,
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
      taxable: row.taxable,
      description: row.description ?? "",
    });
    setComponentModal(row);
  };

  const saveComponent = async (e: React.FormEvent) => {
    e.preventDefault();
    setComponentBusy(true);
    try {
      const payload = {
        name: componentForm.name.trim(),
        code: componentForm.code.trim() || null,
        componentType: componentForm.componentType,
        calculationMethod: componentForm.calculationMethod,
        defaultPercent: componentForm.defaultPercent ? Number(componentForm.defaultPercent) : null,
        defaultAmount: componentForm.defaultAmount ? Number(componentForm.defaultAmount) : null,
        taxable: componentForm.taxable,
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
      await loadComponents();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update status.");
    }
  };

  const openCreateTemplate = () => {
    setTemplateForm({
      name: "",
      description: "",
      currency: "INR",
      sampleCtc: DEFAULT_SAMPLE_CTC,
      lines: [],
    });
    setTemplateModal("create");
  };

  const openEditTemplate = async (row: SalaryTemplate) => {
    try {
      const res = await api<{ success: true; data: SalaryTemplate }>(
        `/api/org/payroll/salary-templates/${row.id}`,
      );
      setTemplateForm({
        name: res.data.name,
        description: res.data.description ?? "",
        currency: res.data.currency,
        sampleCtc: DEFAULT_SAMPLE_CTC,
        lines: mapTemplateLinesToForm(res.data.lines),
      });
      setTemplateModal(res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load template.");
    }
  };

  const addRemainingEarningLine = () => {
    const used = new Set(templateForm.lines.map((l) => l.componentId));
    const alreadyHasRemaining = templateForm.lines.some(
      (l) => l.calculationMethod === "remaining_of_ctc",
    );
    if (alreadyHasRemaining) {
      showError("This template already has a Remaining CTC line.");
      return;
    }
    const preferred =
      activeComponents.find(
        (c) =>
          c.componentType === "earning" &&
          !used.has(c.id) &&
          /special|flex|balance|other allow/i.test(c.name),
      ) ?? activeComponents.find((c) => c.componentType === "earning" && !used.has(c.id));
    if (!preferred) {
      showError(
        "Create an earning component first (e.g. Special Allowance), then add it as Remaining CTC.",
      );
      return;
    }
    setTemplateForm((f) => ({
      ...f,
      lines: [
        ...f.lines,
        {
          componentId: preferred.id,
          calculationMethod: "remaining_of_ctc",
          percent: "",
          amount: "",
          referenceComponentId: "",
          componentName: preferred.name,
          componentType: preferred.componentType,
          componentStatus: preferred.status,
        },
      ],
    }));
  };

  const saveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setTemplateBusy(true);
    try {
      const payload = {
        name: templateForm.name.trim(),
        description: templateForm.description.trim() || null,
        currency: templateForm.currency,
        lines: templateForm.lines.map((line, index) => ({
          componentId: line.componentId,
          calculationMethod: line.calculationMethod,
          percent: line.percent ? Number(line.percent) : null,
          amount: line.amount ? Number(line.amount) : null,
          referenceComponentId: line.referenceComponentId || null,
          sortOrder: index,
        })),
      };
      if (templateModal === "create") {
        await api("/api/org/payroll/salary-templates", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        showSuccess("Template created.");
      } else if (templateModal) {
        const sampleCtc = Number(templateForm.sampleCtc);
        if (templateModal.status === "active" && (!Number.isFinite(sampleCtc) || sampleCtc <= 0)) {
          showError("Enter a positive sample CTC to re-validate this active template.");
          return;
        }
        await api(`/api/org/payroll/salary-templates/${templateModal.id}`, {
          method: "PUT",
          body: JSON.stringify({
            ...payload,
            ...(templateModal.status === "active" ? { sampleCtc } : {}),
          }),
        });
        showSuccess("Template updated.");
      }
      setTemplateModal(null);
      await loadTemplates();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not save template.");
    } finally {
      setTemplateBusy(false);
    }
  };

  const closeActivate = () => {
    activateRequestId.current += 1;
    setActivateFor(null);
    setActivateLines([]);
    setActivateLoading(false);
    setActivateBusy(false);
  };

  const openActivate = async (row: SalaryTemplate) => {
    const requestId = ++activateRequestId.current;
    setActivateFor(row);
    setActivateSampleCtc(DEFAULT_SAMPLE_CTC);
    setActivateLines([]);
    setActivateLoading(true);
    try {
      const res = await api<{ success: true; data: SalaryTemplate }>(
        `/api/org/payroll/salary-templates/${row.id}`,
      );
      if (requestId !== activateRequestId.current) return;
      setActivateFor(res.data);
      setActivateLines(mapTemplateLinesToForm(res.data.lines));
    } catch (err) {
      if (requestId !== activateRequestId.current) return;
      showError(err instanceof Error ? err.message : "Could not load template.");
      setActivateFor(null);
      setActivateLines([]);
    } finally {
      if (requestId === activateRequestId.current) {
        setActivateLoading(false);
      }
    }
  };

  const confirmActivate = async () => {
    if (!activateFor) return;
    const sampleCtc = Number(activateSampleCtc);
    if (!Number.isFinite(sampleCtc) || sampleCtc <= 0) {
      showError("Enter any positive annual CTC to validate this template.");
      return;
    }
    if (!activatePreview.ok || activatePreview.status !== "balanced") {
      showError(
        activatePreview.ok
          ? activatePreview.status === "under"
            ? `Still short by ${activateFor.currency} ${money(activatePreview.gap)}. Add a Remaining CTC earning or raise earning %.`
            : `Over-allocated by ${activateFor.currency} ${money(Math.abs(activatePreview.gap))}.`
          : activatePreview.message,
      );
      return;
    }
    setActivateBusy(true);
    try {
      await api(`/api/org/payroll/salary-templates/${activateFor.id}/activate`, {
        method: "POST",
        body: JSON.stringify({ sampleCtc }),
      });
      showSuccess("Template activated.");
      closeActivate();
      await loadTemplates();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not activate template.");
    } finally {
      setActivateBusy(false);
    }
  };

  const deactivateTemplate = async (row: SalaryTemplate) => {
    try {
      await api(`/api/org/payroll/salary-templates/${row.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "inactive" }),
      });
      showSuccess("Template deactivated.");
      await loadTemplates();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not deactivate template.");
    }
  };

  const openAssign = async () => {
    setAssignForm({
      membershipId: "",
      templateId: activeTemplates[0]?.id ?? "",
      annualCtc: "",
      effectiveFrom: new Date().toISOString().slice(0, 10),
      changeReason: "",
    });
    setPreview(null);
    setAssignOpen(true);
    try {
      const res = await api<{
        success: true;
        data: {
          members: Array<{
            membershipId: string;
            firstName: string | null;
            lastName: string | null;
            email: string;
          }>;
        };
      }>("/api/org/employees?perPage=100");
      setEmployees(
        res.data.members.map((row) => ({
          membershipId: row.membershipId,
          name: `${row.firstName ?? ""} ${row.lastName ?? ""}`.trim() || row.email,
          email: row.email,
        })),
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load employees.");
    }
  };

  const runPreview = async () => {
    setAssignBusy(true);
    try {
      const res = await api<{
        success: true;
        data: { lines: NonNullable<Compensation["lines"]> };
      }>("/api/org/payroll/compensations/preview", {
        method: "POST",
        body: JSON.stringify({
          membershipId: assignForm.membershipId,
          templateId: assignForm.templateId,
          annualCtc: Number(assignForm.annualCtc),
          effectiveFrom: assignForm.effectiveFrom,
        }),
      });
      setPreview(res.data.lines);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not preview compensation.");
    } finally {
      setAssignBusy(false);
    }
  };

  const confirmAssign = async () => {
    setAssignBusy(true);
    try {
      await api("/api/org/payroll/compensations", {
        method: "POST",
        body: JSON.stringify({
          membershipId: assignForm.membershipId,
          templateId: assignForm.templateId,
          annualCtc: Number(assignForm.annualCtc),
          effectiveFrom: assignForm.effectiveFrom,
          changeReason: assignForm.changeReason.trim() || null,
          confirm: true,
        }),
      });
      showSuccess("Compensation assigned.");
      setAssignOpen(false);
      await loadCompensations();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not assign compensation.");
    } finally {
      setAssignBusy(false);
    }
  };

  const openHistory = async (row: Compensation) => {
    setHistoryFor(row);
    setHistory(null);
    try {
      const res = await api<{ success: true; data: Compensation[] }>(
        `/api/org/payroll/compensations/members/${row.membershipId}`,
      );
      setHistory(res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load history.");
      setHistoryFor(null);
    }
  };

  return (
    <div className="salary-structure-page">
      <header className="salary-structure-hero">
        <div className="salary-structure-hero-copy">
          <h1>Salary structure</h1>
          <p className="lede">
            Define reusable pay components and assign them to salary templates.
          </p>
        </div>
        <button
          type="button"
          className="text-btn salary-structure-help"
          onClick={() => setShowGuide(true)}
        >
          <BookOpen size={16} aria-hidden />
          How it works
        </button>
      </header>

      <div className="salary-tabs" role="tablist">
        <button
          type="button"
          className={tab === "components" ? "active" : ""}
          onClick={() => setTab("components")}
        >
          Components
          <span className="salary-tab-count">{components.length}</span>
        </button>
        <button
          type="button"
          className={tab === "templates" ? "active" : ""}
          onClick={() => setTab("templates")}
        >
          Templates
          <span className="salary-tab-count">{templates.length}</span>
        </button>
        <button
          type="button"
          className={tab === "assignments" ? "active" : ""}
          onClick={() => setTab("assignments")}
        >
          Employee CTC
          <span className="salary-tab-count">{compensations.length}</span>
        </button>
      </div>

      {tab === "components" ? (
        <section className="stack">
          {components.length === 0 ? (
            <div className="structure-empty">
              <Wallet size={28} strokeWidth={1.6} aria-hidden />
              <div>
                <h3>No salary components yet</h3>
                <p>
                  Create the building blocks for your templates — Basic, HRA, PF, and similar items.
                </p>
              </div>
              {canComponents ? (
                <Button type="button" onClick={openCreateComponent}>
                  <Plus size={16} /> Add component
                </Button>
              ) : null}
            </div>
          ) : (
            <>
              <div className="salary-toolbar">
                <div className="salary-toolbar-lead">
                  <div>
                    <h2>Components</h2>
                    <p className="salary-toolbar-meta">
                      {activeComponentCount} active component{activeComponentCount === 1 ? "" : "s"}
                    </p>
                  </div>
                  <div className="salary-search">
                    <Search size={16} aria-hidden />
                    <input
                      type="search"
                      value={componentQuery}
                      placeholder="Search components"
                      aria-label="Search components"
                      onChange={(event) => {
                        setComponentQuery(event.target.value);
                        setComponentPage(1);
                      }}
                    />
                  </div>
                </div>
                <div className="salary-toolbar-actions">
                  <select
                    className="salary-filter"
                    aria-label="Filter components by status"
                    value={componentStatus}
                    onChange={(event) => {
                      setComponentStatus(event.target.value);
                      setComponentPage(1);
                    }}
                  >
                    <option value="all">Status: All</option>
                    <option value="active">Status: Active</option>
                    <option value="inactive">Status: Inactive</option>
                  </select>
                  {canComponents ? (
                    <Button type="button" onClick={openCreateComponent}>
                      <Plus size={16} /> Add component
                    </Button>
                  ) : null}
                </div>
              </div>
              <div className="salary-table-card">
                <div className="data-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Code</th>
                        <th>Type</th>
                        <th>Calculation</th>
                        <th>Taxable</th>
                        <th>Status</th>
                        <th className="is-end">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {componentRows.map((row) => (
                        <tr key={row.id}>
                          <td className="is-strong">{row.name}</td>
                          <td className="salary-code">{row.code || "—"}</td>
                          <td>{COMPONENT_TYPE_LABEL_FULL[row.componentType]}</td>
                          <td>{METHOD_LABEL[row.calculationMethod]}</td>
                          <td>{row.taxable ? "Yes" : "No"}</td>
                          <td>
                            <span
                              className={`salary-badge${row.status === "active" ? "" : " is-inactive"}`}
                            >
                              {row.status}
                            </span>
                          </td>
                          <td>
                            {canComponents ? (
                              <SalaryRowMenu
                                label={`More actions for ${row.name}`}
                                open={menuId === row.id}
                                onToggle={() =>
                                  setMenuId((current) => (current === row.id ? null : row.id))
                                }
                              >
                                <li>
                                  <button
                                    type="button"
                                    className="menu-item"
                                    onClick={() => {
                                      setMenuId(null);
                                      openEditComponent(row);
                                    }}
                                  >
                                    Edit
                                  </button>
                                </li>
                                <li>
                                  <button
                                    type="button"
                                    className={`menu-item${row.status === "active" ? " is-danger" : ""}`}
                                    onClick={() => {
                                      setMenuId(null);
                                      void toggleComponentStatus(row);
                                    }}
                                  >
                                    {row.status === "active" ? "Deactivate" : "Activate"}
                                  </button>
                                </li>
                              </SalaryRowMenu>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="salary-table-footer">
                  <span>
                    {filteredComponents.length} component
                    {filteredComponents.length === 1 ? "" : "s"}
                  </span>
                  <div className="salary-pager">
                    <button
                      type="button"
                      aria-label="Previous page"
                      disabled={componentPageSafe <= 1}
                      onClick={() => setComponentPage(componentPageSafe - 1)}
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      type="button"
                      className="is-current"
                      aria-label={`Page ${componentPageSafe}`}
                    >
                      {componentPageSafe}
                    </button>
                    <button
                      type="button"
                      aria-label="Next page"
                      disabled={componentPageSafe >= componentPageCount}
                      onClick={() => setComponentPage(componentPageSafe + 1)}
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>
      ) : null}

      {tab === "templates" ? (
        <section className="stack">
          {templates.length === 0 ? (
            <div className="structure-empty">
              <Layers size={28} strokeWidth={1.6} aria-hidden />
              <div>
                <h3>No templates yet</h3>
                <p>
                  {activeComponents.length === 0
                    ? "Add and activate at least one component first, then combine them into a reusable structure."
                    : "Combine active components into a reusable structure, then activate it before assigning CTC."}
                </p>
              </div>
              {canTemplates && activeComponents.length > 0 ? (
                <Button type="button" onClick={openCreateTemplate}>
                  <Plus size={16} /> Add template
                </Button>
              ) : canComponents && activeComponents.length === 0 ? (
                <Button type="button" onClick={() => setTab("components")}>
                  Go to Components
                </Button>
              ) : null}
            </div>
          ) : (
            <>
              <div className="salary-toolbar">
                <div className="salary-toolbar-lead">
                  <div>
                    <h2>Salary templates</h2>
                    <p className="salary-toolbar-meta">
                      {templates.length} template{templates.length === 1 ? "" : "s"}
                    </p>
                  </div>
                  <div className="salary-search">
                    <Search size={16} aria-hidden />
                    <input
                      type="search"
                      value={templateQuery}
                      placeholder="Search templates"
                      aria-label="Search templates"
                      onChange={(event) => {
                        setTemplateQuery(event.target.value);
                        setTemplatePage(1);
                      }}
                    />
                  </div>
                </div>
                <div className="salary-toolbar-actions">
                  <select
                    className="salary-filter"
                    aria-label="Filter templates by status"
                    value={templateStatus}
                    onChange={(event) => {
                      setTemplateStatus(event.target.value);
                      setTemplatePage(1);
                    }}
                  >
                    <option value="all">Status: All</option>
                    <option value="active">Status: Active</option>
                    <option value="draft">Status: Draft</option>
                    <option value="inactive">Status: Inactive</option>
                  </select>
                  {canTemplates ? (
                    <Button type="button" onClick={openCreateTemplate}>
                      <Plus size={16} /> Add template
                    </Button>
                  ) : null}
                </div>
              </div>
              <div className="salary-table-card">
                <div className="data-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Name</th>
                        <th>Status</th>
                        <th>Currency</th>
                        <th>Components</th>
                        <th>Version</th>
                        <th>Updated</th>
                        <th className="is-end">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {templateRows.map((row) => (
                        <tr key={row.id}>
                          <td className="is-strong">{row.name}</td>
                          <td>
                            <span
                              className={`salary-badge${row.status === "active" ? "" : " is-draft"}`}
                            >
                              {row.status}
                            </span>
                          </td>
                          <td>{row.currency}</td>
                          <td>{row.lineCount}</td>
                          <td>v{row.version}</td>
                          <td>{formatUpdated(row.updatedAt)}</td>
                          <td>
                            {canTemplates ? (
                              <SalaryRowMenu
                                label={`More actions for ${row.name}`}
                                open={menuId === row.id}
                                onToggle={() =>
                                  setMenuId((current) => (current === row.id ? null : row.id))
                                }
                              >
                                <li>
                                  <button
                                    type="button"
                                    className="menu-item"
                                    onClick={() => {
                                      setMenuId(null);
                                      void openEditTemplate(row);
                                    }}
                                  >
                                    Edit
                                  </button>
                                </li>
                                <li>
                                  {row.status !== "active" ? (
                                    <button
                                      type="button"
                                      className="menu-item"
                                      onClick={() => {
                                        setMenuId(null);
                                        openActivate(row);
                                      }}
                                    >
                                      Activate
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      className="menu-item is-danger"
                                      onClick={() => {
                                        setMenuId(null);
                                        void deactivateTemplate(row);
                                      }}
                                    >
                                      Deactivate
                                    </button>
                                  )}
                                </li>
                              </SalaryRowMenu>
                            ) : null}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="salary-table-footer">
                  <span>
                    {filteredTemplates.length} template
                    {filteredTemplates.length === 1 ? "" : "s"}
                  </span>
                  <div className="salary-pager">
                    <button
                      type="button"
                      aria-label="Previous page"
                      disabled={templatePageSafe <= 1}
                      onClick={() => setTemplatePage(templatePageSafe - 1)}
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      type="button"
                      className="is-current"
                      aria-label={`Page ${templatePageSafe}`}
                    >
                      {templatePageSafe}
                    </button>
                    <button
                      type="button"
                      aria-label="Next page"
                      disabled={templatePageSafe >= templatePageCount}
                      onClick={() => setTemplatePage(templatePageSafe + 1)}
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>
      ) : null}

      {tab === "assignments" ? (
        <section className="stack">
          {compensations.length === 0 ? (
            <div className="structure-empty">
              <UserRoundPlus size={28} strokeWidth={1.6} aria-hidden />
              <div>
                <h3>No employee CTC assigned yet</h3>
                <p>
                  {activeTemplates.length === 0
                    ? "Activate a salary template first, then assign annual CTC to employees."
                    : "Pick an employee, an active template, and an annual CTC with an effective date."}
                </p>
              </div>
              {canAssign && activeTemplates.length > 0 ? (
                <Button type="button" onClick={() => void openAssign()}>
                  <Plus size={16} /> Assign / revise CTC
                </Button>
              ) : canTemplates && activeTemplates.length === 0 ? (
                <Button type="button" onClick={() => setTab("templates")}>
                  Go to Templates
                </Button>
              ) : null}
            </div>
          ) : (
            <>
              <div className="salary-toolbar">
                <div>
                  <h2>Employee CTC</h2>
                  <p className="salary-toolbar-meta">
                    {compensations.length} current assignment
                    {compensations.length === 1 ? "" : "s"}
                  </p>
                </div>
                {canAssign ? (
                  <div className="salary-toolbar-actions">
                    <Button type="button" onClick={() => void openAssign()}>
                      <Plus size={16} /> Assign / revise CTC
                    </Button>
                  </div>
                ) : null}
              </div>
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Template</th>
                      <th>Annual CTC</th>
                      <th>Effective from</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {compensations.map((row) => (
                      <tr key={row.id}>
                        <td>{row.employee?.name || row.employee?.email || row.membershipId}</td>
                        <td>{row.templateName}</td>
                        <td>{formatCtc(row.currency, row.annualCtc)}</td>
                        <td>{row.effectiveFrom}</td>
                        <td>
                          <span
                            className={`status-pill${row.status !== "current" ? " is-inactive" : ""}`}
                          >
                            {row.status}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="text-btn"
                            onClick={() => void openHistory(row)}
                          >
                            History
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      ) : null}

      {componentModal ? (
        <div className="guide-overlay" role="presentation">
          <div
            className="guide-modal salary-modal-md"
            role="dialog"
            aria-modal="true"
            aria-labelledby="salary-component-title"
          >
            <div className="guide-modal-head">
              <div>
                <h2 id="salary-component-title">
                  {componentModal === "create" ? "Add component" : "Edit component"}
                </h2>
                <p className="salary-modal-copy">
                  Create a reusable earning or deduction for your salary structures.
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close"
                onClick={() => setComponentModal(null)}
              >
                <X size={18} />
              </button>
            </div>
            <form className="salary-form" onSubmit={(e) => void saveComponent(e)}>
              <LabeledField label="Name" required>
                <input
                  value={componentForm.name}
                  onChange={(e) => setComponentForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="e.g. House Rent Allowance"
                  required
                />
              </LabeledField>
              <LabeledField label="Code">
                <input
                  value={componentForm.code}
                  onChange={(e) => setComponentForm((f) => ({ ...f, code: e.target.value }))}
                  placeholder="e.g. HRA"
                />
                <span className="salary-field-help">Use a short unique code</span>
              </LabeledField>
              <LabeledField label="Type">
                <select
                  value={componentForm.componentType}
                  onChange={(e) =>
                    setComponentForm((f) => ({
                      ...f,
                      componentType: e.target.value as ComponentType,
                    }))
                  }
                >
                  {Object.entries(COMPONENT_TYPE_LABEL_FULL).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </LabeledField>
              <LabeledField label="Default calculation">
                <select
                  value={componentForm.calculationMethod}
                  onChange={(e) =>
                    setComponentForm((f) => ({
                      ...f,
                      calculationMethod: e.target.value as CalcMethod,
                    }))
                  }
                >
                  {Object.entries(METHOD_LABEL).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </LabeledField>
              <label className="salary-check">
                <input
                  type="checkbox"
                  checked={componentForm.taxable}
                  onChange={(e) => setComponentForm((f) => ({ ...f, taxable: e.target.checked }))}
                />
                <span>
                  <strong>Taxable component</strong>
                  <span className="salary-field-help">
                    Included when calculating taxable income.
                  </span>
                </span>
              </label>
              <div className="form-save-actions">
                <Button type="button" variant="ghost" onClick={() => setComponentModal(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={componentBusy || !componentForm.name.trim()}>
                  {componentBusy
                    ? "Saving…"
                    : componentModal === "create"
                      ? "Create component"
                      : "Save changes"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {templateModal ? (
        <div className="guide-overlay" role="presentation">
          <div
            className="guide-modal salary-modal-lg salary-template-editor"
            role="dialog"
            aria-modal="true"
            aria-labelledby="salary-template-title"
          >
            <div className="guide-modal-head">
              <div>
                <h2 id="salary-template-title">
                  {templateModal === "create" ? "Add template" : "Edit template"}
                </h2>
                <p className="salary-modal-copy">
                  Build the package once, then assign any CTC to employees later.
                </p>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close"
                onClick={() => setTemplateModal(null)}
              >
                <X size={18} />
              </button>
            </div>
            <form
              className="salary-form salary-template-form"
              onSubmit={(e) => void saveTemplate(e)}
            >
              <div className="salary-template-basics">
                <LabeledField label="Name" required>
                  <input
                    value={templateForm.name}
                    onChange={(e) => setTemplateForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="e.g. Full-time India"
                    required
                  />
                </LabeledField>
                <LabeledField label="Currency">
                  <Select
                    value={templateForm.currency}
                    onChange={(next) => setTemplateForm((f) => ({ ...f, currency: next }))}
                    placeholder="Indian Rupee (INR)"
                    options={currencyOptions}
                  />
                </LabeledField>
              </div>

              <CtcAllocationPanel
                currency={templateForm.currency}
                sampleCtc={templateForm.sampleCtc}
                onSampleCtcChange={(value) => setTemplateForm((f) => ({ ...f, sampleCtc: value }))}
                preview={templatePreview}
                showAddRemaining={canTemplates}
                onAddRemaining={addRemainingEarningLine}
                compact
              />

              <div className="salary-items">
                <div className="salary-items-head">
                  <div>
                    <strong>Salary items</strong>
                    <p className="hint">
                      {templateForm.lines.length} item{templateForm.lines.length === 1 ? "" : "s"} ·
                      Remaining CTC fills leftover on an earning
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      setTemplateForm((f) => ({
                        ...f,
                        lines: [
                          ...f.lines,
                          {
                            componentId: activeComponents[0]?.id ?? "",
                            calculationMethod: "percent_of_ctc",
                            percent: "",
                            amount: "",
                            referenceComponentId: "",
                            componentName: activeComponents[0]?.name,
                            componentType: activeComponents[0]?.componentType,
                            componentStatus: activeComponents[0]?.status,
                          },
                        ],
                      }))
                    }
                    disabled={!activeComponents.length}
                  >
                    <Plus size={16} /> Add item
                  </Button>
                </div>
                {templateForm.lines.length === 0 ? (
                  <div className="salary-items-empty">
                    <Calculator size={28} aria-hidden />
                    <h3>No salary items yet</h3>
                    <p>Add at least one component before saving this template.</p>
                  </div>
                ) : (
                  <div className="salary-item-list" role="list">
                    <div className="salary-item-cols" aria-hidden>
                      <span>Component</span>
                      <span>Calc</span>
                      <span>Value</span>
                      <span>Sample ({templateForm.currency})</span>
                      <span />
                    </div>
                    {templateForm.lines.map((line, index) => {
                      const component =
                        componentsById.get(line.componentId) ??
                        (line.componentId
                          ? {
                              id: line.componentId,
                              name: line.componentName ?? "Component",
                              componentType: line.componentType ?? ("earning" as ComponentType),
                              status: line.componentStatus ?? "inactive",
                            }
                          : null);
                      const annual = annualByLineIndex.get(index);
                      const resolvedType =
                        component?.componentType ?? line.componentType ?? "earning";
                      const isDeduction = resolvedType === "deduction";
                      const typeKey =
                        resolvedType === "employer_contribution" ? "employer" : resolvedType;
                      const inactive = (component?.status ?? line.componentStatus) === "inactive";
                      const selectOptions = [
                        ...activeComponents,
                        ...((component &&
                        component.status !== "active" &&
                        !activeComponents.some((c) => c.id === component.id)
                          ? [
                              {
                                id: component.id,
                                name: `${component.name} (inactive)`,
                                componentType: resolvedType,
                                status: "inactive",
                              } as SalaryComponent,
                            ]
                          : []) as SalaryComponent[]),
                      ];
                      return (
                        <div
                          key={index}
                          className={`salary-item-row${line.calculationMethod === "percent_of_component" ? " has-ref" : ""}`}
                          role="listitem"
                        >
                          <div className="salary-item-field">
                            <span className="salary-item-mobile-label">Component</span>
                            <div className="salary-item-component">
                              <select
                                value={line.componentId}
                                onChange={(e) =>
                                  setTemplateForm((f) => {
                                    const next = componentsById.get(e.target.value);
                                    const lines = [...f.lines];
                                    lines[index] = {
                                      ...lines[index]!,
                                      componentId: e.target.value,
                                      componentName: next?.name,
                                      componentType: next?.componentType,
                                      componentStatus: next?.status,
                                    };
                                    return { ...f, lines };
                                  })
                                }
                                required
                                aria-label={`Item ${index + 1} component`}
                              >
                                <option value="">Select…</option>
                                {selectOptions.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                              {component ? (
                                <em
                                  className={`salary-type-chip is-${inactive ? "deduction" : typeKey}`}
                                >
                                  {inactive ? "Inactive" : COMPONENT_TYPE_LABEL[resolvedType]}
                                </em>
                              ) : null}
                            </div>
                          </div>
                          <div className="salary-item-field">
                            <span className="salary-item-mobile-label">Calculation</span>
                            <select
                              value={line.calculationMethod}
                              onChange={(e) =>
                                setTemplateForm((f) => {
                                  const lines = [...f.lines];
                                  lines[index] = {
                                    ...lines[index]!,
                                    calculationMethod: e.target.value as CalcMethod,
                                  };
                                  return { ...f, lines };
                                })
                              }
                              aria-label={`Item ${index + 1} calculation`}
                            >
                              {Object.entries(METHOD_LABEL_SHORT).map(([value, label]) => (
                                <option key={value} value={value}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="salary-item-value">
                            <span className="salary-item-mobile-label">Value</span>
                            <div className="salary-item-value-controls">
                              {line.calculationMethod === "fixed" ? (
                                <input
                                  type="number"
                                  min={0}
                                  step="0.01"
                                  value={line.amount}
                                  onChange={(e) =>
                                    setTemplateForm((f) => {
                                      const lines = [...f.lines];
                                      lines[index] = { ...lines[index]!, amount: e.target.value };
                                      return { ...f, lines };
                                    })
                                  }
                                  aria-label={`Item ${index + 1} amount`}
                                  placeholder="Amount"
                                />
                              ) : null}
                              {line.calculationMethod === "percent_of_ctc" ||
                              line.calculationMethod === "percent_of_component" ? (
                                <div className="salary-percent-input">
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    step="0.01"
                                    placeholder="%"
                                    value={line.percent}
                                    onChange={(e) =>
                                      setTemplateForm((f) => {
                                        const lines = [...f.lines];
                                        lines[index] = {
                                          ...lines[index]!,
                                          percent: e.target.value,
                                        };
                                        return { ...f, lines };
                                      })
                                    }
                                    required
                                    aria-label={`Item ${index + 1} percent`}
                                  />
                                  <span>%</span>
                                </div>
                              ) : null}
                              {line.calculationMethod === "remaining_of_ctc" ? (
                                <span className="salary-item-remaining">Auto leftover</span>
                              ) : null}
                              {line.calculationMethod === "percent_of_component" ? (
                                <select
                                  className="salary-item-ref"
                                  value={line.referenceComponentId}
                                  onChange={(e) =>
                                    setTemplateForm((f) => {
                                      const lines = [...f.lines];
                                      lines[index] = {
                                        ...lines[index]!,
                                        referenceComponentId: e.target.value,
                                      };
                                      return { ...f, lines };
                                    })
                                  }
                                  required
                                  aria-label={`Item ${index + 1} base component`}
                                >
                                  <option value="">of…</option>
                                  {activeComponents.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                              ) : null}
                            </div>
                          </div>
                          <div className="salary-item-annual">
                            <span className="salary-item-mobile-label">At sample CTC</span>
                            {annual !== undefined ? (
                              <strong>
                                {templateForm.currency} {money(annual)}
                                <em>{isDeduction ? "not in CTC" : "/ year"}</em>
                              </strong>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </div>
                          <button
                            type="button"
                            className="icon-btn salary-item-remove"
                            aria-label={`Remove item ${index + 1}`}
                            onClick={() =>
                              setTemplateForm((f) => ({
                                ...f,
                                lines: f.lines.filter((_, i) => i !== index),
                              }))
                            }
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {templateModal !== "create" && templateModal.status === "active" ? (
                <p className="hint salary-active-note">
                  This template is active — saving re-checks allocation against the sample CTC.
                </p>
              ) : null}

              <div className="form-save-actions salary-template-actions">
                <Button type="button" variant="ghost" onClick={() => setTemplateModal(null)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    templateBusy || !templateForm.name.trim() || templateForm.lines.length === 0
                  }
                >
                  {templateBusy
                    ? "Saving…"
                    : templateModal === "create"
                      ? "Create template"
                      : "Save template"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {assignOpen ? (
        <div className="guide-overlay" role="presentation">
          <div className="guide-modal guide-modal-wide" role="dialog" aria-modal="true">
            <div className="guide-modal-head">
              <h2>Assign / revise compensation</h2>
              <button type="button" className="icon-btn" onClick={() => setAssignOpen(false)}>
                <X size={18} />
              </button>
            </div>
            <div className="stack">
              <LabeledField label="Employee">
                <select
                  value={assignForm.membershipId}
                  onChange={(e) => setAssignForm((f) => ({ ...f, membershipId: e.target.value }))}
                  required
                >
                  <option value="">Select…</option>
                  {employees.map((emp) => (
                    <option key={emp.membershipId} value={emp.membershipId}>
                      {emp.name}
                    </option>
                  ))}
                </select>
              </LabeledField>
              <LabeledField label="Template">
                <select
                  value={assignForm.templateId}
                  onChange={(e) => setAssignForm((f) => ({ ...f, templateId: e.target.value }))}
                  required
                >
                  <option value="">Select…</option>
                  {activeTemplates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </LabeledField>
              <LabeledField label="Annual CTC">
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={assignForm.annualCtc}
                  onChange={(e) => setAssignForm((f) => ({ ...f, annualCtc: e.target.value }))}
                  required
                />
                {monthlyFromAnnual(assignForm.annualCtc) !== null ? (
                  <p className="muted">
                    ≈ {money(monthlyFromAnnual(assignForm.annualCtc))} / Month (display helper;
                    annual is stored)
                  </p>
                ) : null}
              </LabeledField>
              <LabeledField label="Effective from">
                <input
                  type="date"
                  value={assignForm.effectiveFrom}
                  onChange={(e) => setAssignForm((f) => ({ ...f, effectiveFrom: e.target.value }))}
                  required
                />
              </LabeledField>
              <LabeledField label="Reason">
                <input
                  value={assignForm.changeReason}
                  onChange={(e) => setAssignForm((f) => ({ ...f, changeReason: e.target.value }))}
                />
              </LabeledField>
              {preview ? (
                <div className="data-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Component</th>
                        <th>Type</th>
                        <th>Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.map((line, i) => (
                        <tr key={i}>
                          <td>{line.componentName}</td>
                          <td>{line.componentType}</td>
                          <td>{money(line.annualAmount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              <div className="form-save-actions">
                <Button type="button" variant="ghost" onClick={() => setAssignOpen(false)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={assignBusy}
                  onClick={() => void runPreview()}
                >
                  Preview
                </Button>
                <Button
                  type="button"
                  disabled={assignBusy || !preview}
                  onClick={() => void confirmAssign()}
                >
                  Confirm
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {historyFor ? (
        <div className="guide-overlay" role="presentation">
          <div className="guide-modal guide-modal-wide" role="dialog" aria-modal="true">
            <div className="guide-modal-head">
              <h2>Compensation history</h2>
              <button type="button" className="icon-btn" onClick={() => setHistoryFor(null)}>
                <X size={18} />
              </button>
            </div>
            {!history ? (
              <LoadingMark />
            ) : (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Status</th>
                      <th>CTC</th>
                      <th>From</th>
                      <th>To</th>
                      <th>Template</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((row) => (
                      <tr key={row.id}>
                        <td>{row.status}</td>
                        <td>{formatCtc(row.currency, row.annualCtc)}</td>
                        <td>{row.effectiveFrom}</td>
                        <td>{row.effectiveTo ?? "—"}</td>
                        <td>{row.templateName}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {activateFor ? (
        <div className="guide-overlay" role="presentation">
          <div className="guide-modal guide-modal-wide" role="dialog" aria-modal="true">
            <div className="guide-modal-head">
              <h2>Activate {activateFor.name}</h2>
              <button type="button" className="icon-btn" onClick={closeActivate} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="stack">
              <p className="muted">
                Sample CTC only checks the rules — it is not a salary limit. Assignments can use any
                CTC later. Activation needs earnings + employer contributions to equal the sample.
              </p>
              <CtcAllocationPanel
                currency={activateFor.currency}
                sampleCtc={activateSampleCtc}
                onSampleCtcChange={setActivateSampleCtc}
                preview={activatePreview}
                loading={activateLoading}
              />
              <div className="form-save-actions">
                <Button type="button" variant="ghost" onClick={closeActivate}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  disabled={
                    activateBusy ||
                    activateLoading ||
                    !activatePreview.ok ||
                    activatePreview.status !== "balanced"
                  }
                  onClick={() => void confirmActivate()}
                >
                  {activateBusy ? "Activating…" : "Activate"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {showGuide ? (
        <GuideModal title="How salary structure works" onClose={() => setShowGuide(false)}>
          <ol className="guide-steps">
            <li>
              <h3>1. Add pay pieces (Components)</h3>
              <p>
                Things like Basic, HRA, Special Allowance, or Employer PF. Mark the type carefully:
                earnings and employer contributions fill CTC; deductions (employee PF, tax) do not.
              </p>
            </li>
            <li>
              <h3>2. Make a package (Templates)</h3>
              <p>
                Combine pieces with rules (% of CTC, % of another component, fixed, or Remaining
                CTC). Watch the allocation meter — it must reach 100% before you can activate.
                Remaining CTC on an earning (often Special Allowance) fills whatever is left.
              </p>
            </li>
            <li>
              <h3>3. Give it to someone (Employee CTC)</h3>
              <p>
                Choose the person, pick the active template, enter their annual CTC, and set when it
                starts. Preview the breakup, then confirm.
              </p>
            </li>
            <li>
              <h3>Safe to change later</h3>
              <p>
                Editing a template does not change people who already have CTC assigned. Changing
                someone’s pay creates a new record with a new start date — older ones stay in
                history.
              </p>
            </li>
          </ol>
        </GuideModal>
      ) : null}
    </div>
  );
}

function Callout({ message }: { message: string }) {
  return <p className="muted">{message}</p>;
}
