import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { readUser, saveSession, getToken } from "../lib/auth";
import { submitHandler } from "../lib/catalog";
import { personDisplayName } from "../lib/display-name";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";

type SelfProfile = {
  firstName: string;
  lastName: string;
  email: string;
  employeeNumber: string | null;
  roleSlug?: string;
  profileComplete: boolean;
  missingFields: string[];
  profile: Record<string, string | null>;
};

export default function OrgProfilePage({
  roleName,
  onError,
  onUserNameChange,
}: {
  roleName?: string;
  onError: (value: string) => void;
  onUserNameChange?: (name: string) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState<Record<string, string>>({});
  const [snapshot, setSnapshot] = useState<Record<string, string>>({});
  const [meta, setMeta] = useState<SelfProfile | null>(null);
  const [editing, setEditing] = useState(false);
  const orgName = readUser()?.memberships?.[0]?.organization.name;

  useEffect(() => {
    void api<{ success: true; data: SelfProfile }>("/api/org/me/profile")
      .then((body) => {
        setMeta(body.data);
        setForm({
          firstName: body.data.firstName || "",
          lastName: body.data.lastName || "",
          ...Object.fromEntries(
            Object.entries(body.data.profile).map(([key, value]) => [key, value || ""]),
          ),
        });
        setSnapshot({
          firstName: body.data.firstName || "",
          lastName: body.data.lastName || "",
          ...Object.fromEntries(
            Object.entries(body.data.profile).map(([key, value]) => [key, value || ""]),
          ),
        });
        setEditing(false);
      })
      .catch((err) => onError(err instanceof Error ? err.message : "Could not load profile."))
      .finally(() => setLoading(false));
  }, [onError]);

  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));

  const onSave = submitHandler(async () => {
    if (!editing) return;
    setSaving(true);
    setNotice("");
    try {
      const body = await api<{
        success: true;
        message: string;
        data: { firstName?: string; lastName?: string; email?: string; phone?: string | null };
      }>("/api/org/me/profile", {
        method: "PATCH",
        body: JSON.stringify({
          firstName: form.firstName,
          lastName: form.lastName,
          phone: form.phone,
          dateOfBirth: form.dateOfBirth,
          gender: form.gender,
          nationality: form.nationality || null,
          maritalStatus: form.maritalStatus || null,
          personalEmail: form.personalEmail || null,
          bloodGroup: form.bloodGroup || null,
          emergencyContactName: form.emergencyContactName,
          emergencyContactPhone: form.emergencyContactPhone,
          emergencyContactRelation: form.emergencyContactRelation || null,
          addressLine1: form.addressLine1,
          addressLine2: form.addressLine2 || null,
          city: form.city,
          state: form.state || null,
          postalCode: form.postalCode || null,
          country: form.country,
        }),
      });

      const token = getToken();
      const user = readUser();
      if (token && user) {
        const next = {
          ...user,
          firstName: body.data.firstName || form.firstName,
          lastName: body.data.lastName || form.lastName,
          phone: body.data.phone ?? form.phone,
        };
        saveSession(token, next);
        onUserNameChange?.(
          personDisplayName(next.firstName, next.lastName, orgName, next.email),
        );
      }
      setMeta((current) =>
        current
          ? {
              ...current,
              firstName: body.data.firstName || form.firstName,
              lastName: body.data.lastName || form.lastName,
            }
          : current,
      );
      setSnapshot({ ...form });
      setEditing(false);
      setNotice(body.message || "Profile saved.");
    } finally {
      setSaving(false);
    }
  }, onError);

  const onCancel = () => {
    setForm({ ...snapshot });
    setEditing(false);
    setNotice("");
  };

  if (loading) {
    return <LoadingMark label="Loading your profile" />;
  }

  return (
    <div className="org-stack">
      <header className="app-hero">
        <p className="eyebrow">My Space</p>
        <h1>Profile</h1>
        <p className="lede">
          {meta
            ? `${meta.email}${meta.employeeNumber ? ` · ${meta.employeeNumber}` : ""}${
                roleName ? ` · ${roleName}` : ""
              }`
            : "View and update your personal details."}
        </p>
      </header>

      <form
        className={`card ${editing ? "" : "is-readonly"}`}
        onSubmit={(event) => {
          if (!editing) {
            event.preventDefault();
            return;
          }
          void onSave(event);
        }}
      >
        <div className="company-profile-head">
          <div className="god-section-head">
            <h2>Identity</h2>
            <p className="hint">Name is shown across the workspace. Email stays as your sign-in.</p>
          </div>
          <div className="page-header-actions">
            {editing ? (
              <>
                <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saving} className={saving ? "is-busy" : ""}>
                  {saving ? "Saving…" : "Save profile"}
                </Button>
              </>
            ) : (
              <Button type="button" onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
          </div>
        </div>
        <div className="grid-2">
          <label>
            First name
            <input
              value={form.firstName || ""}
              onChange={(e) => set("firstName", e.target.value)}
              readOnly={!editing}
              required
            />
          </label>
          <label>
            Last name
            <input
              value={form.lastName || ""}
              onChange={(e) => set("lastName", e.target.value)}
              readOnly={!editing}
              required
            />
          </label>
        </div>
        <label>
          Email
          <input value={meta?.email || ""} disabled />
        </label>

        <div className="god-section-head" style={{ marginTop: "0.5rem" }}>
          <h2>Personal details</h2>
          <p className="hint">Keep these current so HR and emergencies can reach you.</p>
        </div>
        <div className="grid-2">
          <label>
            Phone *
            <input
              value={form.phone || ""}
              onChange={(e) => set("phone", e.target.value)}
              readOnly={!editing}
              required
            />
          </label>
          <label>
            Date of birth *
            <input
              type="date"
              value={form.dateOfBirth || ""}
              onChange={(e) => set("dateOfBirth", e.target.value)}
              readOnly={!editing}
              required
            />
          </label>
        </div>
        <div className="grid-2">
          <label>
            Gender *
            <select
              value={form.gender || ""}
              onChange={(e) => set("gender", e.target.value)}
              disabled={!editing}
              required
            >
              <option value="">Select</option>
              <option value="female">Female</option>
              <option value="male">Male</option>
              <option value="non_binary">Non-binary</option>
              <option value="unspecified">Prefer not to say</option>
            </select>
          </label>
          <label>
            Personal email
            <input
              type="email"
              value={form.personalEmail || ""}
              onChange={(e) => set("personalEmail", e.target.value)}
              readOnly={!editing}
            />
          </label>
        </div>
        <label>
          Address *
          <input
            value={form.addressLine1 || ""}
            onChange={(e) => set("addressLine1", e.target.value)}
            readOnly={!editing}
            required
          />
        </label>
        <label>
          Address line 2
          <input
            value={form.addressLine2 || ""}
            onChange={(e) => set("addressLine2", e.target.value)}
            readOnly={!editing}
          />
        </label>
        <div className="grid-2">
          <label>
            City *
            <input
              value={form.city || ""}
              onChange={(e) => set("city", e.target.value)}
              readOnly={!editing}
              required
            />
          </label>
          <label>
            State
            <input
              value={form.state || ""}
              onChange={(e) => set("state", e.target.value)}
              readOnly={!editing}
            />
          </label>
        </div>
        <div className="grid-2">
          <label>
            Postal code
            <input
              value={form.postalCode || ""}
              onChange={(e) => set("postalCode", e.target.value)}
              readOnly={!editing}
            />
          </label>
          <label>
            Country *
            <input
              value={form.country || ""}
              onChange={(e) => set("country", e.target.value)}
              readOnly={!editing}
              required
            />
          </label>
        </div>
        <div className="grid-2">
          <label>
            Emergency contact *
            <input
              value={form.emergencyContactName || ""}
              onChange={(e) => set("emergencyContactName", e.target.value)}
              readOnly={!editing}
              required
            />
          </label>
          <label>
            Emergency phone *
            <input
              value={form.emergencyContactPhone || ""}
              onChange={(e) => set("emergencyContactPhone", e.target.value)}
              readOnly={!editing}
              required
            />
          </label>
        </div>
        <label>
          Relationship
          <input
            value={form.emergencyContactRelation || ""}
            onChange={(e) => set("emergencyContactRelation", e.target.value)}
            readOnly={!editing}
          />
        </label>
        {notice ? <p className="notice">{notice}</p> : null}
      </form>
    </div>
  );
}
