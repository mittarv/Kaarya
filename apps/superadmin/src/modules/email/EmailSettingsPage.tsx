import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../lib/api";
import { submitHandler } from "../../lib/catalog";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";
import {
  IconChevronDown,
  IconEye,
  IconEyeOff,
  IconInfo,
  IconSend,
  IconTrash,
} from "../admin/icons";
import { usePlatform } from "../admin/PlatformContext";
import type { SmtpForm } from "../admin/utils";

type MessageTemplate = {
  id: string;
  title: string;
  description: string;
  enabled: boolean;
  subject: string;
  body: string;
};

const DEFAULT_TEMPLATES: MessageTemplate[] = [
  {
    id: "invite",
    title: "Invitation to join",
    description: "Sent when someone is invited as an admin or employee.",
    enabled: true,
    subject: "You've been invited to join {{organization}} on Kaarya",
    body: "Hi {{name}},\n\nYou have been invited to join {{organization}} on Kaarya.\n\nClick the link below to get started:\n{{action_url}}",
  },
  {
    id: "signin_code",
    title: "Sign-in code (Required)",
    description: "One-time password for email OTP logins and verification.",
    enabled: true,
    subject: "Your sign-in code for Kaarya",
    body: "Hi {{name}},\n\nYour one-time sign-in code is: {{code}}\n\nThis code expires in 10 minutes.",
  },
  {
    id: "leave_status",
    title: "Leave request status",
    description: "Sent to the employee when their leave request is approved or rejected.",
    enabled: true,
    subject: "Your leave request has been updated",
    body: "Hi {{name}},\n\nYour leave request for {{dates}} has been {{status}} by {{manager}}.",
  },
  {
    id: "payslip",
    title: "Monthly payslip published",
    description: "Sent on the payroll release date with payslip link.",
    enabled: true,
    subject: "Your payslip for {{month}} is ready",
    body: "Hi {{name}},\n\nYour payslip for {{month}} is now available for download.\n\nView payslip: {{action_url}}",
  },
];

