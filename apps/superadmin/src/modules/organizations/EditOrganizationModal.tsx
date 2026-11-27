import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../../lib/api";
import TablePagination from "../../ui/TablePagination";
import { readLogoFile } from "../../lib/org";
import type { HrmsModule } from "../../lib/types";
import GuideModal, { GoogleGuide } from "../../ui/GuideModal";
import type { AuthMethodValue } from "../../ui/AuthMethodFields";
import { adminDisplayName, orgStatusLabel, uniqueEntityAdmins, type OrgRow } from "../admin/utils";
import HolidayCalendarMultiSelect from "./HolidayCalendarMultiSelect";
import EntityAdministratorPicker, { type AdminPickerValue } from "./EntityAdministratorPicker";
import EntityModulesSelector from "./EntityModulesSelector";
import ReimbursementSetupModal, { type ReimbursementSetup } from "./ReimbursementSetupModal";
import LeaveByEmailSetupModal from "./LeaveByEmailSetupModal";
import {
  IconArrowLeft,
  IconCalendars,
  IconChevronDown,
  IconEmail,
  IconFolder,
  IconKey,
  IconLock,
  IconPolicies,
  IconTrash,
  IconUsers,
} from "../admin/icons";

type Props = {
  org: OrgRow;
  orgs: OrgRow[];
  modules: HrmsModule[];
  actionBusy?: boolean;
  instanceGoogleConfigured: boolean;
  redirectUri: string;
  instanceRedirectUri: string;
  onClose: () => void;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
  onPauseAccess: () => void;
  onRestoreAccess: () => void;
  onRequestDelete: () => void;
};

const moduleIdsFromOrg = (org: OrgRow, catalog: HrmsModule[]) => {
  if (org.modules && org.modules.length > 0) {
    const orgMap = new Map(org.modules.map((m) => [m.moduleId, m.enabled]));
    const legacyTimeLeave = Boolean(orgMap.get("attendance") || orgMap.get("leave"));
    return catalog
      .filter((m) => {
        if (m.core) return true;
        if (m.id === "time_leave") {
          return orgMap.has("time_leave")
            ? orgMap.get("time_leave")
            : orgMap.has("attendance") || orgMap.has("leave")
              ? legacyTimeLeave
              : m.defaultEnabled;
        }
        return orgMap.has(m.id) ? orgMap.get(m.id) : m.defaultEnabled;
      })
      .map((m) => m.id);
  }
  return catalog.filter((m) => m.core || m.defaultEnabled).map((m) => m.id);
};

const calendarIdsFromOrg = (org: OrgRow) => {
  const attached = org.holidayCalendars ?? [];
  const defaults = attached.filter((row) => row.isDefault).map((row) => row.id);
  const rest = attached.filter((row) => !row.isDefault).map((row) => row.id);
  return [...defaults, ...rest];
};

const authFromOrg = (org: OrgRow): AuthMethodValue => ({
  googleLoginEnabled: Boolean(org.googleLoginEnabled),
  googleClientId: org.googleClientId ?? "",
  googleClientSecret: "",
});

const reimbursementSetupFromOrg = (org: OrgRow): ReimbursementSetup => {
  const settings = org.reimbursementSettings;
  if (!settings) {
    return { source: "in_house", provider: "", apiUrl: "", apiToken: "" };
  }
  return {
    source: settings.source === "external" ? "external" : "in_house",
    provider: settings.externalProvider ?? "",
    apiUrl: settings.externalApiUrl ?? "",
    apiToken: "",
  };
};

const ENTITY_AVATAR_COLORS = [
  { bg: "#DBEAFE", color: "#1D4ED8" },
  { bg: "#EDE9FE", color: "#6D28D9" },
  { bg: "#D1FAE5", color: "#047857" },
  { bg: "#FEE2E2", color: "#B91C1C" },
  { bg: "#FEF3C7", color: "#B45309" },
  { bg: "#F3E8FF", color: "#7E22CE" },
];

function getEntityAvatarStyle(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const index = Math.abs(hash) % ENTITY_AVATAR_COLORS.length;
  return ENTITY_AVATAR_COLORS[index]!;
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2 && parts[0] && parts[1]) {
    return (parts[0][0]! + parts[1][0]!).toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

function IconUserPlus({
  width = 18,
  height = 18,
  strokeWidth = 1.8,
  className = "",
}: {
  width?: number;
  height?: number;
  strokeWidth?: number;
  className?: string;
}) {
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <line x1="19" y1="8" x2="19" y2="14" />
      <line x1="22" y1="11" x2="16" y2="11" />
    </svg>
  );
}

