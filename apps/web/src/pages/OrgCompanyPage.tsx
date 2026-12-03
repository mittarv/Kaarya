import { useEffect, useMemo, useRef, useState } from "react";
import { MapPin, SquarePen, X } from "lucide-react";
import { EntityIcon, AddressesIcon } from "../ui/EntityIcons";
import { EntityLogoUpload } from "../ui/EntityLogoUpload";
import { useSearchParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { patchStoredOrg, refreshSession } from "../lib/auth";
import { notifyOrgDataChanged } from "../lib/org-events";
import { companyFormFromOrg, companyPayload, type CompanyForm } from "../lib/org";
import { uploadCompanyLogo, uploadOrgLogo } from "../lib/upload-logo";
import { useAppSnackbar } from "../lib/app-snackbar";
import { countryCatalogFallback } from "../lib/country-catalog-fallback";
import {
  COUNTRY_DIAL_CODES,
  dialCodeForCountry,
  findCountryOption,
  isIndiaCountry,
  withCountryDialCode,
  type CountryOption as CountryCatalogOption,
} from "../lib/country-options";
import {
  applyRegisteredOfficeMirrors,
  copyAddress,
  emptyAddress,
  shouldMirrorRegisteredOffice,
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
import ConfirmDialog from "../ui/ConfirmDialog";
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
  const canEdit = permissions.includes("company.manage");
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
  const [highlightMissing, setHighlightMissing] = useState(false);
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
  const useRegisteredForBoth = sameAsRegistered.headquarters && sameAsRegistered.corporate;
  const [editingSection, setEditingSection] = useState<"details" | "location" | "addresses" | null>(
    null,
  );

  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!orgForm.logoFile) {
      setLocalPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(orgForm.logoFile);
    setLocalPreviewUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [orgForm.logoFile]);

  const logoPreview = localPreviewUrl || orgForm.logoUrl;

  const catalogCountries = countries as unknown as CountryCatalogOption[];

  const selectedCountry = useMemo(
    () => findCountryOption(catalogCountries, orgForm.country),
    [catalogCountries, orgForm.country],
  );

  const timezoneOptions = useMemo(() => {
    const zones = new Set<string>();
    if (selectedCountry?.timezones?.length) {
      for (const zone of selectedCountry.timezones) zones.add(zone);
    }
    if (orgForm.timezone) zones.add(orgForm.timezone);
    if (zones.size === 0 && selectedCountry?.defaultTimezone) {
      zones.add(selectedCountry.defaultTimezone);
    }
    return Array.from(zones);
  }, [selectedCountry, orgForm.timezone]);

  const onCountryChange = (countryCodeOrName: string) => {
    if (!countryCodeOrName) {
      setOrgForm((prev) => ({ ...prev, country: "", timezone: "" }));
      return;
    }
    const match = findCountryOption(catalogCountries, countryCodeOrName);
    if (!match) {
      setOrgForm((prev) => ({ ...prev, country: countryCodeOrName }));
      return;
    }
    const previousDial = dialCodeForCountry(catalogCountries, orgForm.country);
    const nextDial = match.dialCode || COUNTRY_DIAL_CODES[match.code.toUpperCase()] || null;
    setOrgForm((prev) => ({
      ...prev,
      country: match.name,
      timezone: match.defaultTimezone,
      phone: withCountryDialCode(prev.phone, previousDial, nextDial),
    }));
  };

  const countrySelectValue =
    selectedCountry?.code ?? (orgForm.country.trim() ? orgForm.country : "");
  const orphanCountry = orgForm.country.trim() && !selectedCountry ? orgForm.country.trim() : null;

  const isEditingDetails = !readOnly && editingSection === "details";
  const isEditingLocation = !readOnly && editingSection === "location";
  const isEditingAddresses = !readOnly && editingSection === "addresses";

  const detailsReadOnly = readOnly || !isEditingDetails;
  const locationReadOnly = readOnly || !isEditingLocation;

  const addressesRef = useRef<HTMLDivElement>(null);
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
      const sameAs = {
        headquarters: shouldMirrorRegisteredOffice(next.registeredOffice, next.headquarters),
        corporate: shouldMirrorRegisteredOffice(next.registeredOffice, next.corporate),
      };
      const mirrored = applyRegisteredOfficeMirrors(next.registeredOffice, next, sameAs);
      const nextWithMirrors = { ...next, ...mirrored };
      setEditing(body.data);
      setForm(nextWithMirrors);
      setSameAsRegistered(sameAs);
      setReadOnly(mode === "view" || !canEdit);
      setEditingSection(mode === "edit" ? initialSection : null);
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
        addressesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [editingSection]);

  const orgDirty =
    JSON.stringify(companyPayload(orgForm)) !== orgBaseline || Boolean(orgForm.logoFile);
  const dirty = Boolean(form && !readOnly && (snapshot(form, countries) !== baseline || orgDirty));
  dirtyRef.current = dirty;
  savingRef.current = saving;

  const startSectionEdit = (section: "details" | "location" | "addresses") => {
    if (!canEdit || saving || (editingSection && editingSection !== section)) {
      return;
    }
    setEditingSection(section);
    setReadOnly(false);
  };

  const renderSectionActions = (section: "details" | "location" | "addresses") => {
    if (!canEdit) {
      return null;
    }
    if (editingSection === section) {
      return (
        <div className="company-card-header-actions">
          <button
            type="button"
            className="btn-secondary company-cancel-btn"
            onClick={(e) => {
              e.stopPropagation();
              cancelEdit();
            }}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="button"
            className={`btn-primary company-save-btn${saving ? " is-busy" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              void onSave();
            }}
            disabled={saving}
          >
            Save
          </button>
        </div>
      );
    }
    return (
      <button
        type="button"
        className="btn-secondary company-section-edit-btn"
        disabled={Boolean(editingSection) || saving}
        onClick={(e) => {
          e.stopPropagation();
          startSectionEdit(section);
        }}
      >
        <SquarePen size={14} aria-hidden />
        Edit
      </button>
    );
  };

  const restoreSavedState = () => {
    if (!editing) {
      return;
    }
    const savedForm = formFromCompany(editing);
    const savedSameAs = {
      headquarters: shouldMirrorRegisteredOffice(
        savedForm.registeredOffice,
        savedForm.headquarters,
      ),
      corporate: shouldMirrorRegisteredOffice(savedForm.registeredOffice, savedForm.corporate),
    };
    const mirrored = applyRegisteredOfficeMirrors(
      savedForm.registeredOffice,
      savedForm,
      savedSameAs,
    );
    setForm({ ...savedForm, ...mirrored });
    setSameAsRegistered(savedSameAs);
    setFields({});
    setHighlightMissing(false);
    if (organization) {
      setOrgForm(companyFormFromOrg(organization));
    }
  };

  const cancelEdit = () => {
    if (!editing || saving) {
      return;
    }
    if (dirty) {
      setPendingCompanyId(null);
      setConfirmClose(true);
      return;
    }
    setEditingSection(null);
    setReadOnly(!canEdit);
    restoreSavedState();
    setConfirmClose(false);
    setPendingCompanyId(null);
  };

  const discardUnsaved = () => {
    const nextId = pendingCompanyId;
    setConfirmClose(false);
    setPendingCompanyId(null);
    setEditingSection(null);
    setReadOnly(true);
    restoreSavedState();
    if (nextId) {
      const next = companies?.find((row) => row.id === nextId);
      if (next) {
        void openModal(next, canEdit ? "edit" : "view");
      }
    }
  };

  const onSave = async () => {
    if (!editing || !form || saving || readOnly || !canEdit) {
      return;
    }
    if ((!editingSection || editingSection === "details") && !orgForm.legalName.trim()) {
      setHighlightMissing(true);
      showError("Entity name is required.");
      return;
    }
    setHighlightMissing(false);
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
        const sameAs = {
          headquarters: shouldMirrorRegisteredOffice(next.registeredOffice, next.headquarters),
          corporate: shouldMirrorRegisteredOffice(next.registeredOffice, next.corporate),
        };
        setEditing(body.data);
        setForm(next);
        setBaseline(snapshot(next, countries));
        setSameAsRegistered(sameAs);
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
      const sameAs = {
        headquarters: shouldMirrorRegisteredOffice(next.registeredOffice, next.headquarters),
        corporate: shouldMirrorRegisteredOffice(next.registeredOffice, next.corporate),
      };
      const mirrored = applyRegisteredOfficeMirrors(next.registeredOffice, next, sameAs);
      const nextWithMirrors = { ...next, ...mirrored };
      setEditing(body.data);
      setForm(nextWithMirrors);
      setBaseline(snapshot(nextWithMirrors, countries));
      setOrgForm({ ...nextOrgForm, logoFile: null });
      setOrgBaseline(JSON.stringify(companyPayload({ ...nextOrgForm, logoFile: null })));
      setSameAsRegistered(sameAs);
      setFields({});
      setEditingSection(null);
      setReadOnly(true);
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
      ...applyRegisteredOfficeMirrors(registeredOffice, form, sameAsRegistered),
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

  const setAllAddressMirrors = (enabled: boolean) => {
    if (!form) {
      return;
    }
    setSameAsRegistered({ headquarters: enabled, corporate: enabled });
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
            <div
              className={`company-fields ${!isEditingDetails ? "is-readonly" : ""}`}
              id="entity-details-fold"
            >
              <SettingsFold
                title="Company details"
                subtitle="Basic information about your organization."
                icon={<EntityIcon size={20} color="currentColor" />}
                actions={renderSectionActions("details")}
                alwaysShowActions={canEdit}
                defaultOpen={false}
                openWhen={isEditingDetails}
                nested
              >
                <fieldset
                  className="company-block company-block-with-logo"
                  disabled={detailsReadOnly}
                >
                  <legend className="sr-only">Company details</legend>
                  <div className="company-fields-col w-full min-w-0">
                    <div className="grid-2 company-details-grid grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5 w-full">
                      {isEditingDetails ? (
                        <label className="min-w-0 w-full">
                          <span className="field-label">
                            Entity Name
                            <span className="req" aria-hidden="true">
                              *
                            </span>
                          </span>
                          <input
                            value={orgForm.legalName}
                            onChange={(e) => setOrgForm({ ...orgForm, legalName: e.target.value })}
                            placeholder="Enter entity name"
                            required
                            aria-required
                            aria-invalid={highlightMissing && !orgForm.legalName.trim()}
                            className={
                              highlightMissing && !orgForm.legalName.trim()
                                ? "is-invalid"
                                : undefined
                            }
                          />
                        </label>
                      ) : (
                        <div className="company-field-view min-w-0 w-full">
                          <span className="field-label">Entity Name</span>
                          <div className="company-static-value">
                            {orgForm.legalName.trim() || <span className="is-empty">—</span>}
                          </div>
                        </div>
                      )}
                      {isEditingDetails ? (
                        <label className="min-w-0 w-full">
                          <span className="field-label">CIN</span>
                          <input
                            value={orgForm.cin}
                            onChange={(e) =>
                              setOrgForm({ ...orgForm, cin: e.target.value.toUpperCase() })
                            }
                            placeholder={
                              isIndiaCountry(orgForm.country)
                                ? "e.g. U12345MH2020PTC123456"
                                : "e.g. Corporate / Registration ID"
                            }
                          />
                        </label>
                      ) : (
                        <div className="company-field-view min-w-0 w-full">
                          <span className="field-label">CIN</span>
                          <div className="company-static-value">
                            {orgForm.cin.trim() || <span className="is-empty">—</span>}
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="company-details-row grid-2 grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5 w-full">
                      {isEditingDetails ? (
                        <label className="min-w-0 w-full">
                          <span className="field-label">Industry</span>
                          <input
                            value={orgForm.industry}
                            onChange={(e) => setOrgForm({ ...orgForm, industry: e.target.value })}
                            placeholder="e.g. Technology, Retail, Healthcare"
                          />
                        </label>
                      ) : (
                        <div className="company-field-view min-w-0 w-full">
                          <span className="field-label">Industry</span>
                          <div className="company-static-value">
                            {orgForm.industry.trim() || <span className="is-empty">—</span>}
                          </div>
                        </div>
                      )}
                      {isEditingDetails ? (
                        <label className="min-w-0 w-full">
                          <span className="field-label">Parent Company</span>
                          <input
                            value={form.parentCompanyName}
                            onChange={(e) => {
                              setForm({ ...form, parentCompanyName: e.target.value });
                            }}
                            placeholder="e.g. Parent entity or holding company"
                          />
                        </label>
                      ) : (
                        <div className="company-field-view min-w-0 w-full">
                          <span className="field-label">Parent Company</span>
                          <div className="company-static-value">
                            {form.parentCompanyName.trim() || <span className="is-empty">—</span>}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  <aside className="company-logo-col">
                    <EntityLogoUpload
                      previewUrl={logoPreview}
                      readOnly={detailsReadOnly}
                      onPicked={(file) => {
                        setOrgForm({ ...orgForm, logoFile: file, logoUrl: null });
                      }}
                      onRemove={() => setOrgForm({ ...orgForm, logoFile: null, logoUrl: null })}
                      onError={(message) => (message ? showError(message) : undefined)}
                    />
                  </aside>
                </fieldset>
              </SettingsFold>
            </div>

            <div
              className={`company-fields ${!isEditingLocation ? "is-readonly" : ""}`}
              id="entity-location-fold"
            >
              <SettingsFold
                title="Location"
                subtitle="Primary office locations of your organization."
                icon={<MapPin size={20} color="currentColor" />}
                actions={renderSectionActions("location")}
                alwaysShowActions={canEdit}
                defaultOpen={false}
                openWhen={isEditingLocation}
                nested
              >
                <fieldset className="company-block" disabled={locationReadOnly}>
                  <legend className="sr-only">Location</legend>
                  <div className="location-fields-grid">
                    {isEditingLocation ? (
                      <label>
                        <span className="field-label">
                          Country of Incorporation
                          <span className="req" aria-hidden="true">
                            *
                          </span>
                        </span>
                        <Select
                          value={countrySelectValue}
                          onChange={onCountryChange}
                          disabled={locationReadOnly}
                          placeholder="Select country"
                          options={[
                            { value: "", label: "Select country" },
                            ...(orphanCountry
                              ? [{ value: orphanCountry, label: orphanCountry }]
                              : []),
                            ...countries.map((country) => ({
                              value: country.code,
                              label: country.name,
                            })),
                          ]}
                        />
                      </label>
                    ) : (
                      <div className="company-field-view">
                        <span className="field-label">Country of Incorporation</span>
                        <div className="company-static-value">
                          {selectedCountry?.name || orgForm.country.trim() || (
                            <span className="is-empty">—</span>
                          )}
                        </div>
                      </div>
                    )}
                    {isEditingLocation ? (
                      <label>
                        <span className="field-label">Country of Operation</span>
                        <Select
                          value={orgForm.operatingCountry}
                          onChange={(next) => {
                            setOrgForm({ ...orgForm, operatingCountry: next });
                          }}
                          disabled={locationReadOnly}
                          placeholder="Select country"
                          options={[
                            { value: "", label: "Select country" },
                            ...countries.map((country) => ({
                              value: country.code,
                              label: country.name,
                            })),
                          ]}
                        />
                      </label>
                    ) : (
                      <div className="company-field-view">
                        <span className="field-label">Country of Operation</span>
                        <div className="company-static-value">
                          {findCountryOption(catalogCountries, orgForm.operatingCountry)?.name ||
                            orgForm.operatingCountry.trim() || <span className="is-empty">—</span>}
                        </div>
                      </div>
                    )}
                    {isEditingLocation ? (
                      <label>
                        <span className="field-label">
                          Timezone
                          {orgForm.country ? (
                            <span className="req" aria-hidden="true">
                              *
                            </span>
                          ) : null}
                        </span>
                        <Select
                          value={orgForm.timezone}
                          onChange={(next) => {
                            setOrgForm({ ...orgForm, timezone: next });
                          }}
                          disabled={locationReadOnly}
                          placeholder="Select timezone"
                          options={[
                            { value: "", label: "Select timezone" },
                            ...timezoneOptions.map((zone) => ({ value: zone, label: zone })),
                          ]}
                        />
                      </label>
                    ) : (
                      <div className="company-field-view">
                        <span className="field-label">Timezone</span>
                        <div className="company-static-value">
                          {orgForm.timezone.trim() || <span className="is-empty">—</span>}
                        </div>
                      </div>
                    )}
                    {isEditingLocation ? (
                      <label>
                        <span className="field-label">City</span>
                        <input
                          value={orgForm.city}
                          onChange={(e) => {
                            setOrgForm({ ...orgForm, city: e.target.value });
                          }}
                          placeholder="e.g. Mumbai"
                          readOnly={locationReadOnly}
                        />
                      </label>
                    ) : (
                      <div className="company-field-view">
                        <span className="field-label">City</span>
                        <div className="company-static-value">
                          {orgForm.city.trim() || <span className="is-empty">—</span>}
                        </div>
                      </div>
                    )}
                    {isEditingLocation ? (
                      <label>
                        <span className="field-label">PIN code</span>
                        <input
                          value={orgForm.postalCode}
                          onChange={(e) => {
                            setOrgForm({ ...orgForm, postalCode: e.target.value });
                          }}
                          placeholder="6 digits"
                          readOnly={locationReadOnly}
                        />
                      </label>
                    ) : (
                      <div className="company-field-view">
                        <span className="field-label">PIN code</span>
                        <div className="company-static-value">
                          {orgForm.postalCode.trim() || <span className="is-empty">—</span>}
                        </div>
                      </div>
                    )}
                    {isEditingLocation ? (
                      <label>
                        <span className="field-label">Address</span>
                        <input
                          value={orgForm.addressLine1}
                          onChange={(e) => {
                            setOrgForm({ ...orgForm, addressLine1: e.target.value });
                          }}
                          placeholder="Street address, building, suite"
                          readOnly={locationReadOnly}
                        />
                      </label>
                    ) : (
                      <div className="company-field-view">
                        <span className="field-label">Address</span>
                        <div className="company-static-value">
                          {orgForm.addressLine1.trim() || <span className="is-empty">—</span>}
                        </div>
                      </div>
                    )}
                    {isEditingLocation ? (
                      <label>
                        <span className="field-label">Address line 2</span>
                        <input
                          value={orgForm.addressLine2}
                          onChange={(e) => {
                            setOrgForm({ ...orgForm, addressLine2: e.target.value });
                          }}
                          placeholder="Optional"
                          readOnly={locationReadOnly}
                        />
                      </label>
                    ) : (
                      <div className="company-field-view">
                        <span className="field-label">Address line 2</span>
                        <div className="company-static-value">
                          {orgForm.addressLine2.trim() || <span className="is-empty">—</span>}
                        </div>
                      </div>
                    )}
                  </div>
                </fieldset>
              </SettingsFold>
            </div>

            <div
              ref={addressesRef}
              className={`company-fields ${!isEditingAddresses ? "is-readonly" : ""}`}
              id="entity-addresses-fold"
            >
              <SettingsFold
                title="Addresses"
                subtitle="Registered and operational addresses."
                icon={<AddressesIcon size={20} color="currentColor" />}
                actions={renderSectionActions("addresses")}
                alwaysShowActions={canEdit}
                defaultOpen={false}
                openWhen={isEditingAddresses}
                nested
              >
                <AddressSection
                  title="Registered office"
                  prefix="registeredOffice"
                  value={form.registeredOffice}
                  countries={countries}
                  fields={fields}
                  readOnly={!canEdit || !isEditingAddresses}
                  isMirrored={false}
                  isEditing={isEditingAddresses}
                  highlightMissing={Boolean(entitySetupGap?.length)}
                  onChange={updateRegisteredOffice}
                />
                {isEditingAddresses ? (
                  <div className="company-registered-mirror-row">
                    <label className="checkbox-row company-same-as company-registered-all-mirror">
                      <input
                        type="checkbox"
                        checked={useRegisteredForBoth}
                        onChange={(event) => {
                          setAllAddressMirrors(event.target.checked);
                        }}
                        disabled={!canEdit || !isEditingAddresses}
                      />
                      Use registered office for headquarters and corporate address
                    </label>
                  </div>
                ) : null}
                <AddressSection
                  title="Headquarters"
                  prefix="headquarters"
                  value={form.headquarters}
                  countries={countries}
                  fields={fields}
                  readOnly={!canEdit || !isEditingAddresses}
                  isMirrored={sameAsRegistered.headquarters}
                  sameAsRegistered={sameAsRegistered.headquarters}
                  isEditing={isEditingAddresses}
                  onSameAsRegisteredChange={(enabled) => {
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
                  readOnly={!canEdit || !isEditingAddresses}
                  isMirrored={sameAsRegistered.corporate}
                  sameAsRegistered={sameAsRegistered.corporate}
                  isEditing={isEditingAddresses}
                  onSameAsRegisteredChange={(enabled) => {
                    setAddressMirror("corporate", enabled);
                  }}
                  onChange={(corporate) => {
                    setSameAsRegistered((current) => ({ ...current, corporate: false }));
                    setForm({ ...form, corporate });
                  }}
                />
              </SettingsFold>
            </div>
          </div>
        </form>
      ) : null}

      <ConfirmDialog
        open={confirmClose}
        title="Discard unsaved changes?"
        description="You have unsaved changes. Are you sure you want to discard them?"
        confirmLabel="Discard changes"
        cancelLabel="Continue editing"
        danger
        onConfirm={discardUnsaved}
        onClose={() => {
          setConfirmClose(false);
          setPendingCompanyId(null);
        }}
      />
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
  const countryDisplay = country?.name || value.country.trim();
  const stateDisplay =
    states.find((state) => state.code === value.state || state.name === value.state)?.name ||
    value.state.trim();

  return (
    <div className="company-address-block">
      <div className="company-address-head">
        <span
          className={`address-pill-badge ${prefix === "registeredOffice" ? "is-registered" : ""}`}
        >
          {title}
        </span>
        {isEditing && onSameAsRegisteredChange ? (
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
        ) : !isEditing && isMirrored ? (
          <span className="address-mirrored-tag">Same as registered office</span>
        ) : null}
      </div>
      <fieldset className="company-address-fields" disabled={fieldsLocked}>
        <legend className="sr-only">{title}</legend>
        {isEditing ? (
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
              className="complete-address-input"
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
        ) : (
          <div className="company-field-view">
            <span className="field-label">Complete address</span>
            <div className="company-static-value">
              {value.addressLine.trim() || <span className="is-empty">—</span>}
            </div>
          </div>
        )}
        <div className="grid-2">
          {isEditing ? (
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
          ) : (
            <div className="company-field-view">
              <span className="field-label">
                {title === "Registered office" ? "Country of Incorporation" : "Country"}
              </span>
              <div className="company-static-value">
                {countryDisplay || <span className="is-empty">—</span>}
              </div>
            </div>
          )}
          {isEditing ? (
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
            </label>
          ) : (
            <div className="company-field-view">
              <span className="field-label">State</span>
              <div className="company-static-value">
                {stateDisplay || <span className="is-empty">—</span>}
              </div>
            </div>
          )}
        </div>
        <div className="grid-2">
          {isEditing ? (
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
          ) : (
            <div className="company-field-view">
              <span className="field-label">City</span>
              <div className="company-static-value">
                {value.city.trim() || <span className="is-empty">—</span>}
              </div>
            </div>
          )}
          {isEditing ? (
            <label>
              <span className="field-label">PIN code</span>
              <input
                value={value.postalCode}
                onChange={(event) => {
                  onChange({ ...value, postalCode: event.target.value });
                }}
                placeholder="6 digits"
                readOnly={fieldsLocked}
                aria-invalid={Boolean(error("postalCode"))}
              />
              {error("postalCode") ? (
                <span className="field-error">{error("postalCode")}</span>
              ) : null}
            </label>
          ) : (
            <div className="company-field-view">
              <span className="field-label">PIN code</span>
              <div className="company-static-value">
                {value.postalCode.trim() || <span className="is-empty">—</span>}
              </div>
            </div>
          )}
        </div>
      </fieldset>
    </div>
  );
}
