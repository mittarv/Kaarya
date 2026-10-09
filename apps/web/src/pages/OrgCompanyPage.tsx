import { useEffect, useRef, useState } from "react";
import { MapPin, SquarePen, X } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { patchStoredOrg, refreshSession } from "../lib/auth";
import { notifyOrgDataChanged } from "../lib/org-events";
import { companyFormFromOrg, companyPayload, type CompanyForm } from "../lib/org";
import { uploadCompanyLogo, uploadOrgLogo } from "../lib/upload-logo";
import { useAppSnackbar } from "../lib/app-snackbar";
import { countryCatalogFallback } from "../lib/country-catalog-fallback";
import {
  applyRegisteredOfficeMirrors,
  copyAddress,
  emptyAddress,
  type AddressForm,
} from "../lib/company-address";
import type {
  CompanyAddress,
  CompanyEntity,
  CountryOption,
  Organization,
  OrgSetupProgress,
} from "../lib/types";
import Button from "../ui/Button";
import CompanyFields from "../ui/CompanyFields";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";
import SettingsFold from "../ui/SettingsFold";

type EntityForm = {
  name: string;
  parentCompanyName: string;
  logoUrl: string | null;
  logoFile: File | null;
  removeLogo: boolean;
  registeredOffice: AddressForm;
  headquarters: AddressForm;
  corporate: AddressForm;
};

const catalogFallback = countryCatalogFallback;

const resolveCountry = (countries: CountryOption[], value: string) => {
  const raw = value.trim();
  if (!raw) return null;
  const upper = raw.toUpperCase();
  const lower = raw.toLowerCase();
  return (
    countries.find((row) => row.code.toUpperCase() === upper) ??
    countries.find((row) => row.name.toLowerCase() === lower) ??
    null
  );
};

const addressFrom = (value: CompanyAddress | null): AddressForm =>
  value
    ? {
        addressLine: value.addressLine || "",
        country: value.country || "",
        state: value.state || "",
        city: value.city || "",
        postalCode: value.postalCode || "",
      }
    : emptyAddress();

const formFromCompany = (company: CompanyEntity): EntityForm => ({
  name: company.name,
  parentCompanyName: company.parentCompanyName || "",
  logoUrl: company.logoUrl,
  logoFile: null,
  removeLogo: false,
  registeredOffice: addressFrom(company.registeredOffice),
  headquarters: addressFrom(company.headquarters),
  corporate: addressFrom(company.corporate),
});

const payloadAddress = (value: AddressForm, countries: CountryOption[] = []) => {
  if (
    !value.addressLine.trim() &&
    !value.country.trim() &&
    !value.state.trim() &&
    !value.city.trim() &&
    !value.postalCode.trim()
  ) {
    return null;
  }
  const matched = resolveCountry(countries, value.country);
  return {
    addressLine: value.addressLine.trim(),
    country: (matched?.code || value.country.trim()).toUpperCase(),
    state: value.state.trim() || null,
    city: value.city.trim() || null,
    postalCode: value.postalCode.trim() || null,
  };
};

const snapshot = (form: EntityForm, countries: CountryOption[] = []) =>
  JSON.stringify({
    name: form.name.trim(),
    parentCompanyName: form.parentCompanyName.trim(),
    logoFile: form.logoFile,
    removeLogo: form.removeLogo,
    registeredOffice: payloadAddress(form.registeredOffice, countries),
    headquarters: payloadAddress(form.headquarters, countries),
    corporate: payloadAddress(form.corporate, countries),
  });

const stateChoices = (states: CountryOption["states"]) =>
  states.map((state) => (typeof state === "string" ? { code: state, name: state } : state));

const stateAllowed = (states: CountryOption["states"], value: string) => {
  const needle = value.trim().toLowerCase();
  return stateChoices(states).some(
    (row) => row.code.toLowerCase() === needle || row.name.toLowerCase() === needle,
  );
};

