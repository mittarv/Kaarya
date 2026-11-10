import { useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";
import { submitHandler } from "../../lib/catalog";
import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";
import {
  IconChevronDown,
  IconEye,
  IconEyeOff,
  IconPencil,
  IconSend,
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
    body: "Hi {{name}},\n\nYou've been invited to join {{organization}}. Click the link below to get started:\n\n{{action_url}}\n\nBest,\nThe {{organization}} Team",
  },
  {
    id: "signin",
    title: "Sign-in code",
    description: "Sent when someone signs in with email. Required.",
    enabled: true,
    subject: "Your sign-in code for {{organization}}",
    body: "Hi {{name}},\n\nYour sign-in verification code is: {{code}}\n\nThis code will expire in 10 minutes.",
  },
  {
    id: "policy",
    title: "Policy published",
    description: "Asks employees to read a new or updated policy.",
    enabled: true,
    subject: "New company policy published: {{policy_title}}",
    body: "Hi {{name}},\n\nA new policy has been published for {{organization}}: {{policy_title}}.\n\nPlease review and acknowledge the document here: {{action_url}}",
  },
  {
    id: "ack_reminder",
    title: "Acknowledgement reminder",
    description: "Reminds people who haven't acknowledged a policy.",
    enabled: true,
    subject: "Reminder: Policy acknowledgement pending",
    body: "Hi {{name}},\n\nThis is a friendly reminder to review and acknowledge {{policy_title}} for {{organization}}.\n\nLink: {{action_url}}",
  },
  {
    id: "suspended",
    title: "Entity suspended",
    description: "Tells entity admins their entity has been suspended.",
    enabled: true,
    subject: "Important notice: Entity {{entity_name}} has been suspended",
    body: "Hi {{name}},\n\nYour entity workspace {{entity_name}} has been temporarily suspended. Please contact platform administrators for assistance.",
  },
];