export default function EditOrganizationModal({
  org,
  orgs,
  modules,
  actionBusy = false,
  instanceGoogleConfigured,
  redirectUri,
  instanceRedirectUri,
  onClose,
  onSaved,
  onError,
  onPauseAccess,
  onRestoreAccess,
  onRequestDelete,
}: Props) {
  const [name, setName] = useState(org.name);
  const [country, setCountry] = useState(org.country || "India");
  const [logoPreview, setLogoPreview] = useState<string | null>(org.logoUrl ?? null);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoRemoved, setLogoRemoved] = useState(false);
  const [nameInvalid, setNameInvalid] = useState(false);
  const [holidayCalendarIds, setHolidayCalendarIds] = useState(() => calendarIdsFromOrg(org));
  const [selectedModuleIds, setSelectedModuleIds] = useState(() => moduleIdsFromOrg(org, modules));
  const [showReimbursementSetup, setShowReimbursementSetup] = useState(false);
  const [showLeaveByEmailSetup, setShowLeaveByEmailSetup] = useState(false);
  const [pendingLeaveByEmailModuleIds, setPendingLeaveByEmailModuleIds] = useState<string[] | null>(
    null,
  );
  const [reimbursementSetupTouched, setReimbursementSetupTouched] = useState(false);
  const [reimbursementSetup, setReimbursementSetup] = useState<ReimbursementSetup>(() =>
    reimbursementSetupFromOrg(org),
  );
  const [isEditing, setIsEditing] = useState(false);
  const [editingFeatures, setEditingFeatures] = useState(false);
  const [editingCalendars, setEditingCalendars] = useState(false);
  const [editingSignIn, setEditingSignIn] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [successMessage, setSuccessMessage] = useState("");

  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (modules.length > 0) {
      setSelectedModuleIds((prev) => (prev.length === 0 ? moduleIdsFromOrg(org, modules) : prev));
    }
  }, [modules, org]);

  useEffect(() => {
    if (!reimbursementSetupTouched) {
      setReimbursementSetup(reimbursementSetupFromOrg(org));
    }
  }, [org, reimbursementSetupTouched]);

  const [auth, setAuth] = useState(() => authFromOrg(org));
  const [savedAuth, setSavedAuth] = useState(() => authFromOrg(org));
  const [guide, setGuide] = useState<"google" | null>(null);
  const [editingAdmin, setEditingAdmin] = useState(false);
  const [saving, setSaving] = useState(false);
  const admins = (org.memberships ?? []).map((row) => row.user).filter(Boolean);
  const pendingInvites = (org.invites ?? []).filter((invite) => {
    const email = invite.email.toLowerCase();
    return !admins.some((admin) => admin.email.toLowerCase() === email);
  });
  const listedAdmins = [
    ...admins.map((item) => ({ ...item, pending: false })),
    ...pendingInvites.map((invite) => ({
      id: undefined,
      email: invite.email,
      firstName: "",
      lastName: "",
      pending: true as const,
    })),
  ];
  const [adminPage, setAdminPage] = useState(1);
  const ADMINS_PER_PAGE = 10;
  const totalAdminPages = Math.max(1, Math.ceil(listedAdmins.length / ADMINS_PER_PAGE));
  const safeAdminPage = Math.min(Math.max(1, adminPage), totalAdminPages);
  const pagedAdmins = listedAdmins.slice(
    (safeAdminPage - 1) * ADMINS_PER_PAGE,
    safeAdminPage * ADMINS_PER_PAGE,
  );
  const admin = admins[0];
  const allAdmins = useMemo(() => uniqueEntityAdmins(orgs), [orgs]);
  const currentAdminIds = useMemo(
    () => new Set(admins.map((item) => item.id).filter(Boolean)),
    [admins],
  );
  const adminPickFromOrg = (): AdminPickerValue =>
    admin?.id ? { mode: "existing", userId: admin.id } : { mode: "invite", email: "" };

  const [adminPick, setAdminPick] = useState<AdminPickerValue>(() => adminPickFromOrg());
  const [adminForm, setAdminForm] = useState({
    firstName: admin?.firstName ?? "",
    lastName: admin?.lastName ?? "",
    email: admin?.email ?? "",
  });
  const [section, setSection] = useState<
    "details" | "features" | "cal" | "sign" | "adm" | "danger"
  >("details");
  const [confirmReplaceAdmin, setConfirmReplaceAdmin] = useState(false);
  const [adminAssignment, setAdminAssignment] = useState<"replace" | "add">("replace");
  const [removingAdmin, setRemovingAdmin] = useState<{
    id: string;
    email: string;
    firstName: string;
    lastName: string;
  } | null>(null);

  const initialModuleIds = useMemo(() => new Set(moduleIdsFromOrg(org, modules)), [org, modules]);
  const modulesChanged = useMemo(() => {
    if (selectedModuleIds.length !== initialModuleIds.size) return true;
    return selectedModuleIds.some((id) => !initialModuleIds.has(id));
  }, [selectedModuleIds, initialModuleIds]);

  useEffect(() => {
    setName(org.name);
    setCountry(org.country || "India");
    setLogoPreview(org.logoUrl ?? null);
    setLogoFile(null);
    setLogoRemoved(false);
    setNameInvalid(false);
    setHolidayCalendarIds(calendarIdsFromOrg(org));
    setSelectedModuleIds(moduleIdsFromOrg(org, modules));
    setAuth(authFromOrg(org));
    setSavedAuth(authFromOrg(org));
    setGuide(null);
    setIsEditing(false);
    setEditingAdmin(false);
    setConfirmReplaceAdmin(false);
    setAdminAssignment("replace");
    setAdminPick(adminPickFromOrg());
    setAdminForm({
      firstName: org.memberships?.[0]?.user?.firstName ?? "",
      lastName: org.memberships?.[0]?.user?.lastName ?? "",
      email: org.memberships?.[0]?.user?.email ?? "",
    });
  }, [org, modules]);

  const handlePickLogo = async (file: File) => {
    try {
      const dataUrl = await readLogoFile(file);
      setLogoFile(file);
      setLogoRemoved(false);
      setLogoPreview(dataUrl);
      onError("");
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not read that image.");
    }
  };

  const handleRemoveLogo = () => {
    setLogoFile(null);
    setLogoRemoved(Boolean(org.logoUrl) || Boolean(logoPreview));
    setLogoPreview(null);
  };

  const logoDirty = Boolean(logoFile) || (logoRemoved && Boolean(org.logoUrl));

  const editingCurrentAdmin =
    adminPick.mode === "existing" &&
    Boolean(adminPick.userId) &&
    currentAdminIds.has(adminPick.userId);
  const replacingAdmin =
    editingAdmin &&
    Boolean(admin) &&
    adminAssignment === "replace" &&
    (adminPick.mode === "invite" ||
      (adminPick.mode === "existing" &&
        Boolean(adminPick.userId) &&
        !currentAdminIds.has(adminPick.userId)));
  const addingAdmin =
    editingAdmin &&
    adminAssignment === "add" &&
    (adminPick.mode === "invite"
      ? Boolean(adminPick.email.trim())
      : Boolean(adminPick.userId) && !currentAdminIds.has(adminPick.userId));
  const originalCalendarIds = calendarIdsFromOrg(org);
  const calendarsChanged =
    holidayCalendarIds.length !== originalCalendarIds.length ||
    holidayCalendarIds.some((id, index) => id !== originalCalendarIds[index]);
  const attachedCalendarOptions = useMemo(
    () =>
      (org.holidayCalendars ?? []).map((row) => ({
        id: row.id,
        name: row.name,
        year: row.year,
        country: row.country,
        status: row.status,
        holidayCount: row.holidayCount ?? row.holidays?.length ?? row._count?.holidays ?? 0,
      })),
    [org.holidayCalendars],
  );
  const authChanged =
    auth.googleLoginEnabled !== savedAuth.googleLoginEnabled ||
    auth.googleClientId !== savedAuth.googleClientId ||
    Boolean(auth.googleClientSecret.trim());

  const resetAdminForm = () => {
    setEditingAdmin(false);
    setConfirmReplaceAdmin(false);
    setAdminAssignment("replace");
    setAdminPick(adminPickFromOrg());
    setAdminForm({
      firstName: org.memberships?.[0]?.user?.firstName ?? "",
      lastName: org.memberships?.[0]?.user?.lastName ?? "",
      email: org.memberships?.[0]?.user?.email ?? "",
    });
  };

  const syncAdminFormFromPick = (pick: AdminPickerValue) => {
    if (pick.mode === "existing" && pick.userId) {
      const selected =
        admins.find((item) => item.id === pick.userId) ??
        allAdmins.find((item) => item.id === pick.userId);
      if (selected) {
        setAdminForm({
          firstName: selected.firstName ?? "",
          lastName: selected.lastName ?? "",
          email: selected.email ?? "",
        });
      }
      return;
    }
    if (pick.mode === "invite") {
      setAdminForm({
        firstName: "",
        lastName: "",
        email: pick.email,
      });
    }
  };

  const onCloseEdit = () => {
    setName(org.name);
    setCountry(org.country || "India");
    setLogoPreview(org.logoUrl ?? null);
    setLogoFile(null);
    setLogoRemoved(false);
    setNameInvalid(false);
    setHolidayCalendarIds(calendarIdsFromOrg(org));
    setSelectedModuleIds(moduleIdsFromOrg(org, modules));
    setAuth(authFromOrg(org));
    setSavedAuth(authFromOrg(org));
    setIsEditing(false);
    setEditingFeatures(false);
    setEditingCalendars(false);
    setEditingSignIn(false);
    resetAdminForm();
  };

  const onRemoveAdmin = async () => {
    if (!removingAdmin?.id) return;
    setSaving(true);
    onError("");
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/platform/organizations/${org.id}/admin`,
        {
          method: "PATCH",
          body: JSON.stringify({ removeAdminUserId: removingAdmin.id }),
        },
      );
      setRemovingAdmin(null);
      onSaved(body.message);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not remove that administrator.");
    } finally {
      setSaving(false);
    }
  };

  const onSave = async () => {
    setSaving(true);
    onError("");
    try {
      const trimmedName = name.trim();
      if (trimmedName.length < 2) {
        setNameInvalid(true);
        onError("Entity name must be at least 2 characters.");
        return;
      }
      setNameInvalid(false);

      let notice = "";

      if (logoFile) {
        const formData = new FormData();
        formData.append("logo", logoFile);
        const res = await api<{ success: true; message: string; data: { logoUrl: string } }>(
          `/api/platform/organizations/${org.id}/logo`,
          { method: "POST", body: formData },
        );
        setLogoPreview(res.data.logoUrl);
        setLogoFile(null);
        setLogoRemoved(false);
        notice = res.message || "Entity logo updated.";
      } else if (logoRemoved && org.logoUrl) {
        await api(`/api/platform/organizations/${org.id}/logo`, { method: "DELETE" });
        setLogoPreview(null);
        setLogoRemoved(false);
        notice = notice ? `${notice} Entity logo removed.` : "Entity logo removed.";
      }

      const enablingReimbursements =
        modulesChanged &&
        selectedModuleIds.includes("reimbursements") &&
        !initialModuleIds.has("reimbursements");
      const shouldWriteReimbursementSetup =
        selectedModuleIds.includes("reimbursements") &&
        (enablingReimbursements || reimbursementSetupTouched);
      if (shouldWriteReimbursementSetup && reimbursementSetup.source === "external") {
        try {
          const url = new URL(reimbursementSetup.apiUrl);
          if (
            url.protocol !== "https:" ||
            !reimbursementSetup.provider.trim() ||
            url.username ||
            url.password
          ) {
            throw new Error();
          }
        } catch {
          onError("Enter a provider name and a valid HTTPS API URL for external reimbursements.");
          setShowReimbursementSetup(true);
          return;
        }
      }
      if (
        trimmedName !== org.name ||
        calendarsChanged ||
        modulesChanged ||
        shouldWriteReimbursementSetup
      ) {
        const payload: Record<string, unknown> = {};
        if (trimmedName !== org.name) payload.name = trimmedName;
        if (calendarsChanged) payload.holidayCalendarIds = holidayCalendarIds;
        if (modulesChanged) payload.moduleIds = selectedModuleIds;
        if (shouldWriteReimbursementSetup) {
          if (!modulesChanged && selectedModuleIds.includes("reimbursements")) {
            payload.moduleIds = selectedModuleIds;
          }
          payload.reimbursementSource = reimbursementSetup.source;
          if (reimbursementSetup.source === "external") {
            payload.reimbursementProvider = reimbursementSetup.provider.trim();
            payload.reimbursementApiUrl = reimbursementSetup.apiUrl.trim();
            if (reimbursementSetup.apiToken) {
              payload.reimbursementApiToken = reimbursementSetup.apiToken;
            }
          }
        }

        const body = await api<{ success: true; message: string }>(
          `/api/platform/organizations/${org.id}`,
          {
            method: "PATCH",
            body: JSON.stringify(payload),
          },
        );
        notice = body.message;
        setReimbursementSetupTouched(false);
      }

      if (authChanged) {
        const payload: Record<string, unknown> = {
          googleLoginEnabled: auth.googleLoginEnabled,
        };
        if (!instanceGoogleConfigured) {
          if (auth.googleClientId.trim()) {
            payload.googleClientId = auth.googleClientId.trim();
          }
          if (auth.googleClientSecret.trim()) {
            payload.googleClientSecret = auth.googleClientSecret.trim();
          }
        }
        const body = await api<{ success: true; message: string }>(
          `/api/platform/organizations/${org.id}/auth`,
          { method: "PATCH", body: JSON.stringify(payload) },
        );
        notice = notice ? `${notice} ${body.message}` : body.message;
        setAuth({ ...auth, googleClientSecret: "" });
        setSavedAuth({ ...auth, googleClientSecret: "" });
      }

      if (editingAdmin) {
        if (replacingAdmin && !confirmReplaceAdmin) {
          onError("Confirm that you want to replace the current administrator.");
          return;
        }
        const payload: Record<string, unknown> = {};
        if (replacingAdmin) {
          payload.confirmReplaceAdmin = true;
        }
        if (addingAdmin) {
          payload.addAdmin = true;
        }
        if (adminPick.mode === "existing") {
          if (!adminPick.userId) {
            onError("Choose an administrator from the list, or enter a work email to invite.");
            return;
          }
          payload.userId = adminPick.userId;
          if (editingCurrentAdmin) {
            if (!adminForm.email.trim()) {
              onError("Administrator email is required.");
              return;
            }
            payload.email = adminForm.email.trim();
            payload.firstName = adminForm.firstName.trim();
            payload.lastName = adminForm.lastName.trim();
          }
        } else {
          const inviteEmail = adminPick.email.trim();
          if (!inviteEmail) {
            onError("Enter an email address for the administrator invitation.");
            return;
          }
          payload.email = inviteEmail;
          if (adminForm.firstName.trim()) payload.firstName = adminForm.firstName.trim();
          if (adminForm.lastName.trim()) payload.lastName = adminForm.lastName.trim();
        }
        const body = await api<{ success: true; message: string }>(
          `/api/platform/organizations/${org.id}/admin`,
          { method: "PATCH", body: JSON.stringify(payload) },
        );
        const finalMsg = notice ? `${notice} ${body.message}` : body.message;
        setSuccessMessage(finalMsg);
        setShowSuccessModal(true);
        onSaved(finalMsg);
        setIsEditing(false);
        setEditingFeatures(false);
        setEditingCalendars(false);
        setEditingSignIn(false);
        resetAdminForm();
        return;
      }

      const finalMsg = notice || "Entity details updated successfully.";
      setSuccessMessage(finalMsg);
      setShowSuccessModal(true);
      onSaved(finalMsg);
      setIsEditing(false);
      setEditingFeatures(false);
      setEditingCalendars(false);
      setEditingSignIn(false);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save entity settings.");
    } finally {
      setSaving(false);
    }
  };

  const detailsDirty =
    name.trim() !== org.name || country !== (org.country || "India") || logoDirty;

  const sections = [
    { id: "details", label: "Details", Icon: IconPolicies, dirty: detailsDirty },
    { id: "features", label: "Features", Icon: IconFolder, dirty: modulesChanged },
    { id: "cal", label: "Holiday calendars", Icon: IconCalendars, dirty: calendarsChanged },
    { id: "sign", label: "Sign-in methods", Icon: IconKey, dirty: authChanged },
    { id: "adm", label: "Administrators", Icon: IconUsers, dirty: editingAdmin },
    { id: "danger", label: "Danger zone", Icon: IconTrash, dirty: false },
  ] as const;

  const avatarStyle = getEntityAvatarStyle(name || org.name);

  return (
    <div
      className={`entity-details-dashboard ${
        section === "cal"
          ? "is-calendars"
          : section === "sign"
            ? "is-signin"
            : section === "adm"
              ? "is-admins"
              : section === "danger"
                ? "is-danger-zone"
                : ""
      }`}
    >
      {/* Top Page Header */}
      <div
        className={`entity-details-header ${
          section === "cal"
            ? "is-calendars"
            : section === "sign"
              ? "is-signin"
              : section === "adm"
                ? "is-admins"
                : section === "danger"
                  ? "is-danger-zone"
                  : ""
        }`}
      >
        <button
          type="button"
          className="entity-details-back-btn"
          onClick={onClose}
          aria-label="Back to entities"
        >
          <IconArrowLeft width={18} height={18} />
        </button>

        {logoPreview ? (
          <img src={logoPreview} alt={name || org.name} className="entity-details-avatar-img" />
        ) : (
          <div
            className="entity-details-avatar"
            style={{ backgroundColor: avatarStyle.bg, color: avatarStyle.color }}
          >
            {(name || org.name).charAt(0).toUpperCase()}
          </div>
        )}

        <h1 className="entity-details-title">{name || org.name}</h1>

        <span
          className={`entity-details-status-badge ${org.status === "ACTIVE" ? "is-active" : "is-inactive"}`}
        >
          <span className="entity-details-status-dot" />
          {org.status === "ACTIVE" ? "Active" : orgStatusLabel(org.status)}
        </span>
      </div>

      {/* Grid: Secondary Sidebar + Main Content Panel */}
      <div
        className={`entity-details-grid ${
          section === "cal"
            ? "is-calendars"
            : section === "sign"
              ? "is-signin"
              : section === "adm"
                ? "is-admins"
                : section === "danger"
                  ? "is-danger-zone"
                  : ""
        }`}
      >
        {/* Left Secondary Sidebar */}
        <nav
          className={`entity-details-sidebar ${section === "adm" ? "is-admins" : ""}`}
          role="tablist"
          aria-label="Entity settings tabs"
        >
          {sections.map(({ id, label, Icon, dirty }) => {
            const isActive = section === id;
            const isDanger = id === "danger";
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`entity-details-tab-btn ${isActive ? "is-active" : ""} ${isDanger ? "is-danger" : ""}`}
                onClick={() => {
                  if (isEditing || editingFeatures || editingCalendars || editingSignIn) {
                    onCloseEdit();
                  }
                  setSection(id as typeof section);
                }}
              >
                <Icon className="entity-details-tab-icon" width={18} height={18} />
                <span className={isDanger ? "entity-details-tab-danger-name" : undefined}>
                  {label}
                </span>
                {dirty ? <span className="entity-details-tab-dot" title="Unsaved changes" /> : null}
              </button>
            );
          })}
        </nav>

        {/* Right Main Content Card */}
        <div
          className={`entity-details-card ${
            section === "cal"
              ? "is-calendars"
              : section === "sign"
                ? "is-signin"
                : section === "adm"
                  ? "is-admins"
                  : section === "danger"
                    ? "is-danger-zone"
                    : ""
          }`}
        >
          {section === "details" && (
            <div className="entity-details-panel">
              <div className="entity-details-card-header">
                <div className="entity-details-card-intro">
                  <h2 className="entity-details-card-title">Details</h2>
                  <p className="entity-details-card-subtitle">
                    Basic details for this legal entity.
                  </p>
                </div>
                <button
                  type="button"
                  className={`entity-details-edit-btn ${isEditing ? "is-disabled" : "is-active"}`}
                  disabled={isEditing}
                  onClick={() => {
                    setIsEditing(true);
                    setTimeout(() => {
                      nameInputRef.current?.focus();
                    }, 50);
                  }}
                >
                  Edit
                </button>
              </div>

              <div className="entity-details-form">
                <div className="entity-details-field-name">
                  <label htmlFor="entity-name-input" className="entity-details-label">
                    Entity name
                  </label>
                  <input
                    ref={nameInputRef}
                    id="entity-name-input"
                    type="text"
                    className={`entity-details-input ${nameInvalid ? "is-invalid" : ""} ${isEditing ? "is-editing" : ""}`}
                    value={name}
                    readOnly={!isEditing}
                    onChange={(event) => {
                      setName(event.target.value);
                      if (nameInvalid) setNameInvalid(false);
                    }}
                    required
                    minLength={2}
                    aria-invalid={nameInvalid}
                    placeholder="Enter entity name"
                  />
                  {nameInvalid ? (
                    <small className="entity-details-field-error">Entity name is required.</small>
                  ) : null}
                </div>

                <div className="entity-details-field-country">
                  <label htmlFor="entity-country-select" className="entity-details-label">
                    Country
                  </label>
                  <div className="entity-details-select-wrap">
                    <select
                      id="entity-country-select"
                      className={`entity-details-select ${isEditing ? "is-editing" : ""}`}
                      value={country}
                      disabled={!isEditing}
                      onChange={(e) => setCountry(e.target.value)}
                    >
                      <option value="India">India</option>
                      <option value="Canada">Canada</option>
                      <option value="United States">United States</option>
                      <option value="United Kingdom">United Kingdom</option>
                      <option value="Australia">Australia</option>
                      <option value="Germany">Germany</option>
                      <option value="Singapore">Singapore</option>
                      <option value="United Arab Emirates">United Arab Emirates</option>
                    </select>
                    <IconChevronDown
                      className="entity-details-select-chevron"
                      width={16}
                      height={16}
                    />
                  </div>
                  <p className="entity-details-helper-text">
                    Country sets the currency and statutory rules for this entity.
                  </p>
                </div>

                <div className="entity-details-field-logo">
                  <label className="entity-details-label">Entity logo</label>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "1rem",
                      marginTop: "0.5rem",
                    }}
                  >
                    {logoPreview ? (
                      <div
                        style={{
                          width: 52,
                          height: 52,
                          borderRadius: 8,
                          border: "1px solid var(--line, #cbd5e1)",
                          overflow: "hidden",
                          background: "#ffffff",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <img
                          src={logoPreview}
                          alt="Entity logo"
                          style={{ width: "100%", height: "100%", objectFit: "contain" }}
                        />
                      </div>
                    ) : null}
                    <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                      <label
                        className="button button--secondary"
                        style={{
                          cursor: isEditing ? "pointer" : "not-allowed",
                          fontSize: "0.85rem",
                          padding: "0.4rem 0.8rem",
                          margin: 0,
                          opacity: isEditing ? 1 : 0.6,
                        }}
                      >
                        {logoPreview ? "Change logo" : "Upload logo"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          style={{ display: "none" }}
                          disabled={!isEditing || saving}
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = "";
                            if (file) void handlePickLogo(file);
                          }}
                        />
                      </label>
                      {logoPreview && isEditing ? (
                        <button
                          type="button"
                          className="entity-details-btn-discard"
                          disabled={saving}
                          onClick={handleRemoveLogo}
                          style={{ fontSize: "0.85rem", padding: "0.4rem 0.8rem", height: "auto" }}
                        >
                          Remove logo
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <span
                    className="hint"
                    style={{
                      fontSize: "0.8rem",
                      color: "var(--muted, #64748b)",
                      marginTop: "0.35rem",
                      display: "block",
                    }}
                  >
                    PNG, JPEG, WebP, or SVG (under 1.5 MB)
                  </span>
                </div>
              </div>

              {isEditing ? (
                <div className="entity-details-form-actions">
                  <button
                    type="button"
                    className="entity-details-btn-discard"
                    disabled={saving}
                    onClick={onCloseEdit}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={`entity-details-btn-save ${!saving ? "is-active" : "is-disabled"}`}
                    disabled={saving}
                    onClick={() => void onSave()}
                  >
                    {saving ? "Saving…" : "Save changes"}
                  </button>
                </div>
              ) : null}
            </div>
          )}

          {section === "features" && (
            <div className="entity-details-panel">
              <div className="entity-details-card-header">
                <div className="entity-details-card-intro">
                  <h2 className="entity-details-card-title">Features & Capabilities</h2>
                  <p className="entity-details-card-subtitle">
                    Choose which features are available for employees and managers in this entity.
                    Core features cannot be disabled.
                  </p>
                </div>
                {editingFeatures ? null : (
                  <button
                    type="button"
                    className="entity-details-edit-btn is-active"
                    onClick={() => setEditingFeatures(true)}
                  >
                    Edit
                  </button>
                )}
              </div>

              <div className="entity-details-features-scroll">
                <EntityModulesSelector
                  modules={modules}
                  selectedIds={selectedModuleIds}
                  onChange={(moduleIds) => {
                    if (!editingFeatures) return;
                    const wasEnabled = selectedModuleIds.includes("reimbursements");
                    const isEnabled = moduleIds.includes("reimbursements");
                    const wasLeaveEmailEnabled = selectedModuleIds.includes("leave_by_email");
                    const isLeaveEmailEnabled = moduleIds.includes("leave_by_email");
                    if (!wasLeaveEmailEnabled && isLeaveEmailEnabled) {
                      setPendingLeaveByEmailModuleIds(moduleIds);
                      setShowLeaveByEmailSetup(true);
                      return;
                    }
                    setSelectedModuleIds(moduleIds);
                    if (!wasEnabled && isEnabled) {
                      setReimbursementSetup(reimbursementSetupFromOrg(org));
                      setReimbursementSetupTouched(false);
                      setShowReimbursementSetup(true);
                    }
                  }}
                  disabled={saving || !editingFeatures}
                />
                {selectedModuleIds.includes("reimbursements") ? (
                  <button
                    type="button"
                    className="entity-modules-btn"
                    style={{ marginTop: "0.75rem" }}
                    onClick={() => setShowReimbursementSetup(true)}
                    disabled={saving}
                  >
                    Configure Reimbursements (
                    {reimbursementSetup.source === "external" ? "External provider" : "In-house"})
                  </button>
                ) : null}
                {selectedModuleIds.includes("leave_by_email") ? (
                  <button
                    type="button"
                    className="entity-modules-btn"
                    style={{ marginTop: "0.75rem" }}
                    onClick={() => setShowLeaveByEmailSetup(true)}
                    disabled={saving}
                  >
                    Configure Leave by email
                  </button>
                ) : null}
              </div>

              {editingFeatures ? (
                <div className="entity-details-form-actions">
                  <button
                    type="button"
                    className="entity-details-btn-discard"
                    disabled={saving}
                    onClick={() => {
                      setSelectedModuleIds(moduleIdsFromOrg(org, modules));
                      setPendingLeaveByEmailModuleIds(null);
                      setReimbursementSetupTouched(false);
                      setReimbursementSetup(reimbursementSetupFromOrg(org));
                      setEditingFeatures(false);
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={`entity-details-btn-save ${(modulesChanged || reimbursementSetupTouched) && !saving ? "is-active" : "is-disabled"}`}
                    disabled={(!modulesChanged && !reimbursementSetupTouched) || saving}
                    onClick={() => void onSave()}
                  >
                    {saving ? "Saving…" : "Save changes"}
                  </button>
                </div>
              ) : null}
            </div>
          )}

          {section === "cal" && (
            <div className="entity-details-panel">
              <div className="entity-details-card-header is-calendars">
                <div className="entity-details-card-intro">
                  <h2 className="entity-details-card-title">Holiday calendars</h2>
                  <p className="entity-details-card-subtitle">
                    Choose the calendars employees in this entity can use, then pick one as the
                    default for new employees.
                  </p>
                </div>
                {editingCalendars ? null : (
                  <button
                    type="button"
                    className="entity-details-edit-btn is-active"
                    onClick={() => setEditingCalendars(true)}
                  >
                    Edit
                  </button>
                )}
              </div>
              <fieldset
                disabled={!editingCalendars || saving}
                className="holiday-calendars-select-container"
              >
                <HolidayCalendarMultiSelect
                  hideLabel
                  selectedIds={holidayCalendarIds}
                  onChange={setHolidayCalendarIds}
                  attachedOptions={attachedCalendarOptions}
                />
              </fieldset>
              {editingCalendars ? (
                <div className="entity-details-footer is-calendars">
                  <button
                    type="button"
                    className="entity-details-btn-discard"
                    disabled={saving}
                    onClick={onCloseEdit}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className={`entity-details-btn-save ${!saving ? "is-active" : "is-disabled"}`}
                    disabled={saving}
                    onClick={() => void onSave()}
                  >
                    {saving ? "Saving…" : "Save changes"}
                  </button>
                </div>
              ) : null}
            </div>
          )}

          {section === "sign" && (
            <div className="entity-details-panel">
              <div className="signin-methods-content">
                <div className="signin-methods-header">
                  <h2 className="entity-details-card-title">Sign-in methods</h2>
                  <p className="entity-details-card-subtitle">
                    Employees sign in with a one-time code sent to their work email. You can also
                    allow Google sign-in.
                  </p>
                </div>

                <div className="signin-methods-list">
                  {/* Item 1: Email one-time code */}
                  <div className="signin-method-row">
                    <div className="signin-method-icon-box is-email">
                      <IconEmail width={20} height={20} className="signin-method-email-icon" />
                    </div>
                    <div className="signin-method-details">
                      <h3 className="signin-method-title">Email one-time code</h3>
                      <p className="signin-method-subtitle">
                        Always on. Codes are sent through your organization's email server.
                      </p>
                    </div>
                    <div className="signin-method-badge-required">
                      <IconLock width={12} height={12} />
                      <span>Required</span>
                    </div>
                  </div>

                  {/* Item 2: Google sign-in */}
                  <div className="signin-method-row">
                    <div className="signin-method-icon-box is-google">
                      <svg viewBox="0 0 24 24" width={22} height={22}>
                        <path
                          fill="#4285F4"
                          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                        />
                      </svg>
                    </div>
                    <div className="signin-method-details">
                      <h3 className="signin-method-title">Google sign-in</h3>
                      <p className="signin-method-subtitle">
                        Uses your organization's Google connection, set up in Organization admin →
                        Sign-in.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={auth.googleLoginEnabled}
                      className={`signin-method-toggle ${auth.googleLoginEnabled ? "is-checked" : ""}`}
                      disabled={!editingSignIn || saving}
                      onClick={() =>
                        setAuth((prev) => ({
                          ...prev,
                          googleLoginEnabled: !prev.googleLoginEnabled,
                        }))
                      }
                    >
                      <span className="signin-method-toggle-thumb" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Settings actions: Fixed 84px height, Border Top 1px solid #E1EAF5, Padding 18px 20px, Gap 12px */}
              <div className="signin-methods-actions">
                {editingSignIn ? (
                  <>
                    <button
                      type="button"
                      className="entity-details-btn-discard"
                      disabled={saving}
                      onClick={onCloseEdit}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className={`entity-details-btn-save ${!saving ? "is-active" : "is-disabled"}`}
                      disabled={saving}
                      onClick={() => void onSave()}
                    >
                      {saving ? "Saving…" : "Save changes"}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="entity-details-edit-btn is-active"
                    onClick={() => setEditingSignIn(true)}
                  >
                    Edit
                  </button>
                )}
              </div>
            </div>
          )}

          {section === "adm" && (
            <div className="entity-details-panel">
              <div className="admin-settings-content">
                {/* Header */}
                <div className="admin-settings-header">
                  <div className="admin-settings-intro">
                    <h2 className="entity-details-card-title">Administrators</h2>
                    <p className="entity-details-card-subtitle">
                      Administrators can manage settings, members and policies for this entity.
                      Every entity needs at least one.
                    </p>
                  </div>
                  {!editingAdmin ? (
                    <button
                      type="button"
                      className="admin-settings-add-btn"
                      disabled={saving}
                      onClick={() => {
                        setEditingAdmin(true);
                        setAdminAssignment("add");
                        setConfirmReplaceAdmin(false);
                        setAdminPick({ mode: "invite", email: "" });
                        setAdminForm({ firstName: "", lastName: "", email: "" });
                      }}
                    >
                      <IconUserPlus width={18} height={18} strokeWidth={1.8} />
                      <span>Add administrator</span>
                    </button>
                  ) : null}
                </div>

                {!editingAdmin ? (
                  <div className="admin-settings-list">
                    {/* List of current administrators */}
                    {pagedAdmins.map((item) => {
                      const dName = item.pending ? "Invitation pending" : adminDisplayName(item);
                      const inits = getInitials(item.pending ? item.email : dName || item.email);
                      return (
                        <div key={item.id || item.email} className="admin-card-row">
                          <div className="admin-card-avatar">{inits}</div>
                          <div className="admin-card-details">
                            <h3 className="admin-card-name">{dName}</h3>
                            <p className="admin-card-email">{item.email}</p>
                          </div>
                          {item.id ? (
                            <button
                              type="button"
                              className="admin-card-remove-btn"
                              disabled={saving || admins.length < 2}
                              title={
                                admins.length < 2
                                  ? "Add another administrator before revoking the last one."
                                  : undefined
                              }
                              onClick={() =>
                                setRemovingAdmin({
                                  id: item.id!,
                                  email: item.email,
                                  firstName: item.firstName,
                                  lastName: item.lastName,
                                })
                              }
                            >
                              Remove
                            </button>
                          ) : null}
                        </div>
                      );
                    })}

                    {/* Add administrator guidance card */}
                    <div
                      className="admin-guidance-card"
                      onClick={() => {
                        setEditingAdmin(true);
                        setAdminAssignment("add");
                        setConfirmReplaceAdmin(false);
                        setAdminPick({ mode: "invite", email: "" });
                        setAdminForm({ firstName: "", lastName: "", email: "" });
                      }}
                      role="button"
                      tabIndex={0}
                    >
                      <div className="admin-guidance-icon-box">
                        <IconUserPlus width={20} height={20} strokeWidth={1.8} />
                      </div>
                      <div className="admin-guidance-details">
                        <h3 className="admin-guidance-title">Add administrator</h3>
                        <p className="admin-guidance-subtitle">
                          To change a person's name or email, edit their profile in Directory.
                        </p>
                      </div>
                    </div>

                    <TablePagination
                      page={safeAdminPage}
                      pageSize={ADMINS_PER_PAGE}
                      totalItems={listedAdmins.length}
                      totalPages={totalAdminPages}
                      onPageChange={setAdminPage}
                      itemLabel="administrators"
                    />
                  </div>
                ) : (
                  <div className="org-edit-admin-form" style={{ marginTop: 8 }}>
                    <EntityAdministratorPicker
                      admins={allAdmins.filter((item) => !currentAdminIds.has(item.id))}
                      value={adminPick}
                      onChange={(next) => {
                        setAdminPick(next);
                        setConfirmReplaceAdmin(false);
                        if (admins.length > 0) setAdminAssignment("add");
                        syncAdminFormFromPick(next);
                      }}
                      label="Add administrator"
                      hint={
                        admin
                          ? "Search for someone who already manages another entity, or enter a work email to invite."
                          : null
                      }
                    />

                    {addingAdmin ? (
                      <p className="org-edit-note">
                        Current administrators stay in place. This person is added for this entity
                        only.
                      </p>
                    ) : null}
                    <div className="org-edit-admin-actions" style={{ marginTop: 16 }}>
                      <button
                        type="button"
                        className="entity-details-btn-discard"
                        disabled={saving}
                        onClick={resetAdminForm}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="entity-details-btn-save is-active"
                        disabled={saving || (!addingAdmin && !replacingAdmin)}
                        onClick={() => void onSave()}
                      >
                        {saving ? "Adding…" : "Add administrator"}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Bottom Actions Bar */}
              {!editingAdmin && (
                <div className="admin-settings-actions">
                  <div className="admin-settings-note">
                    <svg
                      viewBox="0 0 24 24"
                      width={20}
                      height={20}
                      fill="none"
                      stroke="#2563EB"
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="12" r="10" />
                      <line x1="12" y1="16" x2="12" y2="12" />
                      <line x1="12" y1="8" x2="12.01" y2="8" />
                    </svg>
                    <span>Changes apply to this entity only.</span>
                  </div>
                  <div className="admin-settings-buttons">
                    <button
                      type="button"
                      className="entity-details-btn-discard"
                      disabled={saving}
                      onClick={onCloseEdit}
                    >
                      Discard
                    </button>
                    <button type="button" className="entity-details-btn-save is-disabled" disabled>
                      Save changes
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {section === "danger" && (
            <div className="entity-details-panel">
              <div className="danger-zone-content">
                <div className="danger-zone-header">
                  <svg
                    viewBox="0 0 24 24"
                    width={22}
                    height={22}
                    fill="none"
                    stroke="#E31932"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
                    <line x1="12" y1="9" x2="12" y2="13" />
                    <line x1="12" y1="17" x2="12.01" y2="17" />
                  </svg>
                  <h2 className="danger-zone-title">Danger zone</h2>
                </div>

                <div className="danger-zone-list">
                  <div className="danger-zone-row">
                    <div className="danger-zone-copy">
                      <h3 className="danger-zone-row-title">
                        {org.status === "ACTIVE" ? "Suspend entity" : "Reactivate entity"}
                      </h3>
                      <p className="danger-zone-row-subtitle">
                        {org.status === "ACTIVE"
                          ? "Blocks all members from signing in. Data is kept, and you can reactivate at any time."
                          : "Members will be able to sign in again."}
                      </p>
                    </div>
                    {org.status === "ACTIVE" ? (
                      <button
                        type="button"
                        className="danger-zone-btn-suspend"
                        disabled={actionBusy}
                        onClick={onPauseAccess}
                      >
                        Suspend
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="danger-zone-btn-reactivate"
                        disabled={actionBusy}
                        onClick={onRestoreAccess}
                      >
                        Reactivate
                      </button>
                    )}
                  </div>

                  <hr className="danger-zone-divider" />

                  <div className="danger-zone-row">
                    <div className="danger-zone-copy">
                      <h3 className="danger-zone-row-title">Delete entity</h3>
                      <p className="danger-zone-row-subtitle">
                        Permanently removes this entity and its data. This can't be undone.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="danger-zone-btn-delete"
                      disabled={actionBusy}
                      onClick={onRequestDelete}
                    >
                      Delete entity
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {removingAdmin &&
        createPortal(
          <div
            className="guide-overlay admin-modal-overlay"
            role="presentation"
            onClick={() => setRemovingAdmin(null)}
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(15, 23, 42, 0.45)",
              backdropFilter: "blur(2px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 99999,
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "#ffffff",
                borderRadius: "14px",
                padding: "32px 28px",
                width: "420px",
                maxWidth: "92vw",
                boxShadow:
                  "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)",
                textAlign: "center",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                animation: "modalFadeIn 0.2s ease-out",
                boxSizing: "border-box",
              }}
            >
              <div
                style={{
                  width: "56px",
                  height: "56px",
                  borderRadius: "50%",
                  background: "#fee2e2",
                  color: "#dc2626",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  marginBottom: "16px",
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="28"
                  height="28"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
              </div>

              <h3
                style={{
                  margin: "0 0 8px 0",
                  fontSize: "19px",
                  fontWeight: "700",
                  color: "#080d2d",
                }}
              >
                Revoke administrator access?
              </h3>

              <p
                style={{
                  margin: "0 0 24px 0",
                  fontSize: "14px",
                  color: "#526080",
                  lineHeight: "1.5",
                }}
              >
                Are you sure you want to remove <strong>{adminDisplayName(removingAdmin)}</strong>{" "}
                as an administrator?
              </p>

              <div style={{ display: "flex", gap: "12px", width: "100%" }}>
                <button
                  type="button"
                  onClick={() => setRemovingAdmin(null)}
                  style={{
                    flex: 1,
                    height: "40px",
                    borderRadius: "8px",
                    background: "#ffffff",
                    border: "1px solid #e2e8f0",
                    color: "#334155",
                    fontSize: "14px",
                    fontWeight: "600",
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void onRemoveAdmin()}
                  style={{
                    flex: 1,
                    height: "40px",
                    borderRadius: "8px",
                    background: "#dc2626",
                    border: "none",
                    color: "#ffffff",
                    fontSize: "14px",
                    fontWeight: "600",
                    cursor: saving ? "not-allowed" : "pointer",
                    opacity: saving ? 0.7 : 1,
                  }}
                >
                  {saving ? "Revoking…" : "Revoke access"}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
      {showReimbursementSetup ? (
        <ReimbursementSetupModal
          value={reimbursementSetup}
          onChange={(setup) => {
            setReimbursementSetupTouched(true);
            setReimbursementSetup(setup);
          }}
          onClose={() => setShowReimbursementSetup(false)}
        />
      ) : null}
      {showLeaveByEmailSetup ? (
        <LeaveByEmailSetupModal
          organizationId={org.id}
          organizationName={org.name}
          onClose={() => {
            setShowLeaveByEmailSetup(false);
            setPendingLeaveByEmailModuleIds(null);
          }}
          onSaved={() => {
            if (pendingLeaveByEmailModuleIds) {
              const shouldOpenReimbursementSetup =
                !selectedModuleIds.includes("reimbursements") &&
                pendingLeaveByEmailModuleIds.includes("reimbursements");
              setSelectedModuleIds(pendingLeaveByEmailModuleIds);
              setPendingLeaveByEmailModuleIds(null);
              if (shouldOpenReimbursementSetup) {
                setReimbursementSetup(reimbursementSetupFromOrg(org));
                setReimbursementSetupTouched(false);
                setShowReimbursementSetup(true);
              } else {
                setSuccessMessage("The Leave by email mailbox is connected and configured.");
                setShowSuccessModal(true);
              }
            } else {
              setSuccessMessage("The Leave by email mailbox is connected and configured.");
              setShowSuccessModal(true);
            }
            setShowLeaveByEmailSetup(false);
          }}
        />
      ) : null}

      {guide === "google" ? (
        <GuideModal title="How to set up Google sign-in" onClose={() => setGuide(null)}>
          <GoogleGuide redirectUris={[instanceRedirectUri, redirectUri]} />
        </GuideModal>
      ) : null}

      {showSuccessModal &&
        createPortal(
          <div
            className="guide-overlay admin-modal-overlay"
            role="presentation"
            onClick={() => setShowSuccessModal(false)}
            style={{
              position: "fixed",
              inset: 0,
              background: "rgba(15, 23, 42, 0.45)",
              backdropFilter: "blur(2px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 99999,
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "#ffffff",
                borderRadius: "14px",
                padding: "32px 28px",
                width: "420px",
                maxWidth: "92vw",
                boxShadow:
                  "0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)",
                textAlign: "center",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                animation: "modalFadeIn 0.2s ease-out",
                boxSizing: "border-box",
              }}
            >
              <div
                style={{
                  width: "56px",
                  height: "56px",
                  borderRadius: "50%",
                  background: "#eaf8f0",
                  color: "#16a34a",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  marginBottom: "16px",
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="28"
                  height="28"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>

              <h3
                style={{
                  margin: "0 0 8px 0",
                  fontSize: "19px",
                  fontWeight: "700",
                  color: "#080d2d",
                }}
              >
                Changes saved successfully!
              </h3>

              <p
                style={{
                  margin: "0 0 24px 0",
                  fontSize: "14px",
                  color: "#526080",
                  lineHeight: "1.5",
                }}
              >
                {successMessage || `The details for ${name} have been updated.`}
              </p>

              <button
                type="button"
                onClick={() => setShowSuccessModal(false)}
                style={{
                  background: "var(--primary-70, #4255cb)",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: "8px",
                  height: "40px",
                  padding: "0 32px",
                  fontSize: "14px",
                  fontWeight: "600",
                  cursor: "pointer",
                  width: "100%",
                }}
              >
                Okay
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