const validateClient = (
  form: EntityForm,
  countries: CountryOption[],
  section?: "details" | "location" | "addresses" | null,
) => {
  const fields: Record<string, string> = {};
  if (!section || section === "details") {
    if (!form.name.trim()) {
      fields.name = "Company name is required.";
    }
  }
  if (!section || section === "addresses") {
    const check = (prefix: string, value: AddressForm) => {
      const payload = payloadAddress(value, countries);
      if (!payload) {
        return;
      }
      if (!payload.addressLine) {
        fields[`${prefix}.addressLine`] = "Complete address is required.";
      }
      if (!payload.city) {
        fields[`${prefix}.city`] = "City is required.";
      }
      const country = resolveCountry(countries, payload.country);
      if (!country) {
        fields[`${prefix}.country`] = "Country must be a supported country.";
        return;
      }
      if ((country.states ?? []).length) {
        if (!payload.state) {
          fields[`${prefix}.state`] = "State is required for the selected country.";
        } else if (!stateAllowed(country.states, payload.state)) {
          fields[`${prefix}.state`] = "State should match the selected country.";
        }
      }
      if (payload.postalCode && country.postalPattern) {
        if (!new RegExp(country.postalPattern, "i").test(payload.postalCode)) {
          fields[`${prefix}.postalCode`] = "ZIP/Postal code is not valid for the selected country.";
        }
      }
    };
    check("registeredOffice", form.registeredOffice);
    check("headquarters", form.headquarters);
    check("corporate", form.corporate);
  }
  return fields;
};

const focusableSelector =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Each address checkbox keeps its own saved state. They are stored per company so
 * that ticking one checkbox never changes another after load, save, or cancel.
 */
type AddressMirrorFlags = { headquarters: boolean; corporate: boolean; useForBoth: boolean };

const mirrorFlagsKey = (companyId: string) => `hrms.company.addressMirrors.${companyId}`;

function readMirrorFlags(companyId: string): AddressMirrorFlags {
  try {
    const raw = window.localStorage.getItem(mirrorFlagsKey(companyId));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AddressMirrorFlags>;
      return {
        headquarters: parsed.headquarters === true,
        corporate: parsed.corporate === true,
        useForBoth: parsed.useForBoth === true,
      };
    }
  } catch {
    // Ignore unreadable storage and fall back to unchecked.
  }
  return { headquarters: false, corporate: false, useForBoth: false };
}

function writeMirrorFlags(companyId: string, flags: AddressMirrorFlags) {
  try {
    window.localStorage.setItem(mirrorFlagsKey(companyId), JSON.stringify(flags));
  } catch {
    // Storage may be unavailable (private mode); checkbox state stays in memory.
  }
}