export default function EmailSettingsPage() {
  const { smtp, setNotice, setError, reloadSmtp } = usePlatform();
  const [activeTab, setActiveTab] = useState<"server" | "notifications">("server");

  // Form state for Email server tab
  const [draft, setDraft] = useState<SmtpForm & { encryption: string }>(() => ({
    ...smtp,
    password: "",
    encryption: Number(smtp.port) === 465 ? "TLS" : Number(smtp.port) === 25 ? "None" : "STARTTLS",
  }));
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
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
    if (!canEdit || !dirty) return;
    setSaving(true);
    try {
      const body = await api<{ success: true; message: string }>("/api/platform/smtp", {
        method: "PUT",
        body: JSON.stringify({
          host: draft.host.trim(),
          port: Number(draft.port),
          username: draft.username.trim(),
          password: draft.password.trim() ? draft.password.trim() : undefined,
          fromEmail: draft.fromEmail.trim(),
          fromName: draft.fromName.trim(),
        }),
      });
      setNotice(body.message || "Email server settings saved successfully.");
      await reloadSmtp();
      setShowPassword(false);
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

  const onClearSmtp = async () => {
    if (!canEdit || !smtp.storedInDatabase) return;
    setClearing(true);
    setError("");
    try {
      const body = await api<{ success: true; message: string }>("/api/platform/smtp", {
        method: "DELETE",
      });
      setNotice(body.message || "SMTP settings cleared.");
      await reloadSmtp();
      setShowPassword(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not clear SMTP settings.");
    } finally {
      setClearing(false);
    }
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
        <h1 className="email-page-title">Emails & notifications</h1>
        <p className="email-page-subtitle">
          Set up the email server and configure outgoing message delivery.
        </p>
      </div>

      {/* Tabs */}
      <div className="email-tabs-bar">
        <button
          type="button"
          className={`email-tab-button ${activeTab === "server" ? "is-active" : ""}`}
          onClick={() => setActiveTab("server")}
        >
          Email server
        </button>
        <button
          type="button"
          className={`email-tab-button ${activeTab === "notifications" ? "is-active" : ""}`}
          onClick={() => setActiveTab("notifications")}
        >
          Notifications
          <span
            style={{
              fontSize: "11px",
              marginLeft: "6px",
              padding: "2px 6px",
              background: "rgba(99, 102, 241, 0.12)",
              color: "#4f46e5",
              borderRadius: "9999px",
              fontWeight: 500,
            }}
          >
            Coming soon
          </span>
        </button>
      </div>

      {activeTab === "server" ? (
        <>
          {/* Tab 1: Email Server (SMTP) */}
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
                    readOnly={!canEdit}
                    disabled={!canEdit}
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
                    readOnly={!canEdit}
                    disabled={!canEdit}
                  />
                </div>
              </div>

              {/* Row 2: Encryption * and Username * */}
              <div className="email-form-row">
                <div className="email-form-col">
                  <label className="email-label">
                    Encryption <span className="email-star">*</span>
                  </label>
                  <div className="email-select-container">
                    <select
                      className="email-select-field"
                      value={draft.encryption}
                      onChange={(e) => setField({ encryption: e.target.value })}
                      disabled={!canEdit}
                    >
                      <option value="STARTTLS">STARTTLS</option>
                      <option value="TLS">SSL/TLS</option>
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
                    readOnly={!canEdit}
                    disabled={!canEdit}
                  />
                </div>
              </div>

              {/* Row 3: Password * with Replace button */}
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
                      placeholder={
                        draft.passwordSet ? "•••••••• (unchanged)" : "Enter SMTP password"
                      }
                      readOnly={!canEdit}
                      disabled={!canEdit}
                      required={!draft.passwordSet && canEdit}
                    />
                    {draft.password ? (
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
                    ) : null}
                  </div>
                  {canEdit ? (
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
                    readOnly={!canEdit}
                    disabled={!canEdit}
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
                    readOnly={!canEdit}
                    disabled={!canEdit}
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
                {canEdit && dirty ? (
                  <>
                    <span className="email-footer-v-divider" />
                    <span className="email-unsaved-text">You have unsaved changes.</span>
                  </>
                ) : null}
              </div>

              {canEdit ? (
                <div className="email-footer-right-group">
                  <button
                    type="button"
                    className="email-discard-button"
                    onClick={onDiscard}
                    disabled={!dirty || saving}
                  >
                    Discard
                  </button>
                  <button
                    type="submit"
                    className={`email-save-button ${dirty ? "is-active" : ""}`}
                    disabled={!dirty || saving}
                  >
                    {saving ? "Saving…" : "Save changes"}
                  </button>
                </div>
              ) : null}
            </div>
          </form>

          {/* Danger zone for clearing custom SMTP */}
          {canEdit && smtp.storedInDatabase ? (
            <div
              className="email-settings-card"
              style={{
                marginTop: "1.5rem",
                border: "1px solid #fee2e2",
                background: "#fff",
              }}
            >
              <div className="email-card-head">
                <h2 className="email-card-title" style={{ color: "#dc2626" }}>
                  Danger zone
                </h2>
                <p className="email-card-subtitle">
                  Clear custom SMTP settings and return to default configuration.
                </p>
              </div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  paddingTop: "0.5rem",
                  flexWrap: "wrap",
                  gap: "1rem",
                }}
              >
                <div>
                  <strong style={{ fontSize: "0.95rem", color: "#1f2937" }}>
                    Clear custom SMTP settings
                  </strong>
                  <p style={{ margin: "0.25rem 0 0", fontSize: "0.85rem", color: "#6b7280" }}>
                    Permanently deletes the stored SMTP configuration for this instance.
                  </p>
                </div>
                <Button
                  type="button"
                  className="admin-btn-danger"
                  disabled={clearing || saving}
                  onClick={() => void onClearSmtp()}
                >
                  <IconTrash width={15} height={15} style={{ marginRight: 6 }} />
                  {clearing ? "Clearing…" : "Clear settings"}
                </Button>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        /* Tab 2: Notifications (Message Templates) - Read-only with coming soon banner */
        <div className="email-settings-card">
          <div className="email-card-head">
            <h2 className="email-card-title">Message templates</h2>
            <p className="email-card-subtitle">Built-in notification messages sent to users.</p>
          </div>

          <div
            style={{
              margin: "0 0 1.25rem",
              padding: "0.75rem 1rem",
              background: "rgba(99, 102, 241, 0.08)",
              border: "1px solid rgba(99, 102, 241, 0.2)",
              borderRadius: "8px",
              display: "flex",
              gap: "0.5rem",
              alignItems: "center",
              fontSize: "0.85rem",
              color: "#4338ca",
            }}
          >
            <IconInfo width={16} height={16} style={{ flexShrink: 0 }} />
            <span>
              Notification template customization will be available in an upcoming release. System
              default templates are currently active and managed by the system.
            </span>
          </div>

          {/* Table Header Bar */}
          <div className="email-templates-header-strip">
            <span className="email-strip-title">Message</span>
            <span className="email-strip-title">Send by email</span>
          </div>

          {/* Template Rows */}
          <div className="email-templates-list">
            {DEFAULT_TEMPLATES.map((tmpl) => (
              <div key={tmpl.id} className="email-template-item-row">
                <div className="email-template-info">
                  <span className="email-template-title">{tmpl.title}</span>
                  <p className="email-template-desc">{tmpl.description}</p>
                </div>

                <div className="email-template-actions">
                  <label
                    className="figma-ios-toggle"
                    style={{ cursor: "not-allowed", opacity: 0.7 }}
                    title="Template management is managed by system defaults"
                  >
                    <input
                      type="checkbox"
                      checked={tmpl.enabled}
                      disabled
                      readOnly
                      aria-label={`${tmpl.title} status`}
                    />
                    <span className="figma-ios-toggle-slider" />
                  </label>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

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