export default function EmailSettingsPage() {
  const { smtp, setSmtp, setNotice, setError } = usePlatform();
  const [activeTab, setActiveTab] = useState<"server" | "notifications">("server");

  // Form state for Email server tab
  const [draft, setDraft] = useState<SmtpForm & { encryption: string }>(() => ({
    ...smtp,
    encryption: Number(smtp.port) === 465 ? "TLS" : Number(smtp.port) === 25 ? "None" : "STARTTLS",
  }));
  const [showPassword, setShowPassword] = useState(false);
  const [isReplacingPassword, setIsReplacingPassword] = useState(false);
  const [saving, setSaving] = useState(false);

  // Test email state
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [testing, setTesting] = useState(false);

  // Notification templates state
  const [templates, setTemplates] = useState<MessageTemplate[]>(DEFAULT_TEMPLATES);
  const [editingTemplate, setEditingTemplate] = useState<MessageTemplate | null>(null);
  const [templateSubject, setTemplateSubject] = useState("");
  const [templateBody, setTemplateBody] = useState("");

  useEffect(() => {
    setDraft({
      ...smtp,
      encryption: Number(smtp.port) === 465 ? "TLS" : Number(smtp.port) === 25 ? "None" : "STARTTLS",
    });
  }, [smtp]);

  const canEdit = smtp.isEditable;
  const dirty = useMemo(() => {
    if (!canEdit) return false;
    return (
      draft.host !== smtp.host ||
      draft.port !== smtp.port ||
      draft.username !== smtp.username ||
      draft.password !== smtp.password ||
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
          password: draft.password ? draft.password : undefined,
          fromEmail: draft.fromEmail.trim(),
          fromName: draft.fromName.trim(),
        }),
      });
      setNotice(body.message || "Email server settings saved successfully.");
      setSmtp({ ...draft, passwordSet: Boolean(draft.password || smtp.passwordSet) });
      setDraft((current) => ({ ...current, passwordSet: Boolean(draft.password || smtp.passwordSet) }));
      setIsReplacingPassword(false);
      setShowPassword(false);
    } finally {
      setSaving(false);
    }
  }, setError);

  const onDiscard = () => {
    setDraft({
      ...smtp,
      encryption: Number(smtp.port) === 465 ? "TLS" : Number(smtp.port) === 25 ? "None" : "STARTTLS",
    });
    setIsReplacingPassword(false);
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
          host: draft.host,
          port: Number(draft.port),
          username: draft.username,
          password: draft.password ? draft.password : undefined,
          fromEmail: draft.fromEmail,
          fromName: draft.fromName,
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

  const toggleTemplate = (id: string) => {
    setTemplates((prev) =>
      prev.map((t) => (t.id === id ? { ...t, enabled: !t.enabled } : t)),
    );
  };

  const openEditTemplate = (tmpl: MessageTemplate) => {
    setEditingTemplate(tmpl);
    setTemplateSubject(tmpl.subject);
    setTemplateBody(tmpl.body);
  };

  const saveTemplateEdit = () => {
    if (!editingTemplate) return;
    setTemplates((prev) =>
      prev.map((t) =>
        t.id === editingTemplate.id
          ? { ...t, subject: templateSubject, body: templateBody }
          : t,
      ),
    );
    setNotice(`Updated template "${editingTemplate.title}".`);
    setEditingTemplate(null);
  };

  return (
    <div className="email-page-container">
      {/* Page Header */}
      <div className="email-page-header">
        <h1 className="email-page-title">Emails & notifications</h1>
        <p className="email-page-subtitle">
          Set up the email server and choose which messages are sent.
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
        </button>
      </div>

      {activeTab === "server" ? (
        /* Tab 1: Email Server (SMTP) */
        <form className="email-settings-card" onSubmit={onSave}>
          <div className="email-card-head">
            <h2 className="email-card-title">Email server (SMTP)</h2>
            <p className="email-card-subtitle">
              Invitations, sign-in codes and reminders are sent through this server.
            </p>
          </div>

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
                  placeholder="smtp.mittarv.com"
                  required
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
                  >
                    <option value="STARTTLS">STARTTLS</option>
                    <option value="TLS">SSL/TLS</option>
                    <option value="None">None</option>
                  </select>
                  <IconChevronDown
                    width={15}
                    height={15}
                    className="email-select-chevron"
                  />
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
                  placeholder="no-reply@mittarv.com"
                  required
                />
              </div>
            </div>

            {/* Row 3: Password * with Replace button */}
            <div className="email-form-col email-full-width">
              <label className="email-label">
                Password <span className="email-star">*</span>
              </label>
              <div className="email-password-input-group">
                <div className="email-password-wrap">
                  <input
                    type={showPassword ? "text" : "password"}
                    className="email-input-field email-password-field"
                    value={draft.password}
                    onChange={(e) => {
                      setIsReplacingPassword(true);
                      setField({ password: e.target.value });
                    }}
                    autoComplete="new-password"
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
                <button
                  type="button"
                  className="email-replace-button"
                  onClick={() => {
                    setIsReplacingPassword(true);
                    setField({ password: "" });
                  }}
                >
                  Replace
                </button>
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
                  placeholder="Karya"
                  required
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
                  placeholder="no-reply@mittarv.com"
                  required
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
              {dirty ? (
                <>
                  <span className="email-footer-v-divider" />
                  <span className="email-unsaved-text">You have unsaved changes.</span>
                </>
              ) : null}
            </div>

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
          </div>
        </form>
      ) : (
        /* Tab 2: Notifications (Message Templates) */
        <div className="email-settings-card">
          <div className="email-card-head">
            <h2 className="email-card-title">Message templates</h2>
            <p className="email-card-subtitle">
              Manage and customize the email messages sent to users.
            </p>
          </div>

          {/* Table Header Bar */}
          <div className="email-templates-header-strip">
            <span className="email-strip-title">Message</span>
            <span className="email-strip-title">Send by email</span>
          </div>

          {/* Template Rows */}
          <div className="email-templates-list">
            {templates.map((tmpl) => (
              <div key={tmpl.id} className="email-template-item-row">
                <div className="email-template-info">
                  <span className="email-template-title">{tmpl.title}</span>
                  <p className="email-template-desc">{tmpl.description}</p>
                </div>

                <div className="email-template-actions">
                  {/* iOS Toggle */}
                  <label className="figma-ios-toggle">
                    <input
                      type="checkbox"
                      checked={tmpl.enabled}
                      onChange={() => toggleTemplate(tmpl.id)}
                    />
                    <span className="figma-ios-toggle-slider" />
                  </label>

                  {/* Edit Template Button */}
                  <button
                    type="button"
                    className="email-edit-template-button"
                    onClick={() => openEditTemplate(tmpl)}
                  >
                    <IconPencil width={14} height={14} />
                    <span>Edit template</span>
                  </button>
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

      {/* Edit Template Modal */}
      {editingTemplate ? (
        <AdminModal
          title={`Edit template: ${editingTemplate.title}`}
          subtitle="Customize the email subject line and content body."
          size="lg"
          onClose={() => setEditingTemplate(null)}
          footer={
            <>
              <Button type="button" variant="ghost" onClick={() => setEditingTemplate(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                className="admin-btn-primary"
                onClick={saveTemplateEdit}
              >
                Save template
              </Button>
            </>
          }
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
            <div className="admin-field">
              <span style={{ fontSize: "13px", fontWeight: 600, color: "#334155" }}>
                Subject line
              </span>
              <input
                type="text"
                className="email-input-field"
                value={templateSubject}
                onChange={(e) => setTemplateSubject(e.target.value)}
                placeholder="Email subject"
                required
              />
            </div>
            <div className="admin-field">
              <span style={{ fontSize: "13px", fontWeight: 600, color: "#334155" }}>
                Message body
              </span>
              <textarea
                className="email-input-field"
                style={{
                  height: "180px",
                  padding: "10px 12px",
                  resize: "vertical",
                  fontFamily: "inherit",
                }}
                value={templateBody}
                onChange={(e) => setTemplateBody(e.target.value)}
                required
              />
            </div>
            <p style={{ fontSize: "12px", color: "#64748b", margin: 0 }}>
              Variables available: <code>{"{{name}}"}</code>, <code>{"{{organization}}"}</code>,{" "}
              <code>{"{{action_url}}"}</code>
            </p>
          </div>
        </AdminModal>
      ) : null}
    </div>
  );
}
