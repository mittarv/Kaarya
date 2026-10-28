import {
  Check,
  GripVertical,
  CheckCircle2,
  ChevronDown,
  Clock,
  Edit2,
  Info,
  ListChecks,
  Lock,
  LogIn,
  Plus,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  UserMinus,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { formatDmy } from "../lib/dates";
import { useAppSnackbar } from "../lib/app-snackbar";
import Select from "../ui/Select";
import type {
  EmployeeType,
  ExitCase,
  ExitCaseStatus,
  ExitClearanceItem,
  ExitClearanceTemplate,
  ExitClearanceTemplateItem,
  ExitFieldAppliesTo,
  ExitFieldDefinition,
  ExitFieldType,
  ExitFieldVisibility,
  ExitNoticePolicy,
  ExitSettlementCase,
  PeopleDirectory,
  PersonSummary,
} from "../lib/types";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import TypingLoader from "../ui/TypingLoader";

type Tab = "cases" | "offboarding" | "offboarded" | "fields" | "notice" | "clearance";
type PeopleExitRoster = "offboarding" | "offboarded";

const EXIT_STAGE_LABEL: Record<string, string> = {
  draft: "Draft",
  acknowledged: "Acknowledged",
  notice: "Notice Period",
  clearance: "Clearance",
  settlement: "Settlement",
  closed: "Closed",
};

const STAGES: Array<{ key: ExitCaseStatus; label: string }> = [
  { key: "draft", label: "Draft" },
  { key: "acknowledged", label: "Acknowledged" },
  { key: "notice", label: "Notice Period" },
  { key: "clearance", label: "Clearance" },
  { key: "settlement", label: "Settlement" },
  { key: "closed", label: "Closed" },
];

const stageIndex = (status: ExitCaseStatus) => STAGES.findIndex((s) => s.key === status);

const stageLabel = (status: string) =>
  STAGES.find((s) => s.key === status)?.label || status.replace(/_/g, " ");

const amountFieldValue = (raw: string) => {
  const cleaned = raw.replace(/[^\d.]/g, "");
  if (!cleaned) return "";
  const dot = cleaned.indexOf(".");
  const whole = (dot === -1 ? cleaned : cleaned.slice(0, dot)).replace(/^0+(?=\d)/, "");
  const fraction = dot === -1 ? "" : cleaned.slice(dot + 1).replace(/\./g, "");
  if (dot === -1) return whole;
  return `${whole || "0"}.${fraction}`;
};

const blockerItems = (message: string) => {
  const detail = message.includes(":") ? message.slice(message.indexOf(":") + 1) : message;
  const items = detail
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean);
  return items.length ? items : [message];
};

