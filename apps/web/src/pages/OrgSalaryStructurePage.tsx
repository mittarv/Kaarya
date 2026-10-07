import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Ban,
  Check,
  ChevronDown,
  FileText,
  Filter,
  History,
  Info,
  Layers,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserRoundPlus,
  Wallet,
  X,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";

import { useCountryCatalog } from "../lib/useCountryCatalog";
import { currencySelectOptions } from "../lib/country-options";
import {
  DEFAULT_SAMPLE_CTC,
  previewCompensation,
  type PreviewLineInput,
} from "../lib/salary-structure-preview";

const getCurrencySymbol = (currencyCode: string) => {
  try {
    const formatter = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: currencyCode.trim().toUpperCase() || "INR",
      currencyDisplay: "narrowSymbol",
    });
    return formatter.formatToParts(0).find((p) => p.type === "currency")?.value || currencyCode;
  } catch {
    return currencyCode;
  }
};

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
  employer_contribution: "Employer contribution",
};

const METHOD_LABEL: Record<CalcMethod, string> = {
  fixed: "Fixed amount",
  percent_of_ctc: "% of CTC",
  percent_of_component: "% of component",
  remaining_of_ctc: "Remaining CTC",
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

const formatCtc = (currency: string, annual: string | number | null | undefined) => {
  const monthly = monthlyFromAnnual(annual);
  if (monthly === null) return `${currency} ${money(annual)}`;
  return `${currency} ${money(annual)} / Year · ${currency} ${money(monthly)} / Month`;
};

const COMPONENT_TYPE_LABEL_FULL: Record<ComponentType, string> = {
  earning: "Earning",
  deduction: "Deduction",
  employer_contribution: "Employer contribution",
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
        percent: line.percent ? Number(line.percent) : null,
        amount: line.amount ? Number(line.amount) : null,
        referenceComponentId: line.referenceComponentId || null,
        sortOrder: index,
      };
    });
};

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
          <button type="button" className="salary-btn-add-more-line" onClick={onAddRemaining}>
            <Plus size={15} /> Fill remaining with earning
          </button>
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
              </strong>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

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

  const activateRequestId = useRef(0);
  const [activateFor, setActivateFor] = useState<SalaryTemplate | null>(null);
  const [activateSampleCtc, setActivateSampleCtc] = useState(DEFAULT_SAMPLE_CTC);
  const [activateLines, setActivateLines] = useState<FormTemplateLine[]>([]);
  const [activateLoading, setActivateLoading] = useState(false);
  const [activateBusy, setActivateBusy] = useState(false);

  const [componentSearch, setComponentSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");

  const loadId = useRef(0);

  const filteredComponents = useMemo(() => {
    if (!components) return [];
    return components.filter((c) => {
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (!componentSearch.trim()) return true;
      const q = componentSearch.toLowerCase().trim();
      return (
        c.name.toLowerCase().includes(q) ||
        (c.code && c.code.toLowerCase().includes(q)) ||
        COMPONENT_TYPE_LABEL[c.componentType].toLowerCase().includes(q) ||
        METHOD_LABEL[c.calculationMethod].toLowerCase().includes(q)
      );
    });
  }, [components, componentSearch, statusFilter]);

  const [templateSearch, setTemplateSearch] = useState("");

  const filteredTemplates = useMemo(() => {
    if (!templates) return [];
    if (!templateSearch.trim()) return templates;
    const q = templateSearch.toLowerCase().trim();
    return templates.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        (t.description && t.description.toLowerCase().includes(q)) ||
        t.currency.toLowerCase().includes(q) ||
        t.status.toLowerCase().includes(q),
    );
  }, [templates, templateSearch]);

  const [assignmentSearch, setAssignmentSearch] = useState("");

  const filteredCompensations = useMemo(() => {
    if (!compensations) return [];
    if (!assignmentSearch.trim()) return compensations;
    const q = assignmentSearch.toLowerCase().trim();
    return compensations.filter(
      (c) =>
        (c.employee?.name && c.employee.name.toLowerCase().includes(q)) ||
        (c.employee?.email && c.employee.email.toLowerCase().includes(q)) ||
        (c.templateName && c.templateName.toLowerCase().includes(q)) ||
        (c.membershipId && c.membershipId.toLowerCase().includes(q)) ||
        (c.status && c.status.toLowerCase().includes(q)) ||
        (c.currency && c.currency.toLowerCase().includes(q)),
    );
  }, [compensations, assignmentSearch]);

  const activeComponents = useMemo(
    () => (components ?? []).filter((c) => c.status === "active"),
    [components],
  );
  const activeTemplates = useMemo(
    () => (templates ?? []).filter((t) => t.status === "active"),
    [templates],
  );

  const componentMap = useMemo(() => {
    const map = new Map<string, SalaryComponent>();
    for (const c of components ?? []) {
      map.set(c.id, c);
    }
    return map;
  }, [components]);

  const countryList = useCountryCatalog();

  const currencyOptions = useMemo(
    () =>
      currencySelectOptions([
        ...countryList.map((country) => country.currencyCode),
        ...(templateForm.currency ? [templateForm.currency] : []),
      ]),
    [countryList, templateForm.currency],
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

  const groupedComponents = useMemo(() => {
    const groups: Array<{
      type: ComponentType;
      label: string;
      items: SalaryComponent[];
      badgeClass: string;
    }> = [
      {
        type: "earning",
        label: "Earnings",
        items: filteredComponents.filter((c) => c.componentType === "earning"),
        badgeClass: "is-earning",
      },
      {
        type: "deduction",
        label: "Deductions",
        items: filteredComponents.filter((c) => c.componentType === "deduction"),
        badgeClass: "is-deduction",
      },
    ];

    const contributions = filteredComponents.filter(
      (c) => c.componentType === "employer_contribution",
    );
    if (contributions.length > 0) {
      groups.push({
        type: "employer_contribution",
        label: "Employer Contributions",
        items: contributions,
        badgeClass: "is-contribution",
      });
    }

    return groups;
  }, [filteredComponents]);

  const getComponentFormula = (c: SalaryComponent) => {
    switch (c.calculationMethod) {
      case "percent_of_ctc":
        return c.defaultPercent ? `${c.defaultPercent}% of CTC` : "% of CTC";
      case "percent_of_component":
        return c.defaultPercent ? `${c.defaultPercent}% of component` : "% of component";
      case "fixed":
        return c.defaultAmount ? `Fixed (${money(c.defaultAmount)})` : "Fixed amount";
      case "remaining_of_ctc":
        return "Remaining of CTC (balancing)";
      default:
        return METHOD_LABEL[c.calculationMethod] || c.calculationMethod;
    }
  };

  const getTemplateLineFormula = (
    line: {
      calculationMethod: CalcMethod;
      percent?: string | null;
      amount?: string | null;
      referenceComponentId?: string | null;
    },
    currency?: string,
  ) => {
    switch (line.calculationMethod) {
      case "percent_of_ctc":
        return line.percent ? `${line.percent}% of CTC` : "% of CTC";
      case "percent_of_component": {
        const ref = line.referenceComponentId ? componentMap.get(line.referenceComponentId) : null;
        return line.percent
          ? `${line.percent}% of ${ref?.name || "base"}`
          : `% of ${ref?.name || "base"}`;
      }
      case "fixed": {
        const symbol = currency ? getCurrencySymbol(currency) : "";
        const formatted = money(line.amount);
        return line.amount ? `Fixed: ${symbol ? `${symbol} ` : ""}${formatted}` : "Fixed amount";
      }
      case "remaining_of_ctc":
        return "Remaining of CTC (balancing)";
      default:
        return METHOD_LABEL[line.calculationMethod] || line.calculationMethod;
    }
  };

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
        <div className="salary-stat-card">
          <div className="salary-stat-icon is-primary">
            <Wallet size={20} aria-hidden />
          </div>
          <div className="salary-stat-content">
            <span className="salary-stat-val">{components.length}</span>
            <span className="salary-stat-label">Total Components</span>
            <span className="salary-stat-sub">{activeComponents.length} active</span>
          </div>
        </div>

        <div className="salary-stat-card">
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
        </div>

        <div className="salary-stat-card">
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
        </div>

        <div className="salary-stat-card">
          <div className="salary-stat-icon is-info">
            <Layers size={20} aria-hidden />
          </div>
          <div className="salary-stat-content">
            <span className="salary-stat-val">{activeTemplates.length}</span>
            <span className="salary-stat-label">Active Structures</span>
            <span className="salary-stat-sub">{templates.length} total templates</span>
          </div>
        </div>
      </div>

      <div className="salary-tabs-bar" role="tablist">
        <button
          type="button"
          className={`salary-tab-pill ${tab === "components" ? "is-active" : ""}`}
          onClick={() => setTab("components")}
        >
          <Wallet size={14} aria-hidden />
          <span>Components ({components.length})</span>
        </button>
        <button
          type="button"
          className={`salary-tab-pill ${tab === "templates" ? "is-active" : ""}`}
          onClick={() => setTab("templates")}
        >
          <Layers size={14} aria-hidden />
          <span>Templates ({templates.length})</span>
        </button>
        <button
          type="button"
          className={`salary-tab-pill ${tab === "assignments" ? "is-active" : ""}`}
          onClick={() => setTab("assignments")}
        >
          <UserRoundPlus size={14} aria-hidden />
          <span>Employee CTC ({compensations.length})</span>
        </button>
      </div>

      {tab === "components" ? (
        <section className="salary-main-card">
          <div className="salary-card-header">
            <div className="salary-card-title-group">
              <h2>Salary Components</h2>
              <p className="salary-card-meta">
                {filteredComponents.length} component{filteredComponents.length === 1 ? "" : "s"}
              </p>
            </div>
            <div className="salary-card-actions">
              <div className="salary-search-box">
                <Search size={15} className="salary-search-icon" aria-hidden />
                <input
                  type="text"
                  placeholder="Search components..."
                  value={componentSearch}
                  onChange={(e) => setComponentSearch(e.target.value)}
                />
              </div>
              <div className="salary-filter-select-wrap">
                <Filter size={14} aria-hidden />
                <select
                  className="salary-filter-select"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as "all" | "active" | "inactive")}
                  aria-label="Filter components by status"
                >
                  <option value="all">All Status</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
              {canComponents ? (
                <button type="button" className="salary-btn-add" onClick={openCreateComponent}>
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
                  Create the building blocks for your templates — Basic, HRA, PF, and similar items.
                </p>
              </div>
              {canComponents ? (
                <Button type="button" onClick={openCreateComponent}>
                  <Plus size={16} /> Add component
                </Button>
              ) : null}
            </div>
          ) : filteredComponents.length === 0 ? (
            <div className="salary-table-empty">
              <p>No components match your search or filter.</p>
            </div>
          ) : (
            <div className="salary-groups-wrap">
              {groupedComponents
                .filter((g) => g.items.length > 0)
                .map((group) => (
                  <div key={group.type} className="salary-group-section">
                    <div className="salary-group-header">
                      <div className="salary-group-header-left">
                        <span>{group.label}</span>
                        <span className={`salary-group-badge ${group.badgeClass}`}>
                          {group.items.length}{" "}
                          {group.items.length === 1 ? "component" : "components"}
                        </span>
                      </div>
                    </div>
                    <div className="salary-table-wrap">
                      <table className="salary-table">
                        <thead>
                          <tr>
                            <th style={{ width: "22%" }}>Name</th>
                            <th style={{ width: "12%" }}>Code</th>
                            <th style={{ width: "24%" }}>Calculation Rule / Formula</th>
                            <th style={{ width: "10%" }}>Taxable</th>
                            <th style={{ width: "14%" }}>Status</th>
                            <th style={{ width: "18%" }}>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {group.items.map((row) => (
                            <tr key={row.id}>
                              <td className="salary-td-name">{row.name}</td>
                              <td className="salary-td-code">{row.code || "—"}</td>
                              <td>
                                <span className="salary-formula-chip">
                                  {getComponentFormula(row)}
                                </span>
                              </td>
                              <td className="salary-td-taxable">{row.taxable ? "Yes" : "No"}</td>
                              <td>
                                <span
                                  className={`salary-status-badge ${row.status === "active" ? "is-active" : "is-inactive"}`}
                                >
                                  <span className="salary-status-dot" />
                                  {row.status.toUpperCase()}
                                </span>
                              </td>
                              <td className="salary-td-actions">
                                {canComponents ? (
                                  <div className="salary-actions-wrap">
                                    <button
                                      type="button"
                                      className="salary-action-edit"
                                      onClick={() => openEditComponent(row)}
                                    >
                                      <Pencil size={14} /> Edit
                                    </button>
                                    <span className="salary-action-divider">|</span>
                                    <button
                                      type="button"
                                      className={`salary-action-deactivate ${row.status === "active" ? "is-deactivate" : "is-activate"}`}
                                      onClick={() => void toggleComponentStatus(row)}
                                    >
                                      {row.status === "active" ? (
                                        <>
                                          <Ban size={14} /> Deactivate
                                        </>
                                      ) : (
                                        <>
                                          <Check size={14} /> Activate
                                        </>
                                      )}
                                    </button>
                                  </div>
                                ) : null}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
            </div>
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
              <div className="salary-search-box">
                <Search size={15} className="salary-search-icon" aria-hidden />
                <input
                  type="text"
                  placeholder="Search templates..."
                  value={templateSearch}
                  onChange={(e) => setTemplateSearch(e.target.value)}
                />
              </div>
              {canTemplates ? (
                <button type="button" className="salary-btn-add" onClick={openCreateTemplate}>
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
          ) : filteredTemplates.length === 0 ? (
            <div className="salary-table-empty">
              <p>No templates match your search.</p>
            </div>
          ) : (
            <div className="salary-table-wrap">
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
                  {filteredTemplates.map((row) => (
                    <tr key={row.id}>
                      <td className="salary-td-name">
                        <div className="salary-td-template-name">
                          <span className="salary-template-title">{row.name}</span>
                          <span className="salary-template-desc">
                            {row.description || "No description"}
                          </span>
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
                          <div className="salary-actions-wrap">
                            <button
                              type="button"
                              className="salary-action-edit"
                              onClick={() => void openEditTemplate(row)}
                            >
                              <Pencil size={14} /> Edit
                            </button>
                            <span className="salary-action-divider">|</span>
                            {row.status !== "active" ? (
                              <button
                                type="button"
                                className="salary-action-deactivate is-activate"
                                onClick={() => openActivate(row)}
                              >
                                <Check size={14} /> Activate
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="salary-action-deactivate"
                                onClick={() => void deactivateTemplate(row)}
                              >
                                <Ban size={14} /> Deactivate
                              </button>
                            )}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {tab === "assignments" ? (
        <section className="salary-main-card">
          <div className="salary-card-header">
            <div className="salary-card-title-group">
              <h2>Employee CTC Assignments</h2>
              <p className="salary-card-meta">
                {filteredCompensations.length} assignment{filteredCompensations.length === 1 ? "" : "s"}
              </p>
            </div>
            <div className="salary-card-actions">
              <div className="salary-search-box">
                <Search size={15} className="salary-search-icon" aria-hidden />
                <input
                  type="text"
                  placeholder="Search employee or template..."
                  value={assignmentSearch}
                  onChange={(e) => setAssignmentSearch(e.target.value)}
                />
              </div>
              {canAssign ? (
                <button
                  type="button"
                  className="salary-btn-add"
                  onClick={() => void openAssign()}
                >
                  <Plus size={16} /> Assign / revise CTC
                </button>
              ) : null}
            </div>
          </div>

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
          ) : filteredCompensations.length === 0 ? (
            <div className="salary-table-empty">
              <p>No employee CTC assignments match your search.</p>
            </div>
          ) : (
            <div className="salary-table-wrap">
              <table className="salary-table">
                <thead>
                  <tr>
                    <th style={{ width: "28%" }}>Employee</th>
                    <th style={{ width: "18%" }}>Template</th>
                    <th style={{ width: "24%" }}>Annual CTC</th>
                    <th style={{ width: "14%" }}>Effective From</th>
                    <th style={{ width: "10%" }}>Status</th>
                    <th style={{ width: "16%" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCompensations.map((row) => (
                    <tr key={row.id}>
                      <td className="salary-td-name">
                        <div className="salary-emp-cell">
                          <PersonAvatar
                            firstName={row.employee?.name}
                            email={row.employee?.email || undefined}
                            size="sm"
                          />
                          <div className="salary-emp-meta">
                            <span className="salary-emp-name">
                              {row.employee?.name || row.employee?.email || row.membershipId}
                            </span>
                            {row.employee?.name && row.employee?.email ? (
                              <span className="salary-emp-email">{row.employee.email}</span>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className="salary-template-badge">
                          <Layers size={13} aria-hidden />
                          {row.templateName}
                        </span>
                      </td>
                      <td>
                        <div className="salary-ctc-display">
                          <span className="salary-ctc-main">
                            {row.currency} {money(row.annualCtc)}
                            <span className="salary-ctc-freq"> / yr</span>
                          </span>
                          {monthlyFromAnnual(row.annualCtc) !== null ? (
                            <span className="salary-ctc-sub">
                              ≈ {row.currency} {money(monthlyFromAnnual(row.annualCtc))} / mo
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <span className="salary-date-badge">{row.effectiveFrom}</span>
                      </td>
                      <td>
                        <span
                          className={`salary-status-badge ${
                            row.status === "current" ? "is-active" : "is-inactive"
                          }`}
                        >
                          <span className="salary-status-dot" />
                          {row.status.toUpperCase()}
                        </span>
                      </td>
                      <td className="salary-td-actions">
                        <div className="salary-actions-wrap">
                          <button
                            type="button"
                            className="salary-action-history-btn"
                            onClick={() => void openHistory(row)}
                            title="View compensation history"
                          >
                            <History size={14} /> History
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {componentModal ? (
        <div className="salary-modal-overlay" role="presentation">
          <div className="salary-modal-dialog" role="dialog" aria-modal="true">
            <div className="salary-modal-header">
              <div>
                <h2>{componentModal === "create" ? "Add component" : "Edit component"}</h2>
                <p className="salary-modal-subtitle">
                  {componentModal === "create"
                    ? "Create a new salary component to use in templates."
                    : "Update the salary component details."}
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
              <div className="salary-form-group">
                <label className="salary-form-label" htmlFor="comp-name">
                  <span>Name</span>
                  <span className="salary-required-star">*</span>
                </label>
                <input
                  id="comp-name"
                  type="text"
                  className="salary-form-input"
                  placeholder="Enter component name"
                  value={componentForm.name}
                  onChange={(e) => setComponentForm((f) => ({ ...f, name: e.target.value }))}
                  required
                />
              </div>

              <div className="salary-form-group">
                <label className="salary-form-label" htmlFor="comp-code">
                  <span>Code</span>
                </label>
                <input
                  id="comp-code"
                  type="text"
                  className="salary-form-input"
                  placeholder="Enter unique code (e.g. HRA, BAS001)"
                  value={componentForm.code}
                  onChange={(e) => setComponentForm((f) => ({ ...f, code: e.target.value }))}
                />
              </div>

              <div className="salary-form-group">
                <label className="salary-form-label" htmlFor="comp-type">
                  <span>Type</span>
                  <span className="salary-required-star">*</span>
                </label>
                <div className="salary-select-wrap">
                  <select
                    id="comp-type"
                    className="salary-form-select"
                    value={componentForm.componentType}
                    onChange={(e) =>
                      setComponentForm((f) => ({
                        ...f,
                        componentType: e.target.value as ComponentType,
                      }))
                    }
                  >
                    {Object.entries(COMPONENT_TYPE_LABEL).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={16} className="salary-select-chevron" />
                </div>
              </div>

              <div className="salary-form-group">
                <label className="salary-form-label" htmlFor="comp-method">
                  <span>Default method</span>
                  <span className="salary-required-star">*</span>
                </label>
                <div className="salary-select-wrap">
                  <select
                    id="comp-method"
                    className="salary-form-select"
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
                  <ChevronDown size={16} className="salary-select-chevron" />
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
                  <span className="salary-toggle-desc">Mark if this component is taxable.</span>
                </div>
              </div>

              <div className="salary-modal-actions">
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

      {templateModal ? (
        <div className="salary-modal-overlay" role="presentation">
          <div
            className="salary-modal-dialog salary-template-dialog"
            role="dialog"
            aria-modal="true"
          >
            <div className="salary-modal-header">
              <div>
                <h2>{templateModal === "create" ? "Add template" : "Edit template"}</h2>
                <p className="salary-modal-subtitle">
                  {templateModal === "create"
                    ? "Create a new salary template by adding components."
                    : "Update the template details and components."}
                </p>
              </div>
              <button
                type="button"
                className="salary-modal-close"
                onClick={() => setTemplateModal(null)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <form className="salary-modal-form" onSubmit={(e) => void saveTemplate(e)}>
              <div className="salary-form-group">
                <label className="salary-form-label" htmlFor="template-name">
                  <span>Name</span>
                  <span className="salary-required-star">*</span>
                </label>
                <div className="salary-input-with-icon">
                  <FileText size={16} className="salary-field-icon" aria-hidden />
                  <input
                    id="template-name"
                    type="text"
                    className="salary-form-input salary-input-prefixed"
                    placeholder="Enter template name"
                    value={templateForm.name}
                    onChange={(e) => setTemplateForm((f) => ({ ...f, name: e.target.value }))}
                    required
                  />
                </div>
              </div>

              <div className="salary-form-group">
                <label className="salary-form-label" htmlFor="template-currency">
                  <span>Currency</span>
                  <span className="salary-required-star">*</span>
                </label>
                <div className="salary-select-wrap">
                  <span className="salary-currency-symbol">
                    {getCurrencySymbol(templateForm.currency)}
                  </span>
                  <select
                    id="template-currency"
                    className="salary-form-select salary-select-prefixed"
                    value={templateForm.currency}
                    onChange={(e) =>
                      setTemplateForm((f) => ({ ...f, currency: e.target.value.toUpperCase() }))
                    }
                    required
                  >
                    {currencyOptions.map((curr) => (
                      <option key={curr.value} value={curr.value}>
                        {curr.label} ({curr.value})
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={16} className="salary-select-chevron" />
                </div>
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

              {templateModal !== "create" && templateModal.status === "active" ? (
                <p className="hint salary-active-note">
                  This template is active — saving re-checks allocation against the sample CTC.
                </p>
              ) : null}

              <div className="salary-template-items-section">
                <div className="salary-items-header">
                  <span className="salary-form-label">Salary items</span>
                  <p className="salary-items-subtitle">
                    Each item is a component plus how it is calculated (for example Basic = 50% of
                    CTC).
                  </p>
                </div>

                {templateForm.lines.length === 0 ? (
                  <button
                    type="button"
                    className="salary-dashed-box"
                    disabled={!activeComponents.length}
                    onClick={() => {
                      if (activeComponents.length) {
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
                        }));
                      }
                    }}
                  >
                    <div className="salary-add-circle-btn">
                      <Plus size={18} />
                    </div>
                    <span className="salary-dashed-title">Add component</span>
                    <span className="salary-dashed-desc">
                      {activeComponents.length === 0
                        ? "No active components available. Please create and activate components first."
                        : "No items yet. Add Basic, HRA, and the rest of your structure here."}
                    </span>
                  </button>
                ) : (
                  <div className="salary-template-lines-wrap">
                    {templateForm.lines.map((line, index) => (
                      <div key={index} className="salary-template-line-card">
                        <div className="salary-line-card-fields">
                          <div className="salary-form-group">
                            <label
                              className="salary-form-label"
                              htmlFor={`line-${index}-component`}
                            >
                              <span>Component</span>
                              <span className="salary-required-star">*</span>
                            </label>
                            <div className="salary-select-wrap">
                              <select
                                id={`line-${index}-component`}
                                className="salary-form-select"
                                value={line.componentId}
                                onChange={(e) =>
                                  setTemplateForm((f) => {
                                    const lines = [...f.lines];
                                    const comp = activeComponents.find(
                                      (c) => c.id === e.target.value,
                                    );
                                    lines[index] = {
                                      ...lines[index]!,
                                      componentId: e.target.value,
                                      componentName: comp?.name,
                                      componentType: comp?.componentType,
                                      componentStatus: comp?.status,
                                    };
                                    return { ...f, lines };
                                  })
                                }
                                required
                              >
                                <option value="">Select…</option>
                                {activeComponents.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                              <ChevronDown size={16} className="salary-select-chevron" />
                            </div>
                          </div>

                          <div className="salary-form-group">
                            <label className="salary-form-label" htmlFor={`line-${index}-method`}>
                              <span>How it is calculated</span>
                              <span className="salary-required-star">*</span>
                            </label>
                            <div className="salary-select-wrap">
                              <select
                                id={`line-${index}-method`}
                                className="salary-form-select"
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
                              >
                                {Object.entries(METHOD_LABEL).map(([value, label]) => (
                                  <option key={value} value={value}>
                                    {label}
                                  </option>
                                ))}
                              </select>
                              <ChevronDown size={16} className="salary-select-chevron" />
                            </div>
                          </div>

                          {line.calculationMethod === "fixed" ? (
                            <div className="salary-form-group">
                              <label className="salary-form-label" htmlFor={`line-${index}-amount`}>
                                <span>Amount</span>
                                <span className="salary-required-star">*</span>
                              </label>
                              <input
                                id={`line-${index}-amount`}
                                type="number"
                                min={0}
                                step="0.01"
                                className="salary-form-input"
                                value={line.amount}
                                onChange={(e) =>
                                  setTemplateForm((f) => {
                                    const lines = [...f.lines];
                                    lines[index] = { ...lines[index]!, amount: e.target.value };
                                    return { ...f, lines };
                                  })
                                }
                                required
                              />
                            </div>
                          ) : null}

                          {line.calculationMethod === "percent_of_ctc" ||
                          line.calculationMethod === "percent_of_component" ? (
                            <div className="salary-form-group">
                              <label
                                className="salary-form-label"
                                htmlFor={`line-${index}-percent`}
                              >
                                <span>Percent</span>
                                <span className="salary-required-star">*</span>
                              </label>
                              <input
                                id={`line-${index}-percent`}
                                type="number"
                                min={0}
                                max={100}
                                step="0.01"
                                className="salary-form-input"
                                value={line.percent}
                                onChange={(e) =>
                                  setTemplateForm((f) => {
                                    const lines = [...f.lines];
                                    lines[index] = { ...lines[index]!, percent: e.target.value };
                                    return { ...f, lines };
                                  })
                                }
                                required
                              />
                            </div>
                          ) : null}

                          {line.calculationMethod === "percent_of_component" ? (
                            <div className="salary-form-group">
                              <label className="salary-form-label" htmlFor={`line-${index}-ref`}>
                                <span>Based on which component</span>
                                <span className="salary-required-star">*</span>
                              </label>
                              <div className="salary-select-wrap">
                                <select
                                  id={`line-${index}-ref`}
                                  className="salary-form-select"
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
                                >
                                  <option value="">Select…</option>
                                  {activeComponents.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                                <ChevronDown size={16} className="salary-select-chevron" />
                              </div>
                            </div>
                          ) : null}

                          {line.calculationMethod === "remaining_of_ctc" ? (
                            <div className="salary-form-group" style={{ alignSelf: "flex-end" }}>
                              <span className="salary-item-remaining">Auto leftover</span>
                            </div>
                          ) : null}

                          {annualByLineIndex.has(index) ? (
                            <div className="salary-form-group" style={{ alignSelf: "flex-end" }}>
                              <div
                                className="ctc-line-annual"
                                title="Annual amount under sample CTC"
                              >
                                <strong>
                                  {templateForm.currency} {money(annualByLineIndex.get(index))}
                                </strong>
                                <span className="hint"> / yr</span>
                              </div>
                            </div>
                          ) : null}

                          <div className="salary-form-group" style={{ alignSelf: "flex-end" }}>
                            <span className="salary-formula-chip" title="Calculated formula">
                              {getTemplateLineFormula(line, templateForm.currency)}
                            </span>
                          </div>
                        </div>

                        <button
                          type="button"
                          className="salary-line-trash-btn"
                          title="Remove line"
                          aria-label="Remove line"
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
                    ))}

                    <button
                      type="button"
                      className="salary-btn-add-more-line"
                      onClick={() => {
                        if (activeComponents.length) {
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
                          }));
                        }
                      }}
                      disabled={!activeComponents.length}
                    >
                      <Plus size={15} /> Add component
                    </button>
                  </div>
                )}
              </div>

              <div className="salary-modal-actions">
                <button
                  type="button"
                  className="salary-modal-cancel-btn"
                  onClick={() => setTemplateModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="salary-modal-save-btn"
                  disabled={
                    templateBusy || !templateForm.name.trim() || templateForm.lines.length === 0
                  }
                >
                  {templateBusy
                    ? "Saving…"
                    : templateModal === "create"
                      ? "Create template"
                      : "Save template"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {assignOpen ? (
        <div className="salary-modal-overlay" role="presentation">
          <div
            className="salary-modal-dialog salary-assign-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="assign-modal-title"
          >
            <div className="salary-modal-header">
              <div>
                <h2 id="assign-modal-title" className="salary-modal-title">
                  Assign / Revise Compensation
                </h2>
                <p className="salary-modal-subtitle">
                  Assign an active salary structure template and set the annual CTC for an employee.
                </p>
              </div>
              <button
                type="button"
                className="salary-modal-close"
                onClick={() => setAssignOpen(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <form
              className="salary-modal-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (preview) {
                  void confirmAssign();
                } else {
                  void runPreview();
                }
              }}
            >
              <div className="salary-form-group">
                <label className="salary-form-label" htmlFor="assign-employee">
                  <span>Employee</span>
                  <span className="salary-required-star">*</span>
                </label>
                <div className="salary-select-wrap">
                  <select
                    id="assign-employee"
                    className="salary-form-select"
                    value={assignForm.membershipId}
                    onChange={(e) => {
                      setAssignForm((f) => ({ ...f, membershipId: e.target.value }));
                      setPreview(null);
                    }}
                    required
                  >
                    <option value="">Select an employee…</option>
                    {employees.map((emp) => (
                      <option key={emp.membershipId} value={emp.membershipId}>
                        {emp.name}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={16} className="salary-select-chevron" />
                </div>
              </div>

              <div className="salary-form-group">
                <label className="salary-form-label" htmlFor="assign-template">
                  <span>Salary Template</span>
                  <span className="salary-required-star">*</span>
                </label>
                <div className="salary-select-wrap">
                  <select
                    id="assign-template"
                    className="salary-form-select"
                    value={assignForm.templateId}
                    onChange={(e) => {
                      setAssignForm((f) => ({ ...f, templateId: e.target.value }));
                      setPreview(null);
                    }}
                    required
                  >
                    <option value="">Select a template…</option>
                    {activeTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.currency})
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={16} className="salary-select-chevron" />
                </div>
              </div>

              <div className="salary-form-group">
                <label className="salary-form-label" htmlFor="assign-annual-ctc">
                  <span>Annual CTC</span>
                  <span className="salary-required-star">*</span>
                </label>
                <input
                  id="assign-annual-ctc"
                  type="number"
                  min={1}
                  step="0.01"
                  className="salary-form-input"
                  placeholder="e.g. 600000"
                  value={assignForm.annualCtc}
                  onChange={(e) => {
                    setAssignForm((f) => ({ ...f, annualCtc: e.target.value }));
                    setPreview(null);
                  }}
                  required
                />
                {monthlyFromAnnual(assignForm.annualCtc) !== null ? (
                  <div className="salary-calc-helper">
                    <span className="salary-calc-label">Monthly Equivalent:</span>
                    <strong>≈ {money(monthlyFromAnnual(assignForm.annualCtc))} / Month</strong>
                    <span className="salary-calc-note">(annual CTC is stored)</span>
                  </div>
                ) : null}
              </div>

              <div className="salary-form-group">
                <label className="salary-form-label" htmlFor="assign-effective-date">
                  <span>Effective From</span>
                  <span className="salary-required-star">*</span>
                </label>
                <input
                  id="assign-effective-date"
                  type="date"
                  className="salary-form-input"
                  value={assignForm.effectiveFrom}
                  onChange={(e) => {
                    setAssignForm((f) => ({ ...f, effectiveFrom: e.target.value }));
                    setPreview(null);
                  }}
                  required
                />
              </div>

              <div className="salary-form-group">
                <label className="salary-form-label" htmlFor="assign-reason">
                  <span>Reason</span>
                  <span className="salary-optional-tag">(Optional)</span>
                </label>
                <input
                  id="assign-reason"
                  type="text"
                  className="salary-form-input"
                  placeholder="e.g. Annual appraisal, promotion, revised package"
                  value={assignForm.changeReason}
                  onChange={(e) => setAssignForm((f) => ({ ...f, changeReason: e.target.value }))}
                />
              </div>

              {preview ? (
                <div className="salary-preview-section">
                  <div className="salary-preview-head">
                    <span className="salary-preview-title">Compensation Breakdown Preview</span>
                    <span className="salary-preview-badge">
                      {preview.length} component{preview.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  <div className="salary-table-wrap salary-preview-table-wrap">
                    <table className="salary-table salary-preview-table">
                      <thead>
                        <tr>
                          <th>Component</th>
                          <th>Type</th>
                          <th style={{ textAlign: "right" }}>Annual Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {preview.map((line, i) => (
                          <tr key={i}>
                            <td className="salary-td-name">{line.componentName}</td>
                            <td>
                              <span className={`salary-comp-type-pill ${line.componentType}`}>
                                {COMPONENT_TYPE_LABEL[line.componentType as ComponentType] ||
                                  line.componentType}
                              </span>
                            </td>
                            <td style={{ textAlign: "right", fontWeight: 600 }}>
                              {money(line.annualAmount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}

              <div className="salary-modal-actions">
                <button
                  type="button"
                  className="salary-modal-cancel-btn"
                  onClick={() => setAssignOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="salary-modal-secondary-btn"
                  disabled={
                    assignBusy ||
                    !assignForm.membershipId ||
                    !assignForm.templateId ||
                    !assignForm.annualCtc
                  }
                  onClick={() => void runPreview()}
                >
                  {assignBusy && !preview ? "Calculating..." : "Preview"}
                </button>
                <button
                  type="button"
                  className="salary-modal-save-btn"
                  disabled={assignBusy || !preview}
                  onClick={() => void confirmAssign()}
                >
                  {assignBusy && preview ? "Saving..." : "Confirm"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {historyFor ? (
        <div className="salary-modal-overlay" role="presentation">
          <div
            className="salary-modal-dialog salary-history-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="history-modal-title"
          >
            <div className="salary-modal-header">
              <div>
                <h2 id="history-modal-title" className="salary-modal-title">
                  Compensation History
                </h2>
                <p className="salary-modal-subtitle">
                  Timeline of revisions for{" "}
                  <strong style={{ color: "var(--text)" }}>
                    {historyFor.employee?.name || historyFor.employee?.email || historyFor.membershipId}
                  </strong>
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
              <div style={{ padding: "2.5rem 1rem", display: "grid", placeItems: "center" }}>
                <LoadingMark />
              </div>
            ) : history.length === 0 ? (
              <div className="salary-table-empty">
                <p>No compensation history records found.</p>
              </div>
            ) : (
              <div className="salary-table-wrap salary-history-table-wrap">
                <table className="salary-table salary-history-table">
                  <thead>
                    <tr>
                      <th style={{ width: "16%" }}>Status</th>
                      <th style={{ width: "36%" }}>CTC</th>
                      <th style={{ width: "18%" }}>From</th>
                      <th style={{ width: "16%" }}>To</th>
                      <th style={{ width: "14%" }}>Template</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <span
                            className={`salary-status-badge ${
                              row.status === "current" ? "is-active" : "is-inactive"
                            }`}
                          >
                            <span className="salary-status-dot" />
                            {row.status.toUpperCase()}
                          </span>
                        </td>
                        <td>
                          <div className="salary-ctc-display">
                            <span className="salary-ctc-main">
                              {row.currency} {money(row.annualCtc)}
                              <span className="salary-ctc-freq"> / yr</span>
                            </span>
                            {monthlyFromAnnual(row.annualCtc) !== null ? (
                              <span className="salary-ctc-sub">
                                ≈ {row.currency} {money(monthlyFromAnnual(row.annualCtc))} / mo
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td>
                          <span className="salary-date-badge">{row.effectiveFrom}</span>
                        </td>
                        <td>
                          <span className="salary-date-badge">
                            {row.effectiveTo ? row.effectiveTo : "—"}
                          </span>
                        </td>
                        <td>
                          <span className="salary-template-badge">
                            <Layers size={13} aria-hidden />
                            {row.templateName}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="salary-modal-actions" style={{ marginTop: "1.25rem" }}>
              <button
                type="button"
                className="salary-modal-secondary-btn"
                onClick={() => setHistoryFor(null)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {activateFor ? (
        <div className="salary-modal-overlay" role="presentation">
          <div
            className="salary-modal-dialog salary-template-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="activate-template-title"
          >
            <div className="salary-modal-header">
              <div>
                <h2 id="activate-template-title" className="salary-modal-title">
                  Activate {activateFor.name}
                </h2>
                <p className="salary-modal-subtitle">
                  Sample CTC checks the rules — it is not a salary limit. Activation needs earnings
                  + employer contributions to equal the sample.
                </p>
              </div>
              <button
                type="button"
                className="salary-modal-close"
                onClick={closeActivate}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="salary-modal-form" style={{ marginTop: "0.5rem" }}>
              <CtcAllocationPanel
                currency={activateFor.currency}
                sampleCtc={activateSampleCtc}
                onSampleCtcChange={setActivateSampleCtc}
                preview={activatePreview}
                loading={activateLoading}
              />

              <div className="salary-modal-actions">
                <button type="button" className="salary-modal-cancel-btn" onClick={closeActivate}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="salary-modal-save-btn"
                  disabled={
                    activateBusy ||
                    activateLoading ||
                    !activatePreview.ok ||
                    activatePreview.status !== "balanced"
                  }
                  onClick={() => void confirmActivate()}
                >
                  {activateBusy ? "Activating…" : "Activate"}
                </button>
              </div>
            </div>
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
                    Standard&quot;. Activate the template when it is ready to use.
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
                    Choose the person, pick the template, enter their annual CTC, and set when it
                    starts. Preview the breakup, then confirm.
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

function Callout({ message }: { message: string }) {
  return <p className="muted">{message}</p>;
}
