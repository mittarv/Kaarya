import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { submitHandler } from "../../lib/catalog";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";
import { IconChevronDown, IconEye, IconEyeOff, IconInfo, IconSend } from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";
import type { SmtpForm } from "../admin/utils";

export default function EmailSettingsPage() {
  const { smtp, setNotice, setError, reloadSmtp } = usePlatform();

  // Form state for Email server tab
  const [draft, setDraft] = useState<SmtpForm & { encryption: string }>(() => ({
    ...smtp,
    password: "",
    encryption: Number(smtp.port) === 465 ? "TLS" : Number(smtp.port) === 25 ? "None" : "STARTTLS",
  }));
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  // Test email state
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    setDraft({
      ...smtp,
      password: "",
      encryption:
        Number(smtp.port) === 465 ? "TLS" : Number(smtp.port) === 25 ? "None" : "STARTTLS",
    });
  }, [smtp]);

  const canEdit = smtp.isEditable;
  const fieldsLocked = !canEdit || !editing;
  const dirty = useMemo(() => {
    if (!canEdit) return false;
    return (
      draft.host !== smtp.host ||
      draft.port !== smtp.port ||
      draft.username !== smtp.username ||
      Boolean(draft.password.trim()) ||
      draft.fromEmail !== smtp.fromEmail ||
      draft.fromName !== smtp.fromName
    );
  }, [canEdit, draft, smtp]);

  const setField = (patch: Partial<SmtpForm & { encryption?: string }>) => {
    setDraft((current) => {
      const next = { ...current, ...patch };
      // Auto-set standard ports if encryption changes
      if (patch.encryption && !patch.port) {
        if (patch.encryption === "TLS") next.port = "465";
        else if (patch.encryption === "None") next.port = "25";
        else next.port = "587";
      }
      return next;
    });
  };

  const onSave = submitHandler(async () => {
    if (!canEdit || !editing || !dirty) return;
    setSaving(true);
    try {
      const body = await api<{ success: true; message: string }>("/api/platform/smtp", {
        method: "PUT",
        body: JSON.stringify({
          host: draft.host.trim(),
          port: Number(draft.port),
          encryption: draft.encryption,
          username: draft.username.trim(),
          password: draft.password.trim() ? draft.password.trim() : undefined,
          fromEmail: draft.fromEmail.trim(),
          fromName: draft.fromName.trim(),
        }),
      });
      setNotice(body.message || "Email server settings saved successfully.");
      await reloadSmtp();
      setShowPassword(false);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }, setError);

  const onDiscard = () => {
    setDraft({
      ...smtp,
      password: "",
      encryption:
        Number(smtp.port) === 465 ? "TLS" : Number(smtp.port) === 25 ? "None" : "STARTTLS",
    });
    setShowPassword(false);
  };

  const handleSendTest = async () => {
    if (!testEmail.trim()) return;
    setError("");
    setTesting(true);
    try {
      const body = await api<{ success: true; message: string }>("/api/platform/smtp/test", {
        method: "POST",
        body: JSON.stringify({
          to: testEmail.trim(),
          host: canEdit ? draft.host : undefined,
          port: canEdit ? Number(draft.port) : undefined,
          username: canEdit ? draft.username : undefined,
          password: canEdit && draft.password.trim() ? draft.password.trim() : undefined,
          fromEmail: canEdit ? draft.fromEmail : undefined,
          fromName: canEdit ? draft.fromName : undefined,
        }),
      });
      setNotice(body.message || `Test email sent to ${testEmail.trim()}.`);
      setTestModalOpen(false);
      setTestEmail("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send test email.");
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="email-page-container">
      {/* Page Header */}
      <div className="email-page-header">
        <h1 className="email-page-title">Email</h1>
        <p className="email-page-subtitle">
          Set up the email server and configure outgoing message delivery.
        </p>
      </div>

      {/* Email Server (SMTP) Form Card */}
      <form className="email-settings-card" onSubmit={onSave}>
        <div className="email-card-head">
          <h2 className="email-card-title">Email server (SMTP)</h2>
          <p className="email-card-subtitle">
            Invitations, sign-in codes and reminders are sent through this server.
          </p>
        </div>

        {!canEdit ? (
          <div
            style={{
              margin: "0 0 1.25rem",
              padding: "0.75rem 1rem",
              background: "rgba(59, 130, 246, 0.08)",
              border: "1px solid rgba(59, 130, 246, 0.2)",
              borderRadius: "8px",
              display: "flex",
              gap: "0.5rem",
              alignItems: "center",
              fontSize: "0.85rem",
              color: "#1e40af",
            }}
          >
            <IconInfo width={16} height={16} style={{ flexShrink: 0 }} />
            <span>
              Configured from environment variables. Those values take precedence and cannot be
              edited here.
            </span>
          </div>
        ) : null}

        <div className="email-form-stack">
          {/* Row 1: Host * and Port * */}
          <div className="email-form-row">
            <div className="email-form-col">
              <label className="email-label">
                Host <span className="email-star">*</span>
              </label>
              <input
                type="text"
                className="email-input-field"
                value={draft.host}
                onChange={(e) => setField({ host: e.target.value })}
                placeholder="smtp.example.com"
                required
                readOnly={fieldsLocked}
                disabled={fieldsLocked}
              />
            </div>
            <div className="email-form-col">
              <label className="email-label">
                Port <span className="email-star">*</span>
              </label>
              <input
                type="number"
                className="email-input-field"
                value={draft.port}
                onChange={(e) => setField({ port: e.target.value })}
                placeholder="587"
                required
                min={1}
                max={65535}
                readOnly={fieldsLocked}
                disabled={fieldsLocked}
              />
            </div>
          </div>

          {/* Row 2: Encryption * and Username * */}
          <div className="email-form-row">
            <div className="email-form-col">
              <label className="email-label">
                Encryption <span className="email-star">*</span>
              </label>
              <div className="email-select-wrap">
                <select
                  className="email-input-field email-select-field"
                  value={draft.encryption}
                  onChange={(e) => setField({ encryption: e.target.value })}
                  disabled={fieldsLocked}
                >
                  <option value="STARTTLS">STARTTLS</option>
                  <option value="TLS">TLS</option>
                  <option value="None">None</option>
                </select>
                <IconChevronDown width={15} height={15} className="email-select-chevron" />
              </div>
            </div>
            <div className="email-form-col">
              <label className="email-label">
                Username <span className="email-star">*</span>
              </label>
              <input
                type="text"
                className="email-input-field"
                value={draft.username}
                onChange={(e) => setField({ username: e.target.value })}
                placeholder="no-reply@example.com"
                required
                readOnly={fieldsLocked}
                disabled={fieldsLocked}
              />
            </div>
          </div>

          {/* Row 3: Password * with Replace button & persistent eye icon */}
          <div className="email-form-col email-full-width">
            <label className="email-label">
              Password {!draft.passwordSet ? <span className="email-star">*</span> : null}
            </label>
            <div className="email-password-input-group">
              <div className="email-password-wrap">
                <input
                  ref={passwordInputRef}
                  type={showPassword ? "text" : "password"}
                  className="email-input-field email-password-field"
                  value={draft.password}
                  onChange={(e) => {
                    setField({ password: e.target.value });
                  }}
                  autoComplete="new-password"
                  placeholder="Enter your password"
                  readOnly={fieldsLocked}
                  disabled={fieldsLocked}
                  required={!draft.passwordSet && canEdit}
                />
                <button
                  type="button"
                  className="email-eye-btn"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? (
                    <IconEye width={17} height={17} />
                  ) : (
                    <IconEyeOff width={17} height={17} />
                  )}
                </button>
              </div>
              {canEdit && editing ? (
                <button
                  type="button"
                  className="email-replace-button"
                  onClick={() => {
                    setField({ password: "" });
                    passwordInputRef.current?.focus();
                  }}
                >
                  Replace
                </button>
              ) : null}
            </div>
            <p className="email-hint-text">
              Stored encrypted. It can&apos;t be viewed again after saving.
            </p>
          </div>

          {/* Row 4: Sender name * and Sender address * */}
          <div className="email-form-row">
            <div className="email-form-col">
              <label className="email-label">
                Sender name <span className="email-star">*</span>
              </label>
              <input
                type="text"
                className="email-input-field"
                value={draft.fromName}
                onChange={(e) => setField({ fromName: e.target.value })}
                placeholder="Kaarya"
                required
                readOnly={fieldsLocked}
                disabled={fieldsLocked}
              />
            </div>
            <div className="email-form-col">
              <label className="email-label">
                Sender address <span className="email-star">*</span>
              </label>
              <input
                type="email"
                className="email-input-field"
                value={draft.fromEmail}
                onChange={(e) => setField({ fromEmail: e.target.value })}
                placeholder="notifications@example.com"
                required
                readOnly={fieldsLocked}
                disabled={fieldsLocked}
              />
            </div>
          </div>
        </div>

        {/* Footer Bar */}
        <div className="email-card-footer-bar">
          <div className="email-footer-left-group">
            <button
              type="button"
              className="email-send-test-button"
              onClick={() => setTestModalOpen(true)}
            >
              <IconSend width={15} height={15} />
              <span>Send test email</span>
            </button>
            {canEdit && editing && dirty ? (
              <>
                <span className="email-footer-v-divider" />
                <span className="email-unsaved-text">You have unsaved changes.</span>
              </>
            ) : null}
          </div>

          {canEdit ? (
            <div className="email-footer-right-group">
              {editing ? (
                <>
                  <button
                    type="button"
                    className="email-discard-button"
                    onClick={() => {
                      onDiscard();
                      setEditing(false);
                    }}
                    disabled={saving}
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className={`email-save-button ${dirty ? "is-active" : ""}`}
                    disabled={!dirty || saving}
                  >
                    {saving ? "Saving…" : "Save changes"}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="email-save-button is-active"
                  onClick={() => setEditing(true)}
                >
                  Edit
                </button>
              )}
            </div>
          ) : null}
        </div>
      </form>

      {/* Test Email Modal */}
      {testModalOpen ? (
        <AdminModal
          title="Send test email"
          subtitle="Send a test message using current SMTP settings to verify inbox delivery."
          size="md"
          onClose={() => setTestModalOpen(false)}
          footer={
            <>
              <Button type="button" variant="ghost" onClick={() => setTestModalOpen(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                className="admin-btn-primary"
                disabled={testing || !testEmail.trim()}
                onClick={() => void handleSendTest()}
              >
                {testing ? "Sending…" : "Send test email"}
              </Button>
            </>
          }
        >
          <div className="admin-field" style={{ margin: "8px 0" }}>
            <span
              style={{
                fontSize: "13px",
                fontWeight: 600,
                color: "#334155",
                marginBottom: "6px",
                display: "block",
              }}
            >
              Recipient email address *
            </span>
            <input
              type="email"
              className="email-input-field"
              value={testEmail}
              onChange={(e) => setTestEmail(e.target.value)}
              placeholder="admin@example.com"
              required
              autoFocus
            />
          </div>
        </AdminModal>
      ) : null}
    </div>
  );
}