const exitEmployeeName = (c: ExitCase) => {
  if (c.employee?.name) return c.employee.name;
  const user = c.membership?.user;
  return (
    [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim() || user?.email || "Unknown"
  );
};

const exitEmployeeNumber = (c: ExitCase) =>
  c.employee?.employeeNumber || c.membership?.employeeNumber || "—";

const exitEmployeeEmail = (c: ExitCase) => c.employee?.email || c.membership?.user?.email || "";

const exitOwnerName = (c: ExitCase) => {
  if (c.initiatedBy?.name) return c.initiatedBy.name;
  const user = c.initiatedBy?.user;
  return [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim() || user?.email || "—";
};

const noticeSignature = (policy: ExitNoticePolicy) =>
  JSON.stringify({
    defaultNoticeDays: policy.defaultNoticeDays,
    rules: policy.rules
      .filter((rule) => rule.noticeDays !== policy.defaultNoticeDays)
      .map((rule) => ({
        employeeTypeId: rule.employeeTypeId,
        noticeDays: rule.noticeDays,
      }))
      .sort((a, b) => a.employeeTypeId.localeCompare(b.employeeTypeId)),
  });

const clearanceSignature = (items: ExitClearanceTemplateItem[]) =>
  JSON.stringify(
    items.map((item, index) => ({
      title: item.title.trim(),
      description: (item.description || "").trim(),
      required: Boolean(item.required),
      displayOrder: index,
    })),
  );

export default function OrgExitManagementPage({
  permissions,
  embedded = false,
  initialCaseId = null,
  openOffboard = false,
  initialOffboardMembershipId = null,
  initialPeopleRoster = null,
  onPeopleRosterChange,
  onOffboardHandled,
  onCaseClosed,
}: {
  permissions: string[];
  embedded?: boolean;
  initialCaseId?: string | null;
  openOffboard?: boolean;
  initialOffboardMembershipId?: string | null;
  initialPeopleRoster?: PeopleExitRoster | null;
  onPeopleRosterChange?: (roster: PeopleExitRoster | null) => void;
  onOffboardHandled?: () => void;
  onCaseClosed?: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canCreateOffboard = permissions.includes("exit.create_offboarding");
  const [tab, setTab] = useState<Tab>(() => initialPeopleRoster ?? "cases");
  const [loading, setLoading] = useState(true);

  // Cases Tab State
  const [cases, setCases] = useState<ExitCase[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCase, setSelectedCase] = useState<ExitCase | null>(null);
  const [_caseLoading, setCaseLoading] = useState(false);

  // People roster lists (offboarding / offboarded)
  const [rosterPeople, setRosterPeople] = useState<PeopleDirectory | null>(null);
  const [rosterPeopleFor, setRosterPeopleFor] = useState<PeopleExitRoster | null>(null);
  const [rosterLoading, setRosterLoading] = useState(false);
  const [rosterSearch, setRosterSearch] = useState("");
  const [debouncedRosterSearch, setDebouncedRosterSearch] = useState("");
  const [offboardingTotal, setOffboardingTotal] = useState(0);
  const [offboardedTotal, setOffboardedTotal] = useState(0);
  const [rosterCountsLoaded, setRosterCountsLoaded] = useState(false);

  // Advance stage modal & notes
  const [advanceModal, setAdvanceModal] = useState<{
    targetStatus: ExitCaseStatus;
    title: string;
    description: string;
  } | null>(null);
  const [advanceNote, setAdvanceNote] = useState("");
  const [advancing, setAdvancing] = useState(false);
  const [blockerAlert, setBlockerAlert] = useState<string[] | null>(null);

  // Initiate Offboarding Modal State
  const [offboardModalOpen, setOffboardModalOpen] = useState(false);
  const [people, setPeople] = useState<PersonSummary[]>([]);
  const [offboardMembershipId, setOffboardMembershipId] = useState("");
  const [offboardLastWorkingDay, setOffboardLastWorkingDay] = useState("");
  const [offboardNoticeApplicable, setOffboardNoticeApplicable] = useState(true);
  const [offboardFieldValues, setOffboardFieldValues] = useState<Record<string, unknown>>({});
  const [offboardFields, setOffboardFields] = useState<ExitFieldDefinition[]>([]);
  const [initiating, setInitiating] = useState(false);

  // Waive item modal state
  const [waiveItemModal, setWaiveItemModal] = useState<{ itemId: string; title: string } | null>(
    null,
  );
  const [waiveReason, setWaiveReason] = useState("");
  const [waiving, setWaiving] = useState(false);

  // Settlement Edit State
  const [settlementSeverance, setSettlementSeverance] = useState("0");
  const [settlementGratuity, setSettlementGratuity] = useState("0");
  const [settlementSalary, setSettlementSalary] = useState("0");
  const [settlementEncashment, setSettlementEncashment] = useState("0");
  const [settlementDeductions, setSettlementDeductions] = useState("0");
  const [settlementCurrency, setSettlementCurrency] = useState("INR");
  const [settlementNotes, setSettlementNotes] = useState("");
  const [settlementStatus, setSettlementStatus] = useState<"open" | "completed">("open");
  const [savingSettlement, setSavingSettlement] = useState(false);

  // Field Config Tab State
  const [fieldDefs, setFieldDefs] = useState<ExitFieldDefinition[]>([]);
  const [fieldModalOpen, setFieldModalOpen] = useState(false);
  const [editingFieldId, setEditingFieldId] = useState<string | null>(null);
  const [fieldKey, setFieldKey] = useState("");
  const [fieldLabel, setFieldLabel] = useState("");
  const [fieldType, setFieldType] = useState<ExitFieldType>("text");
  const [fieldAppliesTo, setFieldAppliesTo] = useState<ExitFieldAppliesTo>("both");
  const [fieldVisibility, setFieldVisibility] = useState<ExitFieldVisibility>("operations");
  const [fieldRequired, setFieldRequired] = useState(false);
  const [fieldOptionsText, setFieldOptionsText] = useState("");
  const [savingField, setSavingField] = useState(false);

  // Notice Policy Tab State
  const [noticePolicy, setNoticePolicy] = useState<ExitNoticePolicy>({
    defaultNoticeDays: 30,
    rules: [],
  });
  const [employeeTypes, setEmployeeTypes] = useState<EmployeeType[]>([]);
  const [savingNoticePolicy, setSavingNoticePolicy] = useState(false);
  const [noticeBaseline, setNoticeBaseline] = useState("");

  // Clearance Template Tab State
  const [clearanceTemplate, setClearanceTemplate] = useState<ExitClearanceTemplate | null>(null);
  const [templateItems, setTemplateItems] = useState<ExitClearanceTemplateItem[]>([]);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [clearanceBaseline, setClearanceBaseline] = useState("");
  const [editingClearanceIndex, setEditingClearanceIndex] = useState<number | null>(null);
  const [openFieldId, setOpenFieldId] = useState<string | null>(null);

  // Load Data
  const loadCases = useCallback(async () => {
    try {
      const res = await api<{ success: true; data: ExitCase[] }>("/api/org/exit/cases");
      setCases(res.data || []);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to load exit cases.");
    }
  }, [showError]);

  const loadCaseDetail = useCallback(
    async (id: string) => {
      setCaseLoading(true);
      try {
        const res = await api<{ success: true; data: ExitCase }>(`/api/org/exit/cases/${id}`);
        setSelectedCase(res.data);
        if (res.data.settlementCase?.amounts) {
          const am = res.data.settlementCase.amounts;
          setSettlementSeverance(String(am.severance ?? 0));
          setSettlementGratuity(String(am.gratuity ?? 0));
          setSettlementSalary(String(am.pendingSalary ?? 0));
          setSettlementEncashment(String(am.leaveEncashment ?? 0));
          setSettlementDeductions(String(am.deductions ?? 0));
          setSettlementCurrency(am.currency || "INR");
          setSettlementNotes(res.data.settlementCase.notes || "");
          setSettlementStatus(res.data.settlementCase.status || "open");
        } else if (res.data.settlementCase) {
          setSettlementStatus(res.data.settlementCase.status || "open");
          setSettlementNotes(res.data.settlementCase.notes || "");
        }
      } catch (err) {
        showError(err instanceof Error ? err.message : "Failed to load case detail.");
      } finally {
        setCaseLoading(false);
      }
    },
    [showError],
  );

  const loadFieldDefs = useCallback(async () => {
    try {
      const res = await api<{ success: true; data: ExitFieldDefinition[] }>(
        "/api/org/exit/field-definitions",
      );
      setFieldDefs(res.data || []);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to load field definitions.");
    }
  }, [showError]);

  const loadNoticePolicy = useCallback(async () => {
    try {
      const [policyRes, typesRes] = await Promise.all([
        api<{ success: true; data: ExitNoticePolicy }>("/api/org/exit/notice-policy"),
        api<{ success: true; data: EmployeeType[] }>("/api/org/employee-types").catch(() => ({
          success: true as const,
          data: [],
        })),
      ]);
      const policy = policyRes.data || { defaultNoticeDays: 30, rules: [] };
      setNoticePolicy(policy);
      setNoticeBaseline(noticeSignature(policy));
      setEmployeeTypes(
        (typesRes.data || []).filter(
          (type) => !["user", "employee"].includes(type.name.trim().toLowerCase()),
        ),
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to load notice policy.");
    }
  }, [showError]);

  const loadClearanceTemplates = useCallback(async () => {
    try {
      const res = await api<{ success: true; data: ExitClearanceTemplate }>(
        "/api/org/exit/clearance/templates",
      );
      const template = res.data || null;
      const items = template?.items || [];
      setClearanceTemplate(template);
      setTemplateItems(items);
      setClearanceBaseline(clearanceSignature(items));
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to load clearance templates.");
    }
  }, [showError]);

  const loadInitial = useCallback(async () => {
    await Promise.all([loadCases(), loadFieldDefs(), loadNoticePolicy(), loadClearanceTemplates()]);
    // Prefetch roster counts for tab labels.
    try {
      const [offboardingBody, offboardedBody] = await Promise.all([
        api<{ success: true; data: PeopleDirectory }>(
          "/api/org/employees?roster=offboarding&perPage=1",
        ),
        api<{ success: true; data: PeopleDirectory }>(
          "/api/org/employees?roster=offboarded&perPage=1",
        ),
      ]);
      setOffboardingTotal(
        offboardingBody.data.offboardingTotal ?? offboardingBody.data.pagination?.total ?? 0,
      );
      setOffboardedTotal(
        offboardedBody.data.offboardedTotal ??
          offboardedBody.data.deactivatedTotal ??
          offboardedBody.data.pagination?.total ??
          0,
      );
    } catch {
      /* counts are best-effort */
    }
    setRosterCountsLoaded(true);
    setLoading(false);
  }, [loadCases, loadFieldDefs, loadNoticePolicy, loadClearanceTemplates]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    if (initialPeopleRoster && initialPeopleRoster !== tab) {
      setTab(initialPeopleRoster);
    }
  }, [initialPeopleRoster]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hide an empty roster section: once counts are known, fall back to Exit Cases
  // if the active offboarding/offboarded tab has nobody in it.
  useEffect(() => {
    if (!rosterCountsLoaded) return;
    if (tab === "offboarding" && offboardingTotal === 0) {
      setTab("cases");
    } else if (tab === "offboarded" && offboardedTotal === 0) {
      setTab("cases");
    }
  }, [rosterCountsLoaded, tab, offboardingTotal, offboardedTotal]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedRosterSearch(rosterSearch.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [rosterSearch]);

  const loadRosterPeople = useCallback(
    async (roster: PeopleExitRoster) => {
      setRosterLoading(true);
      try {
        const params = new URLSearchParams({
          roster,
          perPage: "50",
          page: "1",
          sortBy: "name",
          sortOrder: "asc",
        });
        if (debouncedRosterSearch) params.set("search", debouncedRosterSearch);
        const body = await api<{ success: true; data: PeopleDirectory }>(
          `/api/org/employees?${params}`,
        );
        setRosterPeople(body.data);
        setRosterPeopleFor(roster);
        if (roster === "offboarding") {
          setOffboardingTotal(body.data.offboardingTotal ?? body.data.pagination?.total ?? 0);
        } else {
          setOffboardedTotal(
            body.data.offboardedTotal ??
              body.data.deactivatedTotal ??
              body.data.pagination?.total ??
              0,
          );
        }
      } catch (err) {
        showError(err instanceof Error ? err.message : "Failed to load people.");
      } finally {
        setRosterLoading(false);
      }
    },
    [debouncedRosterSearch, showError],
  );

  useEffect(() => {
    if (tab === "offboarding" || tab === "offboarded") {
      void loadRosterPeople(tab);
      onPeopleRosterChange?.(tab);
    } else if (tab === "cases") {
      onPeopleRosterChange?.(null);
    }
  }, [tab, loadRosterPeople, onPeopleRosterChange]);

  const selectExitTab = (next: Tab) => {
    setTab(next);
    setSelectedCase(null);
    if (next === "offboarding" || next === "offboarded") {
      onPeopleRosterChange?.(next);
    } else if (next === "cases") {
      onPeopleRosterChange?.(null);
    }
  };

  useEffect(() => {
    if (!initialCaseId) return;
    void loadCaseDetail(initialCaseId);
  }, [initialCaseId, loadCaseDetail]);

  // Open Initiate Offboarding
  const handleOpenOffboardModal = useCallback(async () => {
    try {
      const [peopleRes, fieldsRes] = await Promise.all([
        api<{ success: true; data: PeopleDirectory }>("/api/org/employees?perPage=100"),
        api<{ success: true; data: ExitFieldDefinition[] }>(
          "/api/org/exit/field-definitions?exitType=offboarding&activeOnly=true",
        ),
      ]);
      const activePeople = (peopleRes.data.members || []).filter(
        (p) => p.employmentStatus !== "exited",
      );
      setPeople(activePeople);
      setOffboardFields((fieldsRes.data || []).filter((f) => !f.isLocked));
      const preferred = activePeople.find(
        (person) => (person.membershipId ?? person.id) === initialOffboardMembershipId,
      );
      setOffboardMembershipId(
        preferred?.membershipId ??
          preferred?.id ??
          activePeople[0]?.membershipId ??
          activePeople[0]?.id ??
          "",
      );
      setOffboardLastWorkingDay(new Date().toISOString().split("T")[0]);
      setOffboardNoticeApplicable(true);
      setOffboardFieldValues({});
      setOffboardModalOpen(true);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to prepare offboarding dialog.");
    }
  }, [initialOffboardMembershipId, showError]);

  const onOffboardHandledRef = useRef(onOffboardHandled);
  onOffboardHandledRef.current = onOffboardHandled;

  useEffect(() => {
    if (!openOffboard) return;
    onOffboardHandledRef.current?.();
    void handleOpenOffboardModal();
  }, [openOffboard, handleOpenOffboardModal]);

  // Submit Initiate Offboarding
  const handleInitiateOffboard = async () => {
    if (!offboardMembershipId) {
      showError("Please select an employee.");
      return;
    }
    if (!offboardLastWorkingDay) {
      showError("Please specify the last working day.");
      return;
    }

    // Required field validation
    for (const f of offboardFields) {
      if (f.required && !f.isLocked) {
        const val = offboardFieldValues[f.key];
        if (val === undefined || val === null || val === "") {
          showError(`Please fill in required field: ${f.label}`);
          return;
        }
      }
    }

    setInitiating(true);
    try {
      const res = await api<{ success: true; message: string; data: ExitCase }>(
        "/api/org/exit/cases/offboarding",
        {
          method: "POST",
          body: JSON.stringify({
            membershipId: offboardMembershipId,
            lastWorkingDay: offboardLastWorkingDay,
            noticeApplicable: offboardNoticeApplicable,
            values: offboardFieldValues,
          }),
        },
      );
      showSuccess(res.message);
      setOffboardModalOpen(false);
      await loadCases();
      void loadCaseDetail(res.data.id);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to initiate offboarding.");
    } finally {
      setInitiating(false);
    }
  };

  // Acknowledge Voluntary Exit
  const handleAcknowledge = async (caseId: string) => {
    try {
      const res = await api<{ success: true; message: string; data: ExitCase }>(
        `/api/org/exit/cases/${caseId}/acknowledge`,
        { method: "POST" },
      );
      showSuccess(res.message);
      await loadCases();
      void loadCaseDetail(caseId);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to acknowledge exit case.");
    }
  };

  // Advance Pipeline Stage
  const handleAdvance = async () => {
    if (!advanceModal || !selectedCase) return;
    setAdvancing(true);
    try {
      const res = await api<{ success: true; message: string; data: ExitCase }>(
        `/api/org/exit/cases/${selectedCase.id}/advance`,
        {
          method: "POST",
          body: JSON.stringify({
            targetStatus: advanceModal.targetStatus,
            note: advanceNote.trim() || undefined,
          }),
        },
      );
      showSuccess(res.message);
      setAdvanceModal(null);
      setAdvanceNote("");
      await loadCases();
      void loadCaseDetail(selectedCase.id);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to advance stage.";
      if (/blocker/i.test(message)) {
        setBlockerAlert(blockerItems(message));
      } else {
        showError(message);
      }
    } finally {
      setAdvancing(false);
    }
  };

  // Update Clearance Item Status
  const handleUpdateClearanceItem = async (
    caseId: string,
    itemId: string,
    status: "pending" | "done" | "waived",
    actionNote?: string,
  ) => {
    try {
      const res = await api<{ success: true; message: string; data: ExitClearanceItem }>(
        `/api/org/exit/cases/${caseId}/clearance/items/${itemId}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            status,
            actionNote,
          }),
        },
      );
      showSuccess(res.message);
      void loadCaseDetail(caseId);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to update clearance item.");
    }
  };

  // Submit Waive Item
  const handleConfirmWaive = async () => {
    if (!waiveItemModal || !selectedCase) return;
    if (!waiveReason.trim()) {
      showError("Please enter a reason for waiving this clearance requirement.");
      return;
    }
    setWaiving(true);
    try {
      await handleUpdateClearanceItem(
        selectedCase.id,
        waiveItemModal.itemId,
        "waived",
        waiveReason.trim(),
      );
      setWaiveItemModal(null);
      setWaiveReason("");
    } finally {
      setWaiving(false);
    }
  };

  // Save Settlement Details
  const handleSaveSettlement = async () => {
    if (!selectedCase) return;
    setSavingSettlement(true);
    const severance = Number.parseFloat(settlementSeverance) || 0;
    const gratuity = Number.parseFloat(settlementGratuity) || 0;
    const pendingSalary = Number.parseFloat(settlementSalary) || 0;
    const leaveEncashment = Number.parseFloat(settlementEncashment) || 0;
    const deductions = Number.parseFloat(settlementDeductions) || 0;
    const netPayable = severance + gratuity + pendingSalary + leaveEncashment - deductions;

    try {
      const res = await api<{ success: true; message: string; data: ExitSettlementCase }>(
        `/api/org/exit/cases/${selectedCase.id}/settlement`,
        {
          method: "PUT",
          body: JSON.stringify({
            status: settlementStatus,
            notes: settlementNotes.trim() || null,
            amounts: {
              severance,
              gratuity,
              pendingSalary,
              leaveEncashment,
              deductions,
              netPayable,
              currency: settlementCurrency,
            },
          }),
        },
      );
      showSuccess(res.message);
      void loadCaseDetail(selectedCase.id);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to save settlement.");
    } finally {
      setSavingSettlement(false);
    }
  };

  // Save Field Definition
  const handleSaveField = async () => {
    if (!fieldLabel.trim() || fieldLabel.trim().length > 100) {
      showError("Field label is required (between 1 and 100 characters).");
      return;
    }

    if (!editingFieldId) {
      const normalizedKey = fieldKey
        .trim()
        .toLowerCase()
        .replaceAll(/[^a-z0-9_]/g, "_");
      if (!/^[a-z0-9_]{2,50}$/.test(normalizedKey)) {
        showError(
          "Field key must be between 2 and 50 characters consisting of letters, numbers, and underscores.",
        );
        return;
      }
    }

    setSavingField(true);
    try {
      const options =
        fieldType === "dropdown"
          ? fieldOptionsText
              .split(/[\n,]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : null;

      if (editingFieldId) {
        await api<{ success: true; message: string }>(
          `/api/org/exit/field-definitions/${editingFieldId}`,
          {
            method: "PUT",
            body: JSON.stringify({
              label: fieldLabel.trim(),
              appliesTo: fieldAppliesTo,
              visibility: fieldVisibility,
              required: fieldRequired,
              options,
            }),
          },
        );
        showSuccess("Field updated.");
      } else {
        await api<{ success: true; message: string }>("/api/org/exit/field-definitions", {
          method: "POST",
          body: JSON.stringify({
            key: fieldKey
              .trim()
              .toLowerCase()
              .replaceAll(/[^a-z0-9_]/g, "_"),
            label: fieldLabel.trim(),
            fieldType,
            appliesTo: fieldAppliesTo,
            visibility: fieldVisibility,
            required: fieldRequired,
            options,
          }),
        });
        showSuccess("Field created.");
      }
      setFieldModalOpen(false);
      await loadFieldDefs();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to save field.");
    } finally {
      setSavingField(false);
    }
  };

  // Toggle Field Status
  const handleToggleFieldStatus = async (id: string, current: boolean) => {
    try {
      await api<{ success: true; message: string }>(
        `/api/org/exit/field-definitions/${id}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ isActive: !current }),
        },
      );
      showSuccess(!current ? "Field activated." : "Field deactivated.");
      await loadFieldDefs();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to toggle field status.");
    }
  };

  const fieldDragId = useRef<string | null>(null);
  const [fieldDropId, setFieldDropId] = useState<string | null>(null);

  const reorderUnlocked = async (fromId: string, toId: string) => {
    const fromField = fieldDefs.find((field) => field.id === fromId);
    const toField = fieldDefs.find((field) => field.id === toId);
    if (!fromField || !toField || fromField.isLocked || toField.isLocked || fromId === toId) return;
    const unlocked = fieldDefs.filter((field) => !field.isLocked);
    const from = unlocked.findIndex((field) => field.id === fromId);
    const to = unlocked.findIndex((field) => field.id === toId);
    if (from < 0 || to < 0) return;
    const nextUnlocked = [...unlocked];
    const [moved] = nextUnlocked.splice(from, 1);
    if (!moved) return;
    nextUnlocked.splice(to, 0, moved);
    let cursor = 0;
    const reordered = fieldDefs.map((field) => (field.isLocked ? field : nextUnlocked[cursor++]!));
    setFieldDefs(reordered);
    try {
      await api<{ success: true; message: string }>("/api/org/exit/field-definitions/reorder", {
        method: "PUT",
        body: JSON.stringify({ orderedIds: reordered.map((field) => field.id) }),
      });
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to update field order.");
      await loadFieldDefs();
    }
  };

  // Save Notice Policy
  const handleSaveNoticePolicy = async () => {
    setSavingNoticePolicy(true);
    try {
      await api<{ success: true; message: string }>("/api/org/exit/notice-policy", {
        method: "PUT",
        body: JSON.stringify({
          defaultNoticeDays: noticePolicy.defaultNoticeDays,
          rules: noticePolicy.rules,
        }),
      });
      showSuccess("Notice period policy saved.");
      setNoticeBaseline(noticeSignature(noticePolicy));
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to save notice policy.");
    } finally {
      setSavingNoticePolicy(false);
    }
  };

  // Save Clearance Template
  const persistClearanceTemplate = async (items: ExitClearanceTemplateItem[]) => {
    if (!items.length) {
      showError("Template must have at least one clearance item.");
      return false;
    }
    const missingTitle = items.findIndex((item) => !item.title.trim());
    if (missingTitle !== -1) {
      showError(`Item ${missingTitle + 1} must have a title.`);
      setEditingClearanceIndex(missingTitle);
      return false;
    }
    setSavingTemplate(true);
    try {
      await api<{ success: true; message: string }>("/api/org/exit/clearance/templates", {
        method: "PUT",
        body: JSON.stringify({
          title: clearanceTemplate?.title || "Standard Exit Clearance",
          description: clearanceTemplate?.description || "Company-wide clearance checklist",
          items: items.map((item, idx) => ({
            title: item.title.trim(),
            description: item.description?.trim() || null,
            required: item.required,
            displayOrder: idx,
          })),
        }),
      });
      showSuccess("Clearance checklist template saved.");
      setEditingClearanceIndex(null);
      await loadClearanceTemplates();
      return true;
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to save clearance template.");
      return false;
    } finally {
      setSavingTemplate(false);
    }
  };

  const beginEditClearanceItem = (idx: number) => {
    if (savingTemplate) return;
    if (editingClearanceIndex !== null && editingClearanceIndex !== idx) {
      showError("Save the item you are editing first.");
      return;
    }
    setEditingClearanceIndex(idx);
  };

  const addClearanceItem = () => {
    if (savingTemplate) return;
    if (editingClearanceIndex !== null) {
      showError("Save the item you are editing first.");
      return;
    }
    setTemplateItems((prev) => [
      ...prev,
      {
        title: "",
        description: "",
        required: true,
        displayOrder: prev.length,
      },
    ]);
    setEditingClearanceIndex(templateItems.length);
  };

  const changeClearanceRequired = (idx: number) => {
    if (savingTemplate || editingClearanceIndex !== idx) return;
    setTemplateItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, required: !it.required } : it)),
    );
  };

  const removeClearanceItem = (idx: number) => {
    if (savingTemplate) return;
    if (editingClearanceIndex !== null && editingClearanceIndex !== idx) {
      showError("Save the item you are editing first.");
      return;
    }
    if (templateItems.length <= 1) {
      showError("Template must have at least one clearance item.");
      return;
    }
    const removed = templateItems[idx];
    const next = templateItems.filter((_, i) => i !== idx);
    if (
      !removed?.id &&
      clearanceBaseline !== "" &&
      clearanceSignature(next) === clearanceBaseline
    ) {
      setTemplateItems(next);
      setEditingClearanceIndex((current) => {
        if (current === null) return null;
        if (current === idx) return null;
        return current > idx ? current - 1 : current;
      });
      return;
    }
    const previous = templateItems;
    const previousEditing = editingClearanceIndex;
    setTemplateItems(next);
    setEditingClearanceIndex((current) => {
      if (current === null) return null;
      if (current === idx) return null;
      return current > idx ? current - 1 : current;
    });
    void persistClearanceTemplate(next).then((ok) => {
      if (!ok) {
        setTemplateItems(previous);
        setEditingClearanceIndex(previousEditing);
      }
    });
  };

  // Filter cases
  const filteredCases = cases.filter((c) => {
    if (statusFilter !== "all" && c.status !== statusFilter) return false;
    if (typeFilter !== "all" && c.exitType !== typeFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const name = exitEmployeeName(c).toLowerCase();
      const email = exitEmployeeEmail(c).toLowerCase();
      const empNo = (exitEmployeeNumber(c) === "—" ? "" : exitEmployeeNumber(c)).toLowerCase();
      if (!name.includes(q) && !email.includes(q) && !empNo.includes(q)) return false;
    }
    return true;
  });

  const noticeDirty = noticeBaseline !== "" && noticeSignature(noticePolicy) !== noticeBaseline;

  if (loading) {
    return <LoadingMark label="Loading exit management" />;
  }

  return (
    <div className={embedded ? "exit-embedded" : "org-stack org-stack-compact"}>
      {embedded ? null : (
        <header className="app-hero">
          <div className="people-page-head">
            <div>
              <h1>Exit &amp; Offboarding</h1>
              <p className="lede">
                Orchestrate employee voluntary resignations, company offboarding, clearance
                checklists, and final settlements.
              </p>
            </div>
          </div>
        </header>
      )}

      {/* Tabs */}
      <div className="people-tabs-bar exit-subtabs" role="tablist" aria-label="Exit sections">
        {(
          [
            { id: "cases", label: "Exit Cases" },
            ...(offboardingTotal > 0
              ? [
                  {
                    id: "offboarding" as Tab,
                    label: `Offboarding in progress (${offboardingTotal})`,
                  },
                ]
              : []),
            ...(offboardedTotal > 0
              ? [{ id: "offboarded" as Tab, label: `Offboarded (${offboardedTotal})` }]
              : []),
            { id: "fields", label: "Field Configuration" },
            { id: "notice", label: "Notice Policy" },
            { id: "clearance", label: "Clearance Checklist" },
          ] as Array<{ id: Tab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`people-tab-pill${tab === t.id ? " is-active" : ""}`}
            onClick={() => selectExitTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Cases Tab */}
      {tab === "cases" && (
        <>
          <div className="people-directory-toolbar exit-cases-toolbar">
            <label className="people-search-field">
              <Search size={12} strokeWidth={2} aria-hidden />
              <input
                className="people-filter-control"
                type="search"
                placeholder="Search by name, email, or employee ID"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </label>
            <Select
              className="people-filter-control"
              value={statusFilter}
              onChange={setStatusFilter}
              placeholder="All Stages"
              options={[
                { value: "all", label: "All Stages" },
                { value: "draft", label: "Draft" },
                { value: "acknowledged", label: "Acknowledged" },
                { value: "notice", label: "Notice Period" },
                { value: "clearance", label: "Clearance" },
                { value: "settlement", label: "Settlement" },
                { value: "closed", label: "Closed" },
              ]}
            />
            <Select
              className="people-filter-control"
              value={typeFilter}
              onChange={setTypeFilter}
              placeholder="All Types"
              options={[
                { value: "all", label: "All Types" },
                { value: "voluntary", label: "Voluntary resignation" },
                { value: "offboarding", label: "Offboarding" },
              ]}
            />
            {canCreateOffboard ? (
              <Button
                type="button"
                className="people-toolbar-action"
                onClick={() => void handleOpenOffboardModal()}
              >
                <UserMinus size={16} />
                Initiate Offboarding
              </Button>
            ) : null}
          </div>

          {filteredCases.length === 0 ? (
            <div className="exit-empty-state">
              <LogIn size={48} strokeWidth={1.5} aria-hidden />
              <p>No exit cases match your filters</p>
            </div>
          ) : (
            <div className="people-group">
              <div className="people-group-head">
                <h2>Exit Cases</h2>
                <span className="people-group-count">{filteredCases.length}</span>
              </div>
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>ID</th>
                      <th>Exit type</th>
                      <th>Last working day</th>
                      <th>Current stage</th>
                      <th>Owner</th>
                      <th>View</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredCases.map((c) => {
                      const empName = exitEmployeeName(c);
                      return (
                        <tr key={c.id}>
                          <td>
                            <span className="people-table-name">{empName}</span>
                          </td>
                          <td
                            className={exitEmployeeNumber(c) === "—" ? "is-empty-cell" : undefined}
                          >
                            {exitEmployeeNumber(c)}
                          </td>
                          <td>
                            {c.exitType === "voluntary" ? "Voluntary resignation" : "Offboarding"}
                          </td>
                          <td className={c.lastWorkingDay ? undefined : "is-empty-cell"}>
                            {c.lastWorkingDay ? formatDmy(c.lastWorkingDay) : "—"}
                          </td>
                          <td>
                            <span
                              className={`exit-stage-chip${
                                c.status === "notice"
                                  ? " is-notice"
                                  : c.status === "closed"
                                    ? " is-closed"
                                    : ""
                              }`}
                            >
                              {stageLabel(c.status)}
                            </span>
                          </td>
                          <td className={exitOwnerName(c) === "—" ? "is-empty-cell" : undefined}>
                            {exitOwnerName(c)}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="text-btn view-action"
                              onClick={() => void loadCaseDetail(c.id)}
                            >
                              View
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Case Detail Modal / Drawer */}
          {selectedCase && (
            <div
              role="dialog"
              aria-modal="true"
              style={{
                position: "fixed",
                inset: 0,
                backgroundColor: "rgba(0,0,0,0.5)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                zIndex: 1000,
              }}
            >
              <div
                className="card"
                style={{
                  width: "95%",
                  maxWidth: "960px",
                  maxHeight: "90vh",
                  overflowY: "auto",
                  margin: "1rem",
                  boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
                }}
              >
                {/* Header */}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    borderBottom: "1px solid var(--border-color, #e5e7eb)",
                    paddingBottom: "1rem",
                    marginBottom: "1rem",
                  }}
                >
                  <div>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "0.75rem",
                        marginBottom: "0.25rem",
                      }}
                    >
                      <h2 style={{ margin: 0 }}>
                        {selectedCase.employee?.name ||
                          `${selectedCase.membership?.user?.firstName || ""} ${
                            selectedCase.membership?.user?.lastName || ""
                          }`.trim() ||
                          selectedCase.membership?.user?.email ||
                          "Exit case"}
                      </h2>
                      <span
                        className={`badge ${selectedCase.exitType === "voluntary" ? "is-info" : "is-warning"}`}
                      >
                        {selectedCase.exitType === "voluntary"
                          ? "Voluntary Resignation"
                          : "Offboarding"}
                      </span>
                      <span
                        className={`status-pill ${selectedCase.status === "closed" ? "is-success" : "is-attention"}`}
                      >
                        {selectedCase.status.toUpperCase()}
                      </span>
                    </div>
                    <p
                      style={{
                        margin: 0,
                        fontSize: "0.85rem",
                        color: "var(--text-muted, #6b7280)",
                      }}
                    >
                      {selectedCase.employee?.email || selectedCase.membership?.user?.email} ·{" "}
                      {selectedCase.employee?.designation ||
                        selectedCase.membership?.designation?.name ||
                        "No designation"}{" "}
                      ·{" "}
                      {selectedCase.employee?.department ||
                        selectedCase.membership?.department?.name ||
                        "No department"}
                    </p>
                  </div>
                  <button
                    type="button"
                    style={{ background: "transparent", border: "none", cursor: "pointer" }}
                    onClick={() => {
                      setSelectedCase(null);
                      onCaseClosed?.();
                    }}
                  >
                    <X size={20} />
                  </button>
                </div>

                {/* Pipeline Stepper */}
                <div style={{ marginBottom: "1.5rem" }}>
                  <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                    {STAGES.map((s, idx) => {
                      const curIdx = stageIndex(selectedCase.status);
                      const isPast = idx < curIdx;
                      const isCurrent = idx === curIdx;
                      return (
                        <div
                          key={s.key}
                          style={{
                            flex: "1 1 120px",
                            padding: "0.5rem 0.75rem",
                            borderRadius: "6px",
                            border: isCurrent
                              ? "2px solid var(--color-primary, #2563eb)"
                              : "1px solid var(--border-color, #e5e7eb)",
                            backgroundColor: isCurrent
                              ? "var(--color-primary-bg, #eff6ff)"
                              : isPast
                                ? "var(--color-success-bg, #f0fdf4)"
                                : "transparent",
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
                            {isPast ? (
                              <CheckCircle2 size={14} color="#16a34a" />
                            ) : isCurrent ? (
                              <Clock size={14} color="#2563eb" />
                            ) : null}
                            <span style={{ fontSize: "0.8rem", fontWeight: isCurrent ? 700 : 500 }}>
                              {s.label}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Stage Progression Action Bar */}
                <div
                  style={{
                    padding: "0.75rem 1rem",
                    borderRadius: "8px",
                    background: "var(--bg-card-hover, #f9fafb)",
                    border: "1px solid var(--border-color, #e5e7eb)",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "0.5rem",
                    marginBottom: "1.5rem",
                  }}
                >
                  <div>
                    <span style={{ fontSize: "0.85rem", fontWeight: 600 }}>Stage Management:</span>{" "}
                    <span style={{ fontSize: "0.85rem", color: "var(--text-muted, #6b7280)" }}>
                      Current stage is <strong>{stageLabel(selectedCase.status)}</strong>.
                    </span>
                  </div>
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    {selectedCase.status === "draft" && (
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() => void handleAcknowledge(selectedCase.id)}
                      >
                        <Check size={16} /> Acknowledge Voluntary Exit
                      </Button>
                    )}
                    {selectedCase.status === "acknowledged" && (
                      <>
                        {selectedCase.noticeApplicable ? (
                          <Button
                            type="button"
                            variant="primary"
                            onClick={() =>
                              setAdvanceModal({
                                targetStatus: "notice",
                                title: "Advance to Notice Period",
                                description: `Employee will enter their ${selectedCase.noticeDays}-day notice period.`,
                              })
                            }
                          >
                            Start Notice Period
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="primary"
                            onClick={() =>
                              setAdvanceModal({
                                targetStatus: "clearance",
                                title: "Advance to Clearance",
                                description:
                                  "Notice does not apply. This will clone the entity clearance checklist and assign tasks for handover.",
                              })
                            }
                          >
                            Proceed to Clearance
                          </Button>
                        )}
                      </>
                    )}
                    {selectedCase.status === "notice" && (
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() =>
                          setAdvanceModal({
                            targetStatus: "clearance",
                            title: "Advance to Clearance",
                            description:
                              "This will clone the entity clearance checklist and assign tasks for handover.",
                          })
                        }
                      >
                        Proceed to Clearance
                      </Button>
                    )}
                    {selectedCase.status === "clearance" && (
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() =>
                          setAdvanceModal({
                            targetStatus: "settlement",
                            title: "Advance to Settlement",
                            description:
                              "Validates all clearance items are completed or waived, then opens final dues settlement.",
                          })
                        }
                      >
                        Proceed to Settlement
                      </Button>
                    )}
                    {selectedCase.status === "settlement" && (
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() =>
                          setAdvanceModal({
                            targetStatus: "closed",
                            title: "Finalize Exit & Close Case",
                            description:
                              "This will verify full settlement, check entity blockers, mark employee status as EXITED, and close the case.",
                          })
                        }
                      >
                        <Lock size={16} /> Finalize Exit &amp; Close Case
                      </Button>
                    )}
                  </div>
                </div>

                {/* Subsections: Metadata & Fields */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
                    gap: "1rem",
                    marginBottom: "1.5rem",
                  }}
                >
                  <div className="card card-compact" style={{ margin: 0 }}>
                    <h3 style={{ fontSize: "0.95rem", marginBottom: "0.75rem" }}>
                      Dates &amp; Accountability
                    </h3>
                    <dl className="offboard-meta" style={{ margin: 0 }}>
                      <dt>Last Working Day</dt>
                      <dd>
                        {selectedCase.lastWorkingDay ? formatDmy(selectedCase.lastWorkingDay) : "—"}
                      </dd>
                      <dt>Notice Days</dt>
                      <dd>
                        {selectedCase.noticeApplicable
                          ? `${selectedCase.noticeDays} days`
                          : "Not applicable"}
                      </dd>
                      <dt>Initiated By</dt>
                      <dd>{exitOwnerName(selectedCase)}</dd>
                      {selectedCase.acknowledgedAt && (
                        <>
                          <dt>Acknowledged</dt>
                          <dd>
                            {formatDmy(selectedCase.acknowledgedAt)} by{" "}
                            {selectedCase.acknowledgedBy?.user?.email || "Admin"}
                          </dd>
                        </>
                      )}
                    </dl>
                  </div>

                  {/* Form Values */}
                  <div className="card card-compact" style={{ margin: 0 }}>
                    <h3 style={{ fontSize: "0.95rem", marginBottom: "0.75rem" }}>
                      Field Submissions
                    </h3>
                    {selectedCase.fieldValues && selectedCase.fieldValues.length > 0 ? (
                      <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                        {selectedCase.fieldValues.map((fv) => (
                          <div
                            key={fv.id}
                            style={{
                              borderBottom: "1px solid var(--border-color, #f3f4f6)",
                              paddingBottom: "0.25rem",
                            }}
                          >
                            <span
                              style={{
                                fontSize: "0.75rem",
                                color: "var(--text-muted, #6b7280)",
                                display: "block",
                              }}
                            >
                              {fv.definition.label}
                            </span>
                            <span style={{ fontSize: "0.9rem", fontWeight: 500 }}>
                              {fv.valueText ||
                                (fv.valueNumber !== null ? String(fv.valueNumber) : null) ||
                                (fv.valueDate ? formatDmy(fv.valueDate) : null) ||
                                (fv.valueBool !== null ? (fv.valueBool ? "Yes" : "No") : null) ||
                                "—"}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p
                        style={{
                          margin: 0,
                          fontSize: "0.85rem",
                          color: "var(--text-muted, #6b7280)",
                        }}
                      >
                        No dynamic field values recorded.
                      </p>
                    )}
                  </div>
                </div>

                {/* Clearance Checklist Section */}
                {selectedCase.clearanceRun && (
                  <div className="card card-compact" style={{ marginBottom: "1.5rem" }}>
                    <div className="section-head">
                      <div className="section-head-copy">
                        <h3 style={{ margin: 0 }}>Exit Clearance Checklist</h3>
                        <p className="hint">
                          All required items must be marked done or waived before proceeding to
                          settlement.
                        </p>
                      </div>
                      <span
                        className={`status-pill ${selectedCase.clearanceRun.status === "completed" ? "is-success" : "is-attention"}`}
                      >
                        {selectedCase.clearanceRun.status}
                      </span>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                      {selectedCase.clearanceRun.items.map((item) => (
                        <div
                          key={item.id}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                            padding: "0.75rem",
                            borderRadius: "6px",
                            border: "1px solid var(--border-color, #e5e7eb)",
                            background: "var(--bg-card-hover, #fafafa)",
                          }}
                        >
                          <div>
                            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                              <strong>{item.title}</strong>
                              {item.required && item.status !== "done" ? (
                                <span className="badge is-danger">Required</span>
                              ) : null}
                              <span
                                className={`badge ${
                                  item.status === "done"
                                    ? "is-success"
                                    : item.status === "waived"
                                      ? "is-warning"
                                      : "is-attention"
                                }`}
                              >
                                {item.status.toUpperCase()}
                              </span>
                            </div>
                            {item.description && (
                              <p
                                style={{
                                  margin: "0.25rem 0 0",
                                  fontSize: "0.8rem",
                                  color: "var(--text-muted, #6b7280)",
                                }}
                              >
                                {item.description}
                              </p>
                            )}
                            {item.actionNote && (
                              <p
                                style={{
                                  margin: "0.25rem 0 0",
                                  fontSize: "0.75rem",
                                  color: "var(--text-muted, #6b7280)",
                                  fontStyle: "italic",
                                }}
                              >
                                Reason: {item.actionNote}
                              </p>
                            )}
                          </div>

                          <div style={{ display: "flex", gap: "0.5rem" }}>
                            {item.status !== "done" && (
                              <Button
                                type="button"
                                variant="ghost"
                                onClick={() =>
                                  void handleUpdateClearanceItem(selectedCase.id, item.id, "done")
                                }
                              >
                                <Check size={14} /> Done
                              </Button>
                            )}
                            {item.status !== "done" && item.status !== "waived" ? (
                              <Button
                                type="button"
                                variant="ghost"
                                onClick={() =>
                                  setWaiveItemModal({ itemId: item.id, title: item.title })
                                }
                              >
                                Waive
                              </Button>
                            ) : null}
                            {item.status !== "pending" && (
                              <Button
                                type="button"
                                variant="ghost"
                                onClick={() =>
                                  void handleUpdateClearanceItem(
                                    selectedCase.id,
                                    item.id,
                                    "pending",
                                  )
                                }
                              >
                                Reset
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Settlement Section */}
                {selectedCase.settlementCase && (
                  <div className="card card-compact">
                    <div className="section-head">
                      <div className="section-head-copy">
                        <h3 style={{ margin: 0 }}>Full &amp; Final Settlement</h3>
                        <p className="hint">
                          Calculate payable dues, encashments, deductions, and finalize settlement
                          status.
                        </p>
                      </div>
                      <span
                        className={`status-pill ${settlementStatus === "completed" ? "is-success" : "is-attention"}`}
                      >
                        {settlementStatus}
                      </span>
                    </div>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                        gap: "1rem",
                        marginBottom: "1rem",
                      }}
                    >
                      <label>
                        <FieldLabel>Severance</FieldLabel>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={settlementSeverance}
                          onFocus={(e) => {
                            if (e.target.value === "0") e.target.select();
                          }}
                          onChange={(e) => setSettlementSeverance(amountFieldValue(e.target.value))}
                        />
                      </label>
                      <label>
                        <FieldLabel>Gratuity</FieldLabel>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={settlementGratuity}
                          onFocus={(e) => {
                            if (e.target.value === "0") e.target.select();
                          }}
                          onChange={(e) => setSettlementGratuity(amountFieldValue(e.target.value))}
                        />
                      </label>
                      <label>
                        <FieldLabel>Pending Salary</FieldLabel>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={settlementSalary}
                          onFocus={(e) => {
                            if (e.target.value === "0") e.target.select();
                          }}
                          onChange={(e) => setSettlementSalary(amountFieldValue(e.target.value))}
                        />
                      </label>
                      <label>
                        <FieldLabel>Leave Encashment</FieldLabel>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={settlementEncashment}
                          onFocus={(e) => {
                            if (e.target.value === "0") e.target.select();
                          }}
                          onChange={(e) =>
                            setSettlementEncashment(amountFieldValue(e.target.value))
                          }
                        />
                      </label>
                      <label>
                        <FieldLabel>Deductions</FieldLabel>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={settlementDeductions}
                          onFocus={(e) => {
                            if (e.target.value === "0") e.target.select();
                          }}
                          onChange={(e) =>
                            setSettlementDeductions(amountFieldValue(e.target.value))
                          }
                        />
                      </label>
                      <label>
                        <FieldLabel>Currency</FieldLabel>
                        <input
                          type="text"
                          value={settlementCurrency}
                          onChange={(e) => setSettlementCurrency(e.target.value)}
                        />
                      </label>
                    </div>

                    <div
                      style={{
                        padding: "0.75rem",
                        borderRadius: "6px",
                        background: "var(--bg-card-hover, #f3f4f6)",
                        marginBottom: "1rem",
                      }}
                    >
                      <span style={{ fontSize: "0.85rem", color: "var(--text-muted, #6b7280)" }}>
                        Computed Net Payable:
                      </span>
                      <div style={{ fontSize: "1.4rem", fontWeight: 700 }}>
                        {settlementCurrency}{" "}
                        {(
                          (Number.parseFloat(settlementSeverance) || 0) +
                          (Number.parseFloat(settlementGratuity) || 0) +
                          (Number.parseFloat(settlementSalary) || 0) +
                          (Number.parseFloat(settlementEncashment) || 0) -
                          (Number.parseFloat(settlementDeductions) || 0)
                        ).toLocaleString()}
                      </div>
                    </div>

                    <label className="exit-settlement-complete">
                      <input
                        type="checkbox"
                        checked={settlementStatus === "completed"}
                        onChange={(e) =>
                          setSettlementStatus(e.target.checked ? "completed" : "open")
                        }
                      />
                      <span>Mark settlement as completed</span>
                    </label>

                    <label style={{ display: "block", marginBottom: "1rem" }}>
                      <FieldLabel>Settlement Notes</FieldLabel>
                      <textarea
                        rows={2}
                        value={settlementNotes}
                        onChange={(e) => setSettlementNotes(e.target.value)}
                        placeholder="Finance notes, bank reference, or remarks..."
                      />
                    </label>

                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <Button
                        type="button"
                        variant="primary"
                        disabled={savingSettlement}
                        onClick={() => void handleSaveSettlement()}
                      >
                        {savingSettlement ? <TypingLoader size="sm" /> : "Save Settlement"}
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Advance Stage Modal */}
          {advanceModal && (
            <div className="exit-stage-overlay" role="presentation">
              <div
                className="exit-stage-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="exit-stage-title"
              >
                <h2 id="exit-stage-title">{advanceModal.title}</h2>
                <p>{advanceModal.description}</p>
                <label>
                  Stage note / handover remark (optional)
                  <textarea
                    rows={3}
                    value={advanceNote}
                    onChange={(e) => setAdvanceNote(e.target.value)}
                    placeholder="Enter audit note or reason..."
                  />
                </label>
                <div className="exit-stage-actions">
                  <Button type="button" variant="ghost" onClick={() => setAdvanceModal(null)}>
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    className="btn-sm"
                    disabled={advancing}
                    onClick={() => void handleAdvance()}
                  >
                    {advancing ? <TypingLoader size="sm" /> : "Confirm & Advance"}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {blockerAlert ? (
            <div className="exit-blocker-overlay" role="presentation">
              <div
                className="exit-blocker-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="exit-blocker-title"
              >
                <h2 id="exit-blocker-title">This exit cannot move forward yet</h2>
                <p>Resolve each item below, then try again.</p>
                <ul>
                  {blockerAlert.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
                <div className="exit-blocker-actions">
                  <Button type="button" variant="primary" onClick={() => setBlockerAlert(null)}>
                    Close
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          {/* Waive Clearance Item Modal */}
          {waiveItemModal && (
            <div
              role="dialog"
              aria-modal="true"
              style={{
                position: "fixed",
                inset: 0,
                backgroundColor: "rgba(0,0,0,0.5)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                zIndex: 1100,
              }}
            >
              <div className="card" style={{ maxWidth: "440px", width: "100%", margin: "1rem" }}>
                <h3 style={{ marginTop: 0 }}>Waive Requirement</h3>
                <p style={{ fontSize: "0.875rem", color: "var(--text-muted, #6b7280)" }}>
                  Waiving <strong>{waiveItemModal.title}</strong> requires an audit trail
                  explanation.
                </p>
                <label style={{ display: "block", margin: "1rem 0" }}>
                  <FieldLabel required>Reason for Waiver</FieldLabel>
                  <textarea
                    rows={3}
                    required
                    value={waiveReason}
                    onChange={(e) => setWaiveReason(e.target.value)}
                    placeholder="e.g. Asset lost and deducted from settlement, or not applicable..."
                  />
                </label>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
                  <Button type="button" variant="ghost" onClick={() => setWaiveItemModal(null)}>
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={waiving}
                    onClick={() => void handleConfirmWaive()}
                  >
                    {waiving ? <TypingLoader size="sm" /> : "Confirm Waive"}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* Initiate Offboarding Modal */}
          {offboardModalOpen && (
            <div
              className="offboard-initiate-overlay"
              role="dialog"
              aria-modal="true"
              aria-labelledby="offboard-initiate-title"
            >
              <div className="card offboard-initiate-dialog">
                <div className="offboard-initiate-head">
                  <h3 id="offboard-initiate-title">Initiate Offboarding</h3>
                  <button
                    type="button"
                    className="offboard-initiate-close"
                    onClick={() => setOffboardModalOpen(false)}
                    aria-label="Close"
                  >
                    <X size={20} />
                  </button>
                </div>

                <div className="offboard-initiate-fields">
                  <label className="offboard-initiate-field">
                    <FieldLabel required>Select Employee to Offboard</FieldLabel>
                    <select
                      value={offboardMembershipId}
                      onChange={(e) => setOffboardMembershipId(e.target.value)}
                    >
                      {people.map((p) => (
                        <option key={p.membershipId ?? p.id} value={p.membershipId ?? p.id}>
                          {p.firstName || ""} {p.lastName || ""} ({p.email})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="offboard-initiate-field">
                    <FieldLabel required>Last Working Day</FieldLabel>
                    <input
                      type="date"
                      required
                      value={offboardLastWorkingDay}
                      onChange={(e) => setOffboardLastWorkingDay(e.target.value)}
                    />
                  </label>

                  <label className="offboard-initiate-checkbox">
                    <input
                      type="checkbox"
                      checked={offboardNoticeApplicable}
                      onChange={(e) => setOffboardNoticeApplicable(e.target.checked)}
                    />
                    <span>Notice Period Applicable</span>
                  </label>

                  {/* Dynamic Offboarding Fields */}
                  {offboardFields.map((f) => {
                    const val = offboardFieldValues[f.key];
                    return (
                      <div key={f.id} className="offboard-initiate-field">
                        <FieldLabel required={f.required}>{f.label}</FieldLabel>
                        {f.fieldType === "textarea" ? (
                          <textarea
                            rows={2}
                            value={typeof val === "string" ? val : ""}
                            onChange={(e) =>
                              setOffboardFieldValues((prev) => ({
                                ...prev,
                                [f.key]: e.target.value,
                              }))
                            }
                            placeholder={`Enter ${f.label.toLowerCase()}...`}
                          />
                        ) : f.fieldType === "dropdown" ? (
                          <select
                            value={typeof val === "string" ? val : ""}
                            onChange={(e) =>
                              setOffboardFieldValues((prev) => ({
                                ...prev,
                                [f.key]: e.target.value,
                              }))
                            }
                          >
                            <option value="">Select...</option>
                            {(f.options || []).map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : f.fieldType === "checkbox" ? (
                          <label className="offboard-initiate-checkbox">
                            <input
                              type="checkbox"
                              checked={Boolean(val)}
                              onChange={(e) =>
                                setOffboardFieldValues((prev) => ({
                                  ...prev,
                                  [f.key]: e.target.checked,
                                }))
                              }
                            />
                            <span>Yes / Completed</span>
                          </label>
                        ) : (
                          <input
                            type="text"
                            value={typeof val === "string" ? val : ""}
                            onChange={(e) =>
                              setOffboardFieldValues((prev) => ({
                                ...prev,
                                [f.key]: e.target.value,
                              }))
                            }
                          />
                        )}
                      </div>
                    );
                  })}

                  <div className="offboard-initiate-actions">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => setOffboardModalOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      disabled={initiating}
                      onClick={() => void handleInitiateOffboard()}
                    >
                      {initiating ? <TypingLoader size="sm" /> : "Open Offboarding Case"}
                    </Button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {(tab === "offboarding" || tab === "offboarded") && (
        <>
          <div className="people-directory-toolbar exit-cases-toolbar">
            <label className="people-search-field">
              <Search size={12} strokeWidth={2} aria-hidden />
              <input
                className="people-filter-control"
                type="search"
                placeholder="Search by name, email, or employee ID"
                value={rosterSearch}
                onChange={(e) => setRosterSearch(e.target.value)}
              />
            </label>
            {canCreateOffboard ? (
              <Button
                type="button"
                className="people-toolbar-action"
                onClick={() => void handleOpenOffboardModal()}
              >
                <UserMinus size={16} />
                Initiate Offboarding
              </Button>
            ) : null}
          </div>
          {rosterLoading && rosterPeopleFor !== tab ? (
            <LoadingMark
              label={tab === "offboarding" ? "Loading offboarding" : "Loading offboarded"}
            />
          ) : !(rosterPeople?.members.length ?? 0) ? (
            <div className="exit-empty-state">
              <UserMinus size={48} strokeWidth={1.5} aria-hidden />
              <p>
                {tab === "offboarding"
                  ? "No offboarding in progress"
                  : "No offboarded employees yet"}
              </p>
            </div>
          ) : (
            <div className="people-group">
              <div className="people-group-head">
                <h2>{tab === "offboarding" ? "Offboarding in progress" : "Offboarded"}</h2>
                <span className="people-group-count">{rosterPeople?.members.length ?? 0}</span>
              </div>
              <div className="data-table-wrap">
                <table className="data-table people-directory-table exit-cases-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>ID</th>
                      <th>Department</th>
                      <th>Job title</th>
                      <th>Status</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rosterPeople!.members.map((member) => (
                      <tr key={member.id}>
                        <td>
                          <div className="people-name-cell">
                            <strong>
                              {[member.firstName, member.lastName]
                                .filter(Boolean)
                                .join(" ")
                                .trim() || member.email}
                            </strong>
                            <span className="muted">{member.email}</span>
                          </div>
                        </td>
                        <td>{member.employeeNumber || "—"}</td>
                        <td>{member.department || "—"}</td>
                        <td>{member.designation || member.roleName || "—"}</td>
                        <td>
                          <div className="people-status-cell">
                            <span
                              className={`status-pill people-status-pill${
                                member.employmentStatus === "exited" ? " is-attention" : ""
                              }`}
                            >
                              {member.employmentStatus === "exited"
                                ? "Offboarded"
                                : member.employmentStatus.replace(/_/g, " ")}
                            </span>
                            {member.openExitCase ? (
                              <button
                                type="button"
                                className="people-exit-chip"
                                onClick={() => {
                                  selectExitTab("cases");
                                  void loadCaseDetail(member.openExitCase!.id);
                                }}
                              >
                                Offboarding ·{" "}
                                {EXIT_STAGE_LABEL[member.openExitCase.status] ||
                                  member.openExitCase.status.replace(/_/g, " ")}
                              </button>
                            ) : null}
                          </div>
                        </td>
                        <td>
                          {member.openExitCase ? (
                            <button
                              type="button"
                              className="text-btn"
                              onClick={() => {
                                selectExitTab("cases");
                                void loadCaseDetail(member.openExitCase!.id);
                              }}
                            >
                              Open case
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Field Configuration Tab */}
      {tab === "fields" && (
        <section className="card card-compact exit-config-card">
          <div className="exit-config-header">
            <div className="exit-config-header-left">
              <div className="exit-config-header-icon">
                <SlidersHorizontal size={22} />
              </div>
              <div className="exit-config-header-copy">
                <h2>Dynamic Exit Form Fields</h2>
                <p>
                  Configure and order custom fields collected during voluntary resignation and
                  entity offboarding workflows.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                setEditingFieldId(null);
                setFieldKey("");
                setFieldLabel("");
                setFieldType("text");
                setFieldAppliesTo("both");
                setFieldVisibility("operations");
                setFieldRequired(false);
                setFieldOptionsText("");
                setFieldModalOpen(true);
              }}
            >
              <Plus size={16} /> Add Custom Field
            </Button>
          </div>

          <div className="exit-config-metrics-bar">
            <span className="exit-metric-badge">
              Total Fields: <strong>{fieldDefs.length}</strong>
            </span>
            <span className="exit-metric-badge">
              Active: <strong>{fieldDefs.filter((f) => f.isActive).length}</strong>
            </span>
            <span className="exit-metric-badge">
              Required: <strong>{fieldDefs.filter((f) => f.required).length}</strong>
            </span>
            <span className="exit-metric-badge">
              System Locked: <strong>{fieldDefs.filter((f) => f.isLocked).length}</strong>
            </span>
          </div>

          {fieldDefs.length === 0 ? (
            <div className="exit-field-empty">
              <SlidersHorizontal size={32} strokeWidth={1.5} aria-hidden />
              <strong>No custom exit fields</strong>
              <span>
                Custom fields let you capture handover data, reasons, or survey feedback during exit
                processing.
              </span>
            </div>
          ) : (
            <ul className="exit-field-list">
              {fieldDefs.map((field) => {
                const open = openFieldId === field.id;
                const applies =
                  field.appliesTo === "both"
                    ? "Voluntary and offboarding"
                    : field.appliesTo === "voluntary"
                      ? "Voluntary exit"
                      : "Offboarding";
                const visibility =
                  field.visibility === "both"
                    ? "Employee and HR"
                    : field.visibility === "employee"
                      ? "Employee only"
                      : "HR and operations";
                return (
                  <li
                    key={field.id}
                    className={`exit-field-item${open ? " is-open" : ""}${fieldDropId === field.id ? " is-drop-target" : ""}`}
                    onDragOver={
                      field.isLocked
                        ? undefined
                        : (event) => {
                            event.preventDefault();
                            if (fieldDropId !== field.id) setFieldDropId(field.id);
                          }
                    }
                    onDrop={
                      field.isLocked
                        ? undefined
                        : (event) => {
                            event.preventDefault();
                            const fromId = fieldDragId.current;
                            fieldDragId.current = null;
                            setFieldDropId(null);
                            if (!fromId || fromId === field.id) return;
                            void reorderUnlocked(fromId, field.id);
                          }
                    }
                  >
                    <div className="exit-field-row">
                      {field.isLocked ? null : (
                        <button
                          type="button"
                          className="field-drag-handle"
                          draggable
                          aria-label={`Drag to reorder ${field.label}`}
                          title="Drag to reorder"
                          onDragStart={(event) => {
                            fieldDragId.current = field.id;
                            event.dataTransfer.effectAllowed = "move";
                            event.dataTransfer.setData("text/plain", field.id);
                          }}
                          onDragEnd={() => {
                            fieldDragId.current = null;
                            setFieldDropId(null);
                          }}
                        >
                          <GripVertical size={16} />
                        </button>
                      )}
                      <button
                        type="button"
                        className="exit-field-toggle"
                        aria-expanded={open}
                        onClick={() =>
                          setOpenFieldId((current) => (current === field.id ? null : field.id))
                        }
                      >
                        <ChevronDown size={16} className="exit-field-chevron" aria-hidden />
                        <span className="exit-field-toggle-copy">
                          <strong>{field.label}</strong>
                          <span>
                            {field.fieldType.replaceAll("_", " ")}
                            {field.required ? " · Required" : ""}
                          </span>
                        </span>
                        <span
                          className={`status-pill ${field.isLocked || !field.isActive ? "is-neutral" : "is-success"}`}
                        >
                          {field.isLocked ? (
                            <>
                              <Lock size={11} aria-hidden /> System
                            </>
                          ) : field.isActive ? (
                            "Active"
                          ) : (
                            "Inactive"
                          )}
                        </span>
                      </button>
                    </div>
                    {open ? (
                      <div className="exit-field-panel">
                        {field.options && field.options.length > 0 ? (
                          <ul className="exit-field-options">
                            {field.options.map((opt) => (
                              <li key={opt}>{opt}</li>
                            ))}
                          </ul>
                        ) : null}
                        <dl className="exit-field-meta">
                          <div>
                            <dt>Applies to</dt>
                            <dd>{applies}</dd>
                          </div>
                          <div>
                            <dt>Visibility</dt>
                            <dd>{visibility}</dd>
                          </div>
                        </dl>
                        {field.isLocked ? null : (
                          <div className="exit-field-actions">
                            <Button
                              type="button"
                              variant="ghost"
                              className="btn-sm"
                              title="Edit field"
                              onClick={() => {
                                setEditingFieldId(field.id);
                                setFieldKey(field.key);
                                setFieldLabel(field.label);
                                setFieldType(field.fieldType);
                                setFieldAppliesTo(field.appliesTo);
                                setFieldVisibility(field.visibility);
                                setFieldRequired(field.required);
                                setFieldOptionsText(field.options?.join("\n") || "");
                                setFieldModalOpen(true);
                              }}
                            >
                              <Edit2 size={13} /> Edit
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              className="btn-sm"
                              onClick={() => void handleToggleFieldStatus(field.id, field.isActive)}
                            >
                              {field.isActive ? "Deactivate" : "Activate"}
                            </Button>
                          </div>
                        )}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}

          <FormModal
            open={fieldModalOpen}
            title={editingFieldId ? "Edit Field Definition" : "Add Custom Exit Field"}
            description={
              editingFieldId
                ? "Update custom exit field properties, options, or visibility scope."
                : "Create a custom attribute to collect during exit submissions."
            }
            busy={savingField}
            submitLabel={editingFieldId ? "Save changes" : "Create field"}
            pinned
            className="exit-field-modal"
            icon={<SlidersHorizontal size={20} />}
            onClose={() => setFieldModalOpen(false)}
            onSubmit={() => void handleSaveField()}
          >
            <div className="doc-modal-content">
              {!editingFieldId && (
                <div className="doc-modal-field">
                  <span className="doc-modal-label">Field Key (Internal Identifier) *</span>
                  <input
                    type="text"
                    required
                    className="doc-modal-input"
                    value={fieldKey}
                    onChange={(e) => setFieldKey(e.target.value)}
                    placeholder="e.g. handover_notes, feedback_score"
                  />
                  <span className="hint" style={{ fontSize: "0.75rem" }}>
                    Unique technical key used for database storage. Cannot be changed after
                    creation.
                  </span>
                </div>
              )}

              <div className="doc-modal-field">
                <span className="doc-modal-label">Field Label (Display Name) *</span>
                <input
                  type="text"
                  required
                  className="doc-modal-input"
                  value={fieldLabel}
                  onChange={(e) => setFieldLabel(e.target.value)}
                  placeholder="e.g. Handover Notes, Knowledge Transfer Link"
                />
              </div>

              {!editingFieldId && (
                <div className="doc-modal-field">
                  <span className="doc-modal-label">Field Type *</span>
                  <select
                    className="doc-modal-input"
                    value={fieldType}
                    onChange={(e) => setFieldType(e.target.value as ExitFieldType)}
                  >
                    <option value="text">Single Line Text</option>
                    <option value="textarea">Multi-line Text</option>
                    <option value="date">Date</option>
                    <option value="dropdown">Dropdown Options</option>
                    <option value="checkbox">Checkbox (Yes / No)</option>
                    <option value="number">Number</option>
                  </select>
                </div>
              )}

              {fieldType === "dropdown" && (
                <div className="doc-modal-field">
                  <span className="doc-modal-label">Dropdown Options (One per line) *</span>
                  <textarea
                    rows={3}
                    required
                    className="doc-modal-input"
                    style={{ height: "auto", minHeight: "5rem", padding: "0.65rem 0.85rem" }}
                    value={fieldOptionsText}
                    onChange={(e) => setFieldOptionsText(e.target.value)}
                    placeholder="Option 1&#10;Option 2&#10;Option 3"
                  />
                </div>
              )}

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0.85rem" }}>
                <div className="doc-modal-field">
                  <span className="doc-modal-label">Applies To *</span>
                  <select
                    className="doc-modal-input"
                    value={fieldAppliesTo}
                    onChange={(e) => setFieldAppliesTo(e.target.value as ExitFieldAppliesTo)}
                  >
                    <option value="both">Both (Voluntary &amp; Offboarding)</option>
                    <option value="voluntary">Voluntary Exit Only</option>
                    <option value="offboarding">Offboarding Only</option>
                  </select>
                </div>

                <div className="doc-modal-field">
                  <span className="doc-modal-label">Visibility Scope *</span>
                  <select
                    className="doc-modal-input"
                    value={fieldVisibility}
                    onChange={(e) => setFieldVisibility(e.target.value as ExitFieldVisibility)}
                  >
                    <option value="both">Employee &amp; Operations</option>
                    <option value="employee">Employee Only</option>
                    <option value="operations">Operations &amp; HR Only</option>
                  </select>
                </div>
              </div>

              <label className="checkbox-row" style={{ marginTop: "0.25rem", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={fieldRequired}
                  onChange={(e) => setFieldRequired(e.target.checked)}
                />
                <span style={{ fontSize: "0.86rem", fontWeight: 600 }}>
                  Mark field as mandatory (Required)
                </span>
              </label>
            </div>
          </FormModal>
        </section>
      )}

      {/* Notice Policy Tab */}
      {tab === "notice" && (
        <section className="card card-compact exit-config-card">
          <div className="exit-config-header">
            <div className="exit-config-header-left">
              <div className="exit-config-header-icon">
                <Clock size={22} />
              </div>
              <div className="exit-config-header-copy">
                <h2>Notice Period Policy</h2>
                <p>
                  Configure entity-wide default notice duration and role-specific or
                  contract-specific notice rules.
                </p>
              </div>
            </div>
            {noticeDirty ? (
              <Button
                type="button"
                variant="primary"
                disabled={savingNoticePolicy}
                onClick={() => void handleSaveNoticePolicy()}
              >
                {savingNoticePolicy ? (
                  <TypingLoader size="sm" />
                ) : (
                  <>
                    <Save size={15} /> Save Policy
                  </>
                )}
              </Button>
            ) : null}
          </div>

          <div className="exit-notice-grid">
            <div className="exit-notice-panel">
              <div className="exit-notice-panel-head">
                <div>
                  <h3>Notice period</h3>
                  <p>
                    Separation notice used when an employee type does not have its own duration.
                  </p>
                </div>
              </div>

              <div style={{ marginTop: "0.5rem" }}>
                <span className="doc-modal-label" style={{ marginBottom: "0.4rem" }}>
                  Default Notice Duration
                </span>
                <div className="notice-days-input-wrapper">
                  <input
                    type="number"
                    min={0}
                    max={365}
                    className="notice-days-input"
                    value={noticePolicy.defaultNoticeDays}
                    onChange={(e) =>
                      setNoticePolicy((prev) => ({
                        ...prev,
                        defaultNoticeDays: Number.parseInt(e.target.value, 10) || 0,
                      }))
                    }
                  />
                  <span className="notice-days-unit">Days</span>
                </div>
              </div>

              <div
                style={{
                  marginTop: "0.75rem",
                  padding: "0.85rem 1rem",
                  borderRadius: "0.65rem",
                  background: "color-mix(in srgb, var(--primary) 8%, var(--surface))",
                  border: "1px solid color-mix(in srgb, var(--primary) 20%, var(--line))",
                  display: "flex",
                  alignItems: "flex-start",
                  gap: "0.65rem",
                }}
              >
                <Info
                  size={18}
                  style={{ color: "var(--primary)", flexShrink: 0, marginTop: "0.1rem" }}
                />
                <p
                  style={{ margin: 0, fontSize: "0.8rem", color: "var(--text)", lineHeight: 1.45 }}
                >
                  This notice period sets the earliest last working day when an employee submits a
                  resignation.
                </p>
              </div>
            </div>

            <div className="exit-notice-panel">
              <div className="exit-notice-panel-head">
                <div>
                  <h3>Employment type notice periods</h3>
                  <p>Notice durations for the employee types configured for this entity.</p>
                </div>
              </div>

              {employeeTypes.length > 0 ? (
                <div style={{ display: "flex", flexDirection: "column", gap: "0.65rem" }}>
                  {employeeTypes.map((et) => {
                    const rule = noticePolicy.rules.find((r) => r.employeeTypeId === et.id);
                    const days = rule ? rule.noticeDays : noticePolicy.defaultNoticeDays;
                    return (
                      <div key={et.id} className="notice-rule-row">
                        <div style={{ display: "flex", alignItems: "center", gap: "0.55rem" }}>
                          <span className="notice-rule-type">{et.name}</span>
                        </div>

                        <div className="notice-rule-input-group">
                          <input
                            type="number"
                            min={0}
                            max={365}
                            className="notice-rule-input"
                            value={days}
                            onChange={(e) => {
                              const val = Number.parseInt(e.target.value, 10) || 0;
                              setNoticePolicy((prev) => {
                                const remaining = prev.rules.filter(
                                  (r) => r.employeeTypeId !== et.id,
                                );
                                return {
                                  ...prev,
                                  rules: [...remaining, { employeeTypeId: et.id, noticeDays: val }],
                                };
                              });
                            }}
                          />
                          <span
                            style={{ fontSize: "0.82rem", color: "var(--muted)", fontWeight: 600 }}
                          >
                            days
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div
                  style={{
                    padding: "1.5rem",
                    textAlign: "center",
                    color: "var(--muted)",
                    fontSize: "0.85rem",
                  }}
                >
                  No employee types are configured yet. Add them in the organization setup, and they
                  will appear here.
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Clearance Templates Tab */}
      {tab === "clearance" && (
        <section className="card card-compact exit-config-card">
          <div className="exit-config-header">
            <div className="exit-config-header-left">
              <div className="exit-config-header-icon">
                <ListChecks size={22} />
              </div>
              <div className="exit-config-header-copy">
                <h2>Clearance Checklist Template</h2>
                <p>
                  Standard departmental tasks (IT hardware, Finance, HR handovers) required before
                  exit settlement can be approved.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              disabled={savingTemplate}
              onClick={addClearanceItem}
            >
              <Plus size={16} /> Add Task Item
            </Button>
          </div>

          <div className="exit-config-metrics-bar">
            <span className="exit-metric-badge">
              Total Checklist Tasks: <strong>{templateItems.length}</strong>
            </span>
            <span className="exit-metric-badge">
              Mandatory: <strong>{templateItems.filter((i) => i.required).length}</strong>
            </span>
          </div>

          {templateItems.length > 0 ? (
            <div className="clearance-items-container">
              {templateItems.map((item, idx) => {
                const isEditing = editingClearanceIndex === idx;
                const toggleLocked = !isEditing;
                return (
                  <div key={item.id ?? `draft-${idx}`} className="clearance-item-card">
                    <div className="clearance-item-order-badge" title={`Item #${idx + 1}`}>
                      {idx + 1}
                    </div>

                    <div className="clearance-item-fields">
                      {isEditing ? (
                        <>
                          <input
                            type="text"
                            className="clearance-item-title-input"
                            aria-label="Task title"
                            value={item.title}
                            autoFocus
                            onChange={(e) => {
                              const val = e.target.value;
                              setTemplateItems((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, title: val } : it)),
                              );
                            }}
                            placeholder="Hardware & Assets Return"
                          />
                          <input
                            type="text"
                            className="clearance-item-desc-input"
                            aria-label="Task details"
                            value={item.description || ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              setTemplateItems((prev) =>
                                prev.map((it, i) => (i === idx ? { ...it, description: val } : it)),
                              );
                            }}
                            placeholder="Return laptop, chargers, monitors, security tokens, and access badges."
                          />
                        </>
                      ) : (
                        <>
                          <p className="clearance-item-title">{item.title || "Untitled task"}</p>
                          {item.description ? (
                            <p className="clearance-item-desc">{item.description}</p>
                          ) : null}
                        </>
                      )}
                    </div>

                    <div className="clearance-item-aside">
                      <button
                        type="button"
                        className="clearance-item-action"
                        disabled={savingTemplate}
                        onClick={() =>
                          isEditing
                            ? void persistClearanceTemplate(templateItems)
                            : beginEditClearanceItem(idx)
                        }
                      >
                        {isEditing && savingTemplate ? (
                          <TypingLoader size="sm" />
                        ) : isEditing ? (
                          "Save template"
                        ) : (
                          "Edit"
                        )}
                      </button>

                      <label
                        className={`clearance-switch${item.required ? " is-on" : ""}${
                          toggleLocked ? " is-locked" : ""
                        }`}
                        title={
                          toggleLocked
                            ? "Click Edit to change this task"
                            : item.required
                              ? "Required"
                              : "Optional"
                        }
                      >
                        <input
                          type="checkbox"
                          checked={item.required}
                          disabled={toggleLocked || savingTemplate}
                          aria-label={item.required ? "Required task" : "Optional task"}
                          onChange={() => changeClearanceRequired(idx)}
                        />
                        <span className="clearance-switch-track" aria-hidden />
                      </label>

                      <button
                        type="button"
                        className="clearance-delete-btn"
                        title="Remove checklist item"
                        aria-label={`Remove ${item.title || "checklist item"}`}
                        disabled={
                          savingTemplate ||
                          (editingClearanceIndex !== null && editingClearanceIndex !== idx)
                        }
                        onClick={() => removeClearanceItem(idx)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="clearance-empty-state">
              <div className="docs-empty-icon-box">
                <ListChecks size={26} />
              </div>
              <strong style={{ fontSize: "0.95rem", color: "var(--text)" }}>
                No clearance tasks defined
              </strong>
              <p className="hint" style={{ maxWidth: "24rem" }}>
                Add standard tasks like IT hardware return, finance clearance, and knowledge
                transfer to track during offboarding.
              </p>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setTemplateItems([
                    {
                      title: "Return IT Hardware (Laptop, Charger, Accessories)",
                      description: "Confirm all company devices returned in working order.",
                      required: true,
                      displayOrder: 0,
                    },
                    {
                      title: "Revoke Corporate Access & Credentials",
                      description: "Revoke email, VPN, cloud accounts, and single sign-on access.",
                      required: true,
                      displayOrder: 1,
                    },
                    {
                      title: "Finance & Expense Settlement Clearance",
                      description:
                        "Resolve pending corporate credit cards, reimbursements, or advances.",
                      required: true,
                      displayOrder: 2,
                    },
                  ]);
                  setEditingClearanceIndex(0);
                }}
              >
                <Plus size={15} /> Add Standard Tasks Template
              </Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
