import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { submitHandler } from "../../lib/catalog";
import Button from "../../ui/Button";
import AdminPageHeader from "../admin/AdminPageHeader";
import { usePlatform } from "../admin/PlatformContext";
import type { SmtpForm } from "../admin/utils";

const snapshot = (value: SmtpForm) =>
  JSON.stringify({
    host: value.host,
    port: value.port,
    username: value.username,
    password: value.password,
    fromEmail: value.fromEmail,
    fromName: value.fromName,
  });

export default function EmailSettingsPage() {
  const { smtp, setSmtp, setNotice, setError } = usePlatform();
  const [testEmail, setTestEmail] = useState("");
  const [testing, setTesting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(smtp);

  useEffect(() => {
    if (!editing) {
      setDraft(smtp);
    }
  }, [smtp, editing]);

  const dirty = useMemo(
    () => editing && snapshot(draft) !== snapshot(smtp),
    [draft, editing, smtp],
  );
  const canEdit = smtp.isEditable;

  const onSave = submitHandler(async () => {
    if (!canEdit || !dirty) {
      return;
    }
    const body = await api<{ success: true; message: string }>("/api/platform/smtp", {
      method: "PUT",
      body: JSON.stringify({
        host: draft.host,
        port: Number(draft.port),
        username: draft.username,
        password: draft.password || undefined,
        fromEmail: draft.fromEmail,
        fromName: draft.fromName,
      }),
    });
    setNotice(body.message);
    setSmtp({ ...draft, password: "", passwordSet: true });
    setDraft((current) => ({ ...current, password: "", passwordSet: true }));
    setEditing(false);
  }, setError);

  const onCancel = () => {
    setDraft(smtp);
    setEditing(false);
  };

  const onTest = submitHandler(async () => {
    setTesting(true);
    try {
      const body = await api<{ success: true; message: string }>("/api/platform/smtp/test", {
        method: "POST",
        body: JSON.stringify({
          to: testEmail.trim(),
          host: canEdit && editing ? draft.host : undefined,
          port: canEdit && editing ? Number(draft.port) : undefined,
          username: canEdit && editing ? draft.username : undefined,
          password: canEdit && editing && draft.password ? draft.password : undefined,
          fromEmail: canEdit && editing ? draft.fromEmail : undefined,
          fromName: canEdit && editing ? draft.fromName : undefined,
        }),
      });
      setNotice(body.message);
    } finally {
      setTesting(false);
    }
  }, setError);

  const fieldsLocked = !canEdit || !editing;
  const value = editing ? draft : smtp;
  const setField = (patch: Partial<SmtpForm>) => setDraft((current) => ({ ...current, ...patch }));

  return (
    <>
      <AdminPageHeader
        title="Email delivery"
        description="SMTP used to send invitations and other organization email."
        actions={
          canEdit && !editing ? (
            <Button type="button" className="admin-btn-primary" onClick={() => setEditing(true)}>
              Edit
            </Button>
          ) : canEdit && editing ? (
            <>
              <Button type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
              {dirty ? (
                <Button type="submit" form="smtp-settings-form" className="admin-btn-primary">
                  Save changes
                </Button>
              ) : null}
            </>
          ) : null
        }
      />

      <div className="admin-page-body">
        <p className="admin-inline-note">
          {smtp.isEditable
            ? "Stored in the organization database. Required for entity invitations."
            : "Configured from environment variables. Those values take precedence and cannot be edited here."}
        </p>

        <form id="smtp-settings-form" className="admin-card admin-form-card" onSubmit={onSave}>
          <div className="admin-form-section">
            <div className="admin-form-section-head">
              <h2>SMTP server</h2>
              {canEdit && !editing ? (
                <Button type="button" variant="ghost" onClick={() => setEditing(true)}>
                  Edit
                </Button>
              ) : !canEdit ? (
                <Button type="button" variant="ghost" disabled>
                  Edit
                </Button>
              ) : null}
            </div>
            <div className="admin-field-grid">
              <label className="admin-field">
                <span>Host</span>
                <input
                  value={value.host}
                  onChange={(event) => setField({ host: event.target.value })}
                  required
                  disabled={fieldsLocked}
                />
              </label>
              <label className="admin-field">
                <span>Port</span>
                <input
                  value={value.port}
                  onChange={(event) => setField({ port: event.target.value })}
                  required
                  disabled={fieldsLocked}
                />
              </label>
            </div>
          </div>

          <div className="admin-form-section">
            <h2>Sender</h2>
            <div className="admin-field-grid">
              <label className="admin-field">
                <span>Sender email</span>
                <input
                  type="email"
                  value={value.fromEmail}
                  onChange={(event) => setField({ fromEmail: event.target.value })}
                  required
                  disabled={fieldsLocked}
                />
              </label>
              <label className="admin-field">
                <span>Sender name</span>
                <input
                  value={value.fromName}
                  onChange={(event) => setField({ fromName: event.target.value })}
                  required
                  disabled={fieldsLocked}
                />
              </label>
            </div>
          </div>

          <div className="admin-form-section">
            <h2>Authentication</h2>
            <p className="admin-help">Optional, but recommended for most mail providers.</p>
            <div className="admin-field-grid">
              <label className="admin-field">
                <span>Username</span>
                <input
                  value={value.username}
                  onChange={(event) => setField({ username: event.target.value })}
                  required
                  disabled={fieldsLocked}
                />
              </label>
              <label className="admin-field">
                <span>Password</span>
                <input
                  type="password"
                  value={value.password}
                  onChange={(event) => setField({ password: event.target.value })}
                  required={!smtp.passwordSet && canEdit && editing}
                  autoComplete="new-password"
                  disabled={fieldsLocked}
                  placeholder={smtp.passwordSet ? "Unchanged" : undefined}
                />
              </label>
            </div>
          </div>

          {canEdit && editing ? (
            <div className="admin-form-footer">
              <Button type="button" variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
              {dirty ? (
                <Button type="submit" className="admin-btn-primary">
                  Save changes
                </Button>
              ) : null}
            </div>
          ) : null}
        </form>

        <form className="admin-card admin-form-card admin-test-card" onSubmit={onTest}>
          <div className="admin-form-section">
            <h2>Test SMTP</h2>
            <p className="admin-help">
              Send a test message to confirm delivery. Uses saved settings, or the values above if
              you have unsaved changes.
            </p>
            <label className="admin-field admin-test-field">
              <span>Recipient email</span>
              <div className="admin-test-row">
                <input
                  type="email"
                  value={testEmail}
                  onChange={(event) => setTestEmail(event.target.value)}
                  placeholder="Recipient email"
                  required
                />
                <Button type="submit" className="admin-btn-primary" disabled={testing}>
                  {testing ? "Sending…" : "Send test email"}
                </Button>
              </div>
            </label>
          </div>
        </form>
      </div>
    </>
  );
}
