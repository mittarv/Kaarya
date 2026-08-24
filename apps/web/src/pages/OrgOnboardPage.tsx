import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { track } from "../lib/analytics";
import { api } from "../lib/api";
import { logout, patchStoredOrg, readUser, refreshSession } from "../lib/auth";
import { applyColorScheme } from "../lib/colors";
import { companyFormFromOrg, companyPayload, emptyCompanyForm, type CompanyForm } from "../lib/org";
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
    const org = user?.memberships?.[0]?.organization;
    if (org?.colorScheme) {
      applyColorScheme(user?.colorScheme || org.colorScheme);
    }
    if (org?.id) {
      localStorage.setItem("hrms_org", org.id);
    }
    void api<{ success: true; data: Workspace }>("/api/org/workspace")
      .then((body) => {
        setWorkspace(body.data);
        setForm(companyFormFromOrg(body.data.organization));
        if (body.data.role !== "org_admin" || body.data.organization.onboardingComplete) {
          navigate("/app", { replace: true });
        }
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Could not load organization."),
      );
  }, [navigate, user?.colorScheme, user?.memberships?.[0]?.organization.id]);

  const onContinue = submitHandler(async () => {
    if (!form.cin.trim()) {
      setError("CIN is required.");
      return;
    }
    if (!form.legalName.trim()) {
      setError("Legal name is required.");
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
      await refreshSession();
      navigate("/app");
    } finally {
      setSaving(false);
    }
  }, setError);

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
          <p className="eyebrow">Company details + CIN</p>
          <h1>Finish setting up {workspace?.organization.name || "your organization"}.</h1>
          <p className="lede">
            Legal name and CIN are required before you can open the dashboard. Other details are
            saved and restored if you leave and come back.
          </p>
        </header>
        <form className="card" onSubmit={onContinue} noValidate>
          <CompanyFields
            value={form}
            onChange={setForm}
            onError={setError}
            required={["cin", "legalName"]}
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
