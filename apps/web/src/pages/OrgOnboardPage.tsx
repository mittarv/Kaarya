import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { track } from "../lib/analytics";
import { api } from "../lib/api";
import {
  logout,
  patchStoredOrg,
  readUser,
  refreshSession,
  userOrgPath,
  workspaceScheme,
} from "../lib/auth";
import { setupStepSection } from "../lib/org-routes";
import { useAppSnackbar } from "../lib/app-snackbar";
import { applyColorScheme } from "../lib/colors";
import {
  clearCompanyDetailsDraft,
  readCompanyDetailsDraft,
  writeCompanyDetailsDraft,
} from "../lib/company-details-draft";
import { companyFormFromOrg, companyPayload, emptyCompanyForm, type CompanyForm } from "../lib/org";
import { uploadOrgLogo } from "../lib/upload-logo";
import { isIndiaCountry } from "../lib/country-options";
import type { OrgSetupProgress, Workspace } from "../lib/types";
import { submitHandler } from "../lib/catalog";
import Button from "../ui/Button";
import CompanyFields from "../ui/CompanyFields";
import LoadingMark from "../ui/LoadingMark";
import SiteHeader from "../ui/SiteHeader";

export default function OrgOnboardPage() {
  const navigate = useNavigate();
  const { showError, showSuccess } = useAppSnackbar();
  const user = readUser();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const [form, setForm] = useState<CompanyForm>(emptyCompanyForm());
  const [saving, setSaving] = useState(false);
  const orgId = user?.memberships?.[0]?.organization.id ?? "";
  const showErrorRef = useRef(showError);
  showErrorRef.current = showError;

  useEffect(() => {
    track("admin_signup_company_details_started");
  }, []);

  useEffect(() => {
    const org = user?.memberships?.[0]?.organization;
    if (!org) {
      return;
    }
    applyColorScheme(workspaceScheme(user));
    if (org.id) {
      localStorage.setItem("hrms_org", org.id);
    }
  }, [orgId]);

  useEffect(() => {
    if (!orgId) {
      return;
    }
    setWorkspaceLoading(true);
    void api<{ success: true; data: Workspace }>("/api/org/workspace")
      .then((body) => {
        setWorkspace(body.data);
        const fromOrg = companyFormFromOrg(body.data.organization);
        const draft = readCompanyDetailsDraft(body.data.organization.id);
        // Prefer saved org fields; fill empty fields from abandoned draft.
        setForm(
          draft
            ? {
                ...fromOrg,
                legalName: fromOrg.legalName || draft.legalName,
                industry: fromOrg.industry || draft.industry,
                website: fromOrg.website || draft.website,
                phone: fromOrg.phone || draft.phone,
                timezone: fromOrg.timezone || draft.timezone,
                currency: fromOrg.currency || draft.currency,
                country: fromOrg.country || draft.country,
                city: fromOrg.city || draft.city,
                addressLine1: fromOrg.addressLine1 || draft.addressLine1,
                addressLine2: fromOrg.addressLine2 || draft.addressLine2,
                postalCode: fromOrg.postalCode || draft.postalCode,
                taxId: fromOrg.taxId || draft.taxId,
                registrationNumber: fromOrg.registrationNumber || draft.registrationNumber,
                cin: fromOrg.cin || draft.cin,
                fiscalYearStartMonth: fromOrg.fiscalYearStartMonth || draft.fiscalYearStartMonth,
                logoUrl: fromOrg.logoUrl || draft.logoUrl,
                logoFile: null,
              }
            : fromOrg,
        );
        if (body.data.role !== "org_admin" || body.data.organization.onboardingComplete) {
          navigate(userOrgPath(readUser()), { replace: true });
        }
      })
      .catch((err) =>
        showErrorRef.current(err instanceof Error ? err.message : "Could not load organization."),
      )
      .finally(() => setWorkspaceLoading(false));
  }, [navigate, orgId]);

  const onContinue = submitHandler(async () => {
    if (!form.legalName.trim()) {
      showError("Legal name is required.");
      return;
    }
    if (isIndiaCountry(form.country) && !form.cin.trim()) {
      showError("CIN is required for Indian organizations.");
      return;
    }
    if (!form.country.trim()) {
      showError("Country is required.");
      return;
    }
    if (!form.addressLine1.trim()) {
      showError("Address is required.");
      return;
    }
    if (!form.logoUrl && !form.logoFile) {
      showError("Organization logo is required.");
      return;
    }
    setSaving(true);
    try {
      let logoUrl = form.logoUrl;
      if (form.logoFile) {
        logoUrl = await uploadOrgLogo(form.logoFile);
        setForm((current) => ({ ...current, logoUrl, logoFile: null }));
        patchStoredOrg({ logoUrl });
      }
      await api("/api/org/profile", {
        method: "PATCH",
        body: JSON.stringify({ ...companyPayload(form), onboardingComplete: true }),
      });
      patchStoredOrg({
        onboardingComplete: true,
        cin: form.cin.trim(),
        legalName: form.legalName.trim(),
      });
      clearCompanyDetailsDraft();
      await refreshSession();
      showSuccess("Organization setup complete.");
      try {
        const setup = await api<{ success: true; data: OrgSetupProgress }>(
          "/api/org/setup-progress",
        );
        const next = setup.data.nextStep;
        navigate(userOrgPath(readUser(), next ? setupStepSection(next.href) : ""));
      } catch {
        navigate(userOrgPath(readUser()));
      }
    } finally {
      setSaving(false);
    }
  }, showError);

  const organizationId = workspace?.organization.id || orgId;

  if (workspaceLoading && !workspace) {
    return <LoadingMark label="Loading organization…" fullPage showText />;
  }

  return (
    <div className="app-shell org-workspace">
      <SiteHeader
        badge={
          workspace?.organization.name ||
          user?.memberships?.[0]?.organization.name ||
          "Organization"
        }
        cta={
          <Button
            variant="ghost"
            onClick={() => {
              logout();
              navigate("/", { replace: true });
            }}
          >
            Sign out
          </Button>
        }
      />
      <main className="app-main">
        <header className="app-hero">
          <p className="eyebrow">Company details</p>
          <h1>Finish setting up {workspace?.organization.name || "your organization"}.</h1>
          <p className="lede">
            Legal name and organization logo are required before you can open the dashboard
            {isIndiaCountry(form.country) ? ", and CIN is required for Indian organizations" : ""}.
            Other details are saved and restored if you leave and come back.
          </p>
        </header>
        <form className="card" onSubmit={onContinue} noValidate>
          <CompanyFields
            value={form}
            onChange={(next) => {
              setForm(next);
              if (organizationId) writeCompanyDetailsDraft(organizationId, next);
            }}
            onError={showError}
            required={
              isIndiaCountry(form.country) ? ["cin", "legalName", "logo"] : ["legalName", "logo"]
            }
          />
          <div className="hero-actions">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save and continue"}
            </Button>
          </div>
        </form>
      </main>
    </div>
  );
}
