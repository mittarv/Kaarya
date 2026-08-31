import { useEffect, useState } from "react";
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
import { applyColorScheme } from "../lib/colors";
import {
  clearCompanyDetailsDraft,
  readCompanyDetailsDraft,
  writeCompanyDetailsDraft,
} from "../lib/company-details-draft";
import { companyFormFromOrg, companyPayload, emptyCompanyForm, type CompanyForm } from "../lib/org";
import { isIndiaCountry } from "../lib/country-options";
import type { Workspace } from "../lib/types";
import { submitHandler } from "../lib/catalog";
import Button from "../ui/Button";
import CompanyFields from "../ui/CompanyFields";
import SiteHeader from "../ui/SiteHeader";

export default function OrgOnboardPage() {
  const navigate = useNavigate();
  const user = readUser();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [form, setForm] = useState<CompanyForm>(emptyCompanyForm());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    track("admin_signup_company_details_started");
    const current = readUser();
    const scheme = workspaceScheme(current);
    if (scheme) {
      applyColorScheme(scheme);
    }
    const org = current?.memberships?.[0]?.organization;
    if (org?.id) {
      localStorage.setItem("hrms_org", org.id);
    }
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
                logoDataUrl: null,
              }
            : fromOrg,
        );
        if (body.data.role !== "org_admin" || body.data.organization.onboardingComplete) {
          navigate(userOrgPath(user), { replace: true });
        }
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Could not load organization."),
      );
  }, [navigate, user?.memberships?.[0]?.organization.id]);

  const onContinue = submitHandler(async () => {
    if (!form.legalName.trim()) {
      setError("Legal name is required.");
      return;
    }
    if (isIndiaCountry(form.country) && !form.cin.trim()) {
      setError("CIN is required for Indian organizations.");
      return;
    }
    if (!form.country.trim()) {
      setError("Country is required.");
      return;
    }
    setSaving(true);
    try {
      if (form.logoDataUrl) {
        const logo = await api<{ success: true; data: { logoUrl: string } }>(
          "/api/org/profile/logo",
          {
            method: "POST",
            body: JSON.stringify({ dataUrl: form.logoDataUrl }),
          },
        );
        patchStoredOrg({ logoUrl: logo.data.logoUrl });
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
      navigate(userOrgPath(user));
    } finally {
      setSaving(false);
    }
  }, setError);

  const organizationId =
    workspace?.organization.id || user?.memberships?.[0]?.organization.id || "";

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
              navigate("/login");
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
            Legal name is required before you can open the dashboard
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
            onError={setError}
            required={isIndiaCountry(form.country) ? ["cin", "legalName"] : ["legalName"]}
          />
          {error ? (
            <p className="error" role="alert" aria-live="assertive">
              {error}
            </p>
          ) : null}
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