export default function OrgCompanyPage({
  permissions,
  organization,
  onOrganizationChange,
  onBrandChange,
}: {
  permissions: string[];
  organization: Organization;
  onOrganizationChange?: (organization: Organization) => void;
  onBrandChange?: (brand: { name: string; logoUrl: string | null }) => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [searchParams, setSearchParams] = useSearchParams();
  const canEdit = permissions.includes("company.manage") || permissions.length === 0;
  const [companies, setCompanies] = useState<CompanyEntity[] | null>(null);
  const [countries, setCountries] = useState<CountryOption[]>(catalogFallback);
  const [entitySetupGap, setEntitySetupGap] = useState<string[] | null>(null);
  const [dismissSetupGap, setDismissSetupGap] = useState(false);
  const [editing, setEditing] = useState<CompanyEntity | null>(null);
  const [form, setForm] = useState<EntityForm | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  const [baseline, setBaseline] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [pendingCompanyId, setPendingCompanyId] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [orgForm, setOrgForm] = useState<CompanyForm>(() => companyFormFromOrg(organization));
  const [orgBaseline, setOrgBaseline] = useState(() =>
    JSON.stringify(companyPayload(companyFormFromOrg(organization))),
  );
  const [sameAsRegistered, setSameAsRegistered] = useState({
    headquarters: false,
    corporate: false,
  });
  const [useRegisteredForBoth, setUseRegisteredForBoth] = useState(false);
  const [editingSection, setEditingSection] = useState<"details" | "location" | "addresses" | null>(
    null,
  );

  const confirmRef = useRef<HTMLDivElement>(null);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const setupAutoOpenRef = useRef(false);

  const loadCountries = async () => {
    try {
      const countryBody = await api<{ success: true; data: CountryOption[] }>(
        "/api/catalog/countries",
      );
      if (Array.isArray(countryBody.data) && countryBody.data.length > 0) {
        setCountries(countryBody.data);
        return countryBody.data;
      }
    } catch {
      setCountries(catalogFallback());
    }
    return catalogFallback();
  };

  const load = async () => {
    const companyBody = await api<{ success: true; data: CompanyEntity[] }>("/api/org/companies");
    const rows = Array.isArray(companyBody.data) ? companyBody.data : [];
    setCompanies(rows);
    await loadCountries();
    if (canEdit) {
      try {
        const progressBody = await api<{ success: true; data: OrgSetupProgress }>(
          "/api/org/setup-progress",
        );
        const entityStep = progressBody.data.steps.find(
          (step) => step.id === "entity_registered_office",
        );
        setEntitySetupGap(
          entityStep && !entityStep.complete && entityStep.missingFields?.length
            ? entityStep.missingFields
            : null,
        );
      } catch {
        setEntitySetupGap(null);
      }
    } else {
      setEntitySetupGap(null);
    }
    return rows;
  };

  useEffect(() => {
    void load().catch((err) => {
      setCompanies([]);
      setLoadFailed(true);
      showError(err instanceof Error ? err.message : "Could not load companies.");
    });
  }, [showError]);

  const openModal = async (
    company: CompanyEntity,
    mode: "edit" | "view",
    initialSection: "details" | "location" | "addresses" | null = null,
  ) => {
    if (mode === "edit" && !canEdit) {
      return;
    }
    setOpeningId(company.id);
    try {
      const loadedCountries = await loadCountries();
      const body = await api<{ success: true; data: CompanyEntity }>(
        `/api/org/companies/${company.id}`,
      );
      const next = formFromCompany(body.data);
      const flags = readMirrorFlags(body.data.id);
      const sameAs = { headquarters: flags.headquarters, corporate: flags.corporate };
      const mirrored = applyRegisteredOfficeMirrors(
        next.registeredOffice,
        next,
        sameAs,
        flags.useForBoth,
      );
      const nextWithMirrors = { ...next, ...mirrored };
      setEditing(body.data);
      setForm(nextWithMirrors);
      setSameAsRegistered(sameAs);
      setUseRegisteredForBoth(flags.useForBoth);
      setReadOnly(!canEdit);
      setEditingSection(initialSection ?? null);
      const nextOrg = companyFormFromOrg(organization);
      setOrgForm(nextOrg);
      setOrgBaseline(JSON.stringify(companyPayload(nextOrg)));
      setBaseline(snapshot(nextWithMirrors, loadedCountries));
      setFields({});
      setConfirmClose(false);
      setPendingCompanyId(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Company/entity not found.");
    } finally {
      setOpeningId(null);
    }
  };

  useEffect(() => {
    const isSetupEntity = searchParams.get("setup") === "entity";
    const sectionParam = searchParams.get("section") as "details" | "location" | "addresses" | null;

    if (!companies?.length) {
      return;
    }

    if (isSetupEntity || sectionParam) {
      const comp = companies[0]!;
      const hasName = Boolean(comp.name?.trim() || organization.legalName?.trim());

      const targetSection: "details" | "location" | "addresses" =
        sectionParam ||
        (entitySetupGap?.some((f) => f.toLowerCase().includes("name")) || !hasName
          ? "details"
          : "addresses");

      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("setup");
      nextParams.delete("section");
      setSearchParams(nextParams, { replace: true });

      void openModal(comp, canEdit ? "edit" : "view", canEdit ? targetSection : null);
      return;
    }

    if (!setupAutoOpenRef.current) {
      setupAutoOpenRef.current = true;
      void openModal(companies[0]!, "view", null);
    }
  }, [canEdit, companies, entitySetupGap, organization.legalName, searchParams, setSearchParams]);

  useEffect(() => {
    if (editingSection === "addresses") {
      const timer = setTimeout(() => {
        const addressEl = document.querySelector(".company-fields .settings-fold:nth-of-type(3)");
        addressEl?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [editingSection]);

  const orgDirty =
    JSON.stringify(companyPayload(orgForm)) !== orgBaseline || Boolean(orgForm.logoFile);
  const dirty = Boolean(form && !readOnly && (snapshot(form, countries) !== baseline || orgDirty));
  dirtyRef.current = dirty;
  savingRef.current = saving;

  useEffect(() => {
    if (!confirmClose) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const root = confirmRef.current;
    const focusTarget = root?.querySelector<HTMLElement>(focusableSelector);
    focusTarget?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setConfirmClose(false);
        setPendingCompanyId(null);
      }
    };

    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [confirmClose]);

  const startSectionEdit = (section: "details" | "location" | "addresses") => {
    setEditingSection(section);
    setReadOnly(false);
  };

  const cancelEdit = () => {
    if (!editing) {
      return;
    }
    setEditingSection(null);
    setReadOnly(!canEdit);
    if (organization) {
      setOrgForm(companyFormFromOrg(organization));
    }
    const savedForm = formFromCompany(editing);
    const flags = readMirrorFlags(editing.id);
    const savedSameAs = {
      headquarters: flags.headquarters,
      corporate: flags.corporate,
    };
    const mirrored = applyRegisteredOfficeMirrors(
      savedForm.registeredOffice,
      savedForm,
      savedSameAs,
      flags.useForBoth,
    );
    setForm({ ...savedForm, ...mirrored });
    setSameAsRegistered(savedSameAs);
    setUseRegisteredForBoth(flags.useForBoth);
    setFields({});
    setConfirmClose(false);
    setPendingCompanyId(null);
  };

  const discardUnsaved = () => {
    const nextId = pendingCompanyId;
    setConfirmClose(false);
    setPendingCompanyId(null);
    setEditingSection(null);
    setReadOnly(true);
    if (editing) {
      const savedForm = formFromCompany(editing);
      const flags = readMirrorFlags(editing.id);
      const savedSameAs = {
        headquarters: flags.headquarters,
        corporate: flags.corporate,
      };
      const mirrored = applyRegisteredOfficeMirrors(
        savedForm.registeredOffice,
        savedForm,
        savedSameAs,
        flags.useForBoth,
      );
      setForm({ ...savedForm, ...mirrored });
      setSameAsRegistered(savedSameAs);
      setUseRegisteredForBoth(flags.useForBoth);
      setFields({});
      if (organization) {
        setOrgForm(companyFormFromOrg(organization));
      }
    }
    if (nextId) {
      const next = companies?.find((row) => row.id === nextId);
      if (next) {
        void openModal(next, canEdit ? "edit" : "view");
        return;
      }
    }
    if (editing) {
      void openModal(editing, "view");
    }
  };

  const onSave = async () => {
    if (!editing || !form || saving || readOnly) {
      return;
    }
    if ((!editingSection || editingSection === "details") && !orgForm.legalName.trim()) {
      showError("Entity name is required.");
      return;
    }
    const nextFields = validateClient(
      {
        ...form,
        name: orgForm.legalName.trim() || form.name,
        logoUrl: orgForm.logoUrl || form.logoUrl,
        logoFile: orgForm.logoFile || form.logoFile,
        removeLogo: false,
      },
      countries,
      editingSection,
    );
    if (Object.keys(nextFields).length) {
      setFields(nextFields);
      showError("Please correct the highlighted fields.");
      return;
    }
    setSaving(true);
    const completed: string[] = [];
    let nextOrgForm = orgForm;
    let companyBody: { message: string; data: CompanyEntity } | null = null;
    try {
      if (orgForm.logoFile) {
        const logoUrl = await uploadOrgLogo(orgForm.logoFile);
        nextOrgForm = { ...orgForm, logoUrl, logoFile: null };
        setOrgForm(nextOrgForm);
        completed.push("entity logo");
      }
      if (form.logoFile) {
        await uploadCompanyLogo(editing.id, form.logoFile);
        completed.push("company logo");
      }
      // Persist entity addresses before org profile sync so registered-office
      // city cannot be wiped if the subsequent profile PATCH is the only write.
      const body = await api<{ success: true; message: string; data: CompanyEntity }>(
        `/api/org/companies/${editing.id}`,
        {
          method: "PUT",
          body: JSON.stringify({
            name: nextOrgForm.legalName.trim() || form.name.trim(),
            parentCompanyName: form.parentCompanyName.trim() || null,
            removeLogo: form.removeLogo,
            registeredOffice: payloadAddress(form.registeredOffice, countries),
            headquarters: payloadAddress(form.headquarters, countries),
            corporate: payloadAddress(form.corporate, countries),
          }),
        },
      );
      companyBody = { message: body.message, data: body.data };
      completed.push("company details");

      let profileBody: { data: Organization };
      try {
        profileBody = await api<{ success: true; data: Organization }>("/api/org/profile", {
          method: "PATCH",
          body: JSON.stringify(companyPayload(nextOrgForm)),
        });
        completed.push("entity profile");
      } catch (profileErr) {
        const next = formFromCompany({
          ...body.data,
          name: nextOrgForm.legalName.trim() || body.data.name,
        });
        setEditing(body.data);
        setForm(next);
        setBaseline(snapshot(next, countries));
        writeMirrorFlags(body.data.id, { ...sameAsRegistered, useForBoth: useRegisteredForBoth });
        setFields({});
        notifyOrgDataChanged();
        await load();
        const detail =
          profileErr instanceof Error ? profileErr.message : "entity profile update failed";
        showError(
          `Company details were saved, but the entity profile could not be updated (${detail}). Please try Save again.`,
        );
        return;
      }

      onOrganizationChange?.(profileBody.data);
      patchStoredOrg({
        cin: nextOrgForm.cin.trim(),
        legalName: nextOrgForm.legalName.trim(),
        logoUrl: nextOrgForm.logoUrl,
        name: body.data.name,
      });
      await refreshSession();

      showSuccess(body.message || "Company information saved.");
      onBrandChange?.({
        name: body.data.name,
        logoUrl: body.data.logoUrl || nextOrgForm.logoUrl,
      });
      const next = formFromCompany({
        ...body.data,
        name: nextOrgForm.legalName.trim() || body.data.name,
      });
      // Keep the checkbox states the user chose; do not re-derive them from address data.
      const sameAs = { ...sameAsRegistered };
      writeMirrorFlags(body.data.id, { ...sameAs, useForBoth: useRegisteredForBoth });
      const mirrored = applyRegisteredOfficeMirrors(
        next.registeredOffice,
        next,
        sameAs,
        useRegisteredForBoth,
      );
      const nextWithMirrors = { ...next, ...mirrored };
      setEditing(body.data);
      setForm(nextWithMirrors);
      setBaseline(snapshot(nextWithMirrors, countries));
      setOrgForm({ ...nextOrgForm, logoFile: null });
      setOrgBaseline(JSON.stringify(companyPayload({ ...nextOrgForm, logoFile: null })));
      setFields({});
      setEditingSection(null);
      setReadOnly(!canEdit);
      notifyOrgDataChanged();
      await load();
    } catch (err) {
      const savedSoFar = completed.length > 0 ? `Saved so far: ${completed.join(", ")}. ` : "";
      if (companyBody) {
        const next = formFromCompany({
          ...companyBody.data,
          name: nextOrgForm.legalName.trim() || companyBody.data.name,
        });
        setEditing(companyBody.data);
        setForm(next);
        setBaseline(snapshot(next, countries));
      }
      if (err instanceof ApiError) {
        if (err.fields) {
          setFields(err.fields);
        }
        if (err.status === 403) {
          showError(`${savedSoFar}You do not have permission to update company information.`);
        } else if (err.status >= 500) {
          showError(
            `${savedSoFar}Something went wrong while updating the company information. Please try again.`,
          );
        } else {
          showError(`${savedSoFar}${err.message || "Please correct the highlighted fields."}`);
        }
      } else {
        showError(
          `${savedSoFar}Something went wrong while updating the company information. Please try again.`,
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const updateRegisteredOffice = (registeredOffice: AddressForm) => {
    if (!form) {
      return;
    }
    setForm({
      ...form,
      registeredOffice,
      ...applyRegisteredOfficeMirrors(
        registeredOffice,
        form,
        sameAsRegistered,
        useRegisteredForBoth,
      ),
    });
  };

  const setAddressMirror = (key: "headquarters" | "corporate", enabled: boolean) => {
    if (!form) {
      return;
    }
    setSameAsRegistered((current) => ({ ...current, [key]: enabled }));
    if (enabled) {
      setForm((current) =>
        current ? { ...current, [key]: copyAddress(current.registeredOffice) } : current,
      );
    }
  };

  return (
    <section className="company-page entity-profile-page">
      <div className="company-page-head">
        <div>
          <h1>Entity Profile</h1>
          <p className="company-page-subtitle">
            Manage your organization&apos;s basic information, locations and addresses.
          </p>
        </div>
      </div>
      {canEdit && entitySetupGap && !dismissSetupGap ? (
        <div
          className="myspace-admin-note company-setup-gap"
          role="status"
          style={{ marginBottom: "1.25rem" }}
        >
          <span>
            Address details incomplete — Complete the remaining address details to finish your
            Entity setup.
          </span>
          <button
            type="button"
            className="myspace-admin-note-close"
            aria-label="Dismiss notice"
            onClick={() => setDismissSetupGap(true)}
          >
            <X size={16} />
          </button>
        </div>
      ) : null}
      {loadFailed ? (
        <div className="company-load-error">
          <Button
            variant="ghost"
            type="button"
            onClick={() => {
              setLoadFailed(false);
              setCompanies(null);
              setupAutoOpenRef.current = false;
              void load().catch((err) => {
                setCompanies([]);
                setLoadFailed(true);
                showError(err instanceof Error ? err.message : "Could not load companies.");
              });
            }}
          >
            Retry
          </Button>
        </div>
      ) : null}
      {companies === null || (companies.length > 0 && !form) ? (
        <LoadingMark label="Loading company" />
      ) : null}
      {companies && companies.length === 0 ? (
        <p className="empty-state">No company has been configured yet.</p>
      ) : null}

      {editing && form ? (
        <form
          className="company-edit-form company-page-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (editingSection) {
              void onSave();
            }
          }}
        >
          <div className="company-edit-scroll">
            {companies && companies.length > 1 ? (
              <label>
                Company
                <Select
                  value={editing.id}
                  onChange={(nextId) => {
                    const next = companies.find((row) => row.id === nextId);
                    if (!next || next.id === editing.id) {
                      return;
                    }
                    if (dirty) {
                      setPendingCompanyId(next.id);
                      setConfirmClose(true);
                      return;
                    }
                    void openModal(next, canEdit ? "edit" : "view");
                  }}
                  disabled={Boolean(openingId)}
                  options={companies.map((row) => ({ value: row.id, label: row.name }))}
                />
              </label>
            ) : null}
            <CompanyFields
              value={orgForm}
              readOnly={!canEdit}
              editingSection={editingSection}
              onStartEdit={startSectionEdit}
              onCancelEdit={cancelEdit}
              onSave={() => void onSave()}
              saving={saving}
              onChange={setOrgForm}
              onError={showError}
              required={["legalName"]}
              showContact={false}
              parentCompanyName={form.parentCompanyName}
              onParentCompanyChange={(val) => {
                if (editingSection !== "details" && canEdit) {
                  startSectionEdit("details");
                }
                setForm({ ...form, parentCompanyName: val });
              }}
            />
            <div className="company-fields" id="entity-addresses-fold">
              <SettingsFold
                title="Addresses"
                subtitle="Managed office, headquarters, and corporate address for this company."
                hint="Registered office, headquarters, and corporate address for this company."
                icon={<MapPin size={20} />}
                defaultOpen
                actions={
                  editingSection !== "addresses" ? (
                    <button
                      type="button"
                      className="company-section-edit-btn"
                      onClick={(e) => {
                        e.stopPropagation();
                        startSectionEdit("addresses");
                      }}
                    >
                      <SquarePen size={14} aria-hidden />
                      Edit
                    </button>
                  ) : null
                }
                openWhen={editingSection === "addresses"}
                nested
              >
                <AddressSection
                  title="Registered office"
                  prefix="registeredOffice"
                  value={form.registeredOffice}
                  countries={countries}
                  fields={fields}
                  readOnly={!canEdit}
                  isMirrored={false}
                  isEditing={editingSection === "addresses"}
                  highlightMissing={Boolean(entitySetupGap?.length)}
                  onChange={updateRegisteredOffice}
                />
                {
                  <div className="company-registered-mirror-row">
                    <label className="checkbox-row company-same-as company-registered-all-mirror">
                      <input
                        type="checkbox"
                        checked={useRegisteredForBoth}
                        onChange={(event) => {
                          const enabled = event.target.checked;
                          if (editingSection !== "addresses") {
                            startSectionEdit("addresses");
                          }
                          setUseRegisteredForBoth(enabled);
                          if (enabled) {
                            setForm((current) =>
                              current
                                ? {
                                    ...current,
                                    headquarters: copyAddress(current.registeredOffice),
                                    corporate: copyAddress(current.registeredOffice),
                                  }
                                : current,
                            );
                          }
                        }}
                        disabled={!canEdit}
                      />
                      Use registered office for headquarters and corporate address
                    </label>
                  </div>
                }
                <AddressSection
                  title="Headquarters"
                  prefix="headquarters"
                  value={form.headquarters}
                  countries={countries}
                  fields={fields}
                  readOnly={!canEdit}
                  isMirrored={useRegisteredForBoth || sameAsRegistered.headquarters}
                  sameAsRegistered={sameAsRegistered.headquarters}
                  isEditing={editingSection === "addresses"}
                  onSameAsRegisteredChange={(enabled) => {
                    if (editingSection !== "addresses") {
                      startSectionEdit("addresses");
                    }
                    setAddressMirror("headquarters", enabled);
                  }}
                  onChange={(headquarters) => {
                    setSameAsRegistered((current) => ({ ...current, headquarters: false }));
                    setForm({ ...form, headquarters });
                  }}
                />
                <AddressSection
                  title="Corporate address"
                  prefix="corporate"
                  value={form.corporate}
                  countries={countries}
                  fields={fields}
                  readOnly={!canEdit}
                  isMirrored={useRegisteredForBoth || sameAsRegistered.corporate}
                  sameAsRegistered={sameAsRegistered.corporate}
                  isEditing={editingSection === "addresses"}
                  onSameAsRegisteredChange={(enabled) => {
                    if (editingSection !== "addresses") {
                      startSectionEdit("addresses");
                    }
                    setAddressMirror("corporate", enabled);
                  }}
                  onChange={(corporate) => {
                    setSameAsRegistered((current) => ({ ...current, corporate: false }));
                    setForm({ ...form, corporate });
                  }}
                />
                {editingSection === "addresses" ? (
                  <div className="company-fold-actions">
                    <button
                      type="button"
                      className="company-cancel-btn"
                      onClick={cancelEdit}
                      disabled={saving}
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="company-save-btn"
                      onClick={() => void onSave()}
                      disabled={saving}
                    >
                      {saving ? "Saving…" : "Save"}
                    </button>
                  </div>
                ) : null}
              </SettingsFold>
            </div>
          </div>
        </form>
      ) : null}

      {confirmClose ? (
        <div className="guide-overlay" role="presentation">
          <div
            ref={confirmRef}
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="discard-title"
          >
            <h2 id="discard-title">
              You have unsaved changes. Are you sure you want to discard them?
            </h2>
            <div className="form-save-actions">
              <Button
                variant="ghost"
                onClick={() => {
                  setConfirmClose(false);
                  setPendingCompanyId(null);
                }}
              >
                Continue editing
              </Button>
              <Button onClick={discardUnsaved}>Discard changes</Button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function AddressSection({
  title,
  prefix,
  value,
  countries,
  fields,
  readOnly = false,
  isMirrored = false,
  highlightMissing = false,
  sameAsRegistered = false,
  isEditing = false,
  onSameAsRegisteredChange,
  onChange,
}: {
  title: string;
  prefix: string;
  value: AddressForm;
  countries: CountryOption[];
  fields: Record<string, string>;
  readOnly?: boolean;
  isMirrored?: boolean;
  highlightMissing?: boolean;
  sameAsRegistered?: boolean;
  isEditing?: boolean;
  onSameAsRegisteredChange?: (enabled: boolean) => void;
  onChange: (value: AddressForm) => void;
}) {
  const country = resolveCountry(countries, value.country);
  const countrySelectValue = country?.code ?? (value.country.trim() ? value.country : "");
  const orphanCountry = value.country.trim() && !country ? value.country.trim() : null;
  const states = stateChoices(country?.states ?? []);
  const stateRequired = states.length > 0;
  const error = (key: string) => fields[`${prefix}.${key}`];
  const stateValues = new Set(states.map((row) => row.code));
  if (value.state && !stateValues.has(value.state)) {
    const current = states.find((row) => row.name === value.state);
    if (!current) {
      states.unshift({ code: value.state, name: value.state });
    }
  }

  const fieldsLocked = readOnly || isMirrored || !isEditing;

  return (
    <div className="company-address-block">
      <div className="company-address-head">
        <span
          className={`address-pill-badge ${prefix === "registeredOffice" ? "is-registered" : ""}`}
        >
          {title}
        </span>
        {onSameAsRegisteredChange ? (
          <label className="checkbox-row company-same-as company-same-as-header">
            <input
              type="checkbox"
              checked={sameAsRegistered}
              disabled={readOnly}
              onChange={(event) => {
                onSameAsRegisteredChange(event.target.checked);
              }}
            />
            Same as registered office
          </label>
        ) : null}
      </div>
      <fieldset className="company-address-fields" disabled={fieldsLocked}>
        <legend className="sr-only">{title}</legend>
        <label>
          <span className="field-label">
            Complete address
            {prefix === "registeredOffice" ? (
              <span className="req" aria-hidden="true">
                *
              </span>
            ) : null}
          </span>
          <input
            value={value.addressLine}
            onChange={(event) => {
              onChange({ ...value, addressLine: event.target.value });
            }}
            readOnly={fieldsLocked}
            required={prefix === "registeredOffice" && !fieldsLocked}
            aria-invalid={Boolean(error("addressLine"))}
            placeholder="Building name, street, area"
          />
          {error("addressLine") ? (
            <span className="field-error">{error("addressLine")}</span>
          ) : null}
        </label>
        <div className="grid-2">
          <label>
            <span className="field-label">
              {title === "Registered office" ? "Country of Incorporation" : "Country"}
              {prefix === "registeredOffice" ? (
                <span className="req" aria-hidden="true">
                  *
                </span>
              ) : null}
            </span>
            <Select
              value={countrySelectValue}
              onChange={(next) => {
                onChange({ ...value, country: next, state: "" });
              }}
              disabled={fieldsLocked}
              required={prefix === "registeredOffice" && !fieldsLocked}
              placeholder="Select country"
              options={[
                { value: "", label: "Select country" },
                ...(orphanCountry ? [{ value: orphanCountry, label: orphanCountry }] : []),
                ...countries.map((row) => ({ value: row.code, label: row.name })),
              ]}
            />
            {error("country") ? <span className="field-error">{error("country")}</span> : null}
          </label>
          <label>
            <span className="field-label">
              State
              {prefix === "registeredOffice" && stateRequired ? (
                <span className="req" aria-hidden="true">
                  *
                </span>
              ) : null}
            </span>
            {stateRequired ? (
              <Select
                value={value.state}
                onChange={(next) => {
                  onChange({ ...value, state: next });
                }}
                disabled={fieldsLocked}
                required={prefix === "registeredOffice" && !fieldsLocked}
                placeholder="Select state"
                className={
                  highlightMissing && prefix === "registeredOffice" && !value.state.trim()
                    ? "field-attention"
                    : undefined
                }
                options={[
                  { value: "", label: "Select state" },
                  ...states.map((state) => ({ value: state.code, label: state.name })),
                ]}
              />
            ) : (
              <input
                value={value.state}
                onChange={(event) => {
                  onChange({ ...value, state: event.target.value });
                }}
                placeholder="Optional"
                readOnly={fieldsLocked}
                aria-invalid={Boolean(error("state"))}
              />
            )}
            {error("state") ? <span className="field-error">{error("state")}</span> : null}
            {stateRequired && !value.country.trim() ? (
              <span className="hint">Select a country first to choose a state.</span>
            ) : null}
          </label>
        </div>
        <div className="grid-2">
          <label>
            <span className="field-label">
              City
              {prefix === "registeredOffice" ? (
                <span className="req" aria-hidden="true">
                  *
                </span>
              ) : null}
            </span>
            <input
              value={value.city}
              onChange={(event) => {
                onChange({ ...value, city: event.target.value });
              }}
              placeholder="e.g. Mumbai"
              readOnly={fieldsLocked}
              required={prefix === "registeredOffice" && !fieldsLocked}
              aria-invalid={Boolean(error("city"))}
            />
            {error("city") ? <span className="field-error">{error("city")}</span> : null}
          </label>
          <label>
            <span className="field-label">PIN code</span>
            <input
              value={value.postalCode}
              onChange={(event) => {
                onChange({ ...value, postalCode: event.target.value });
              }}
              placeholder="e.g. 400001"
              readOnly={fieldsLocked}
              aria-invalid={Boolean(error("postalCode"))}
            />
            {error("postalCode") ? (
              <span className="field-error">{error("postalCode")}</span>
            ) : null}
          </label>
        </div>
      </fieldset>
    </div>
  );
}
