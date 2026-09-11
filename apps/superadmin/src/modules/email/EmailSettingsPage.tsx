import { useState } from "react";
import { api } from "../../lib/api";
import { submitHandler } from "../../lib/catalog";
import Button from "../../ui/Button";
import GuideModal, { SmtpGuide } from "../../ui/GuideModal";
import AdminPageHeader from "../admin/AdminPageHeader";
import { usePlatform } from "../admin/PlatformContext";

export default function EmailSettingsPage() {
  const { smtp, setSmtp, setNotice, setError } = usePlatform();
  const [guideOpen, setGuideOpen] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [testing, setTesting] = useState(false);

  const onSave = submitHandler(async () => {
    if (!smtp.isEditable) {
      return;
    }
    const body = await api<{ success: true; message: string }>("/api/platform/smtp", {
      method: "PUT",
      body: JSON.stringify({
        host: smtp.host,
        port: Number(smtp.port),
        username: smtp.username,
        password: smtp.password || undefined,
        fromEmail: smtp.fromEmail,
        fromName: smtp.fromName,
      }),
    });
    setNotice(body.message);
    setSmtp((current) => ({ ...current, password: "", passwordSet: true }));
  }, setError);

  const onTest = submitHandler(async () => {
    setTesting(true);
    try {
      const body = await api<{ success: true; message: string }>("/api/platform/smtp/test", {
        method: "POST",
        body: JSON.stringify({
          to: testEmail.trim(),
          host: smtp.isEditable ? smtp.host : undefined,
          port: smtp.isEditable ? Number(smtp.port) : undefined,
          username: smtp.isEditable ? smtp.username : undefined,
          password: smtp.isEditable && smtp.password ? smtp.password : undefined,
          fromEmail: smtp.isEditable ? smtp.fromEmail : undefined,
          fromName: smtp.isEditable ? smtp.fromName : undefined,
        }),
      });
      setNotice(body.message);
    } finally {
      setTesting(false);
    }
  }, setError);

  return (
    <>
      <AdminPageHeader
        // title="Secure emails from your own instance"
        title="Secure emails from your own organization"
        description="Mitt Arv sends invites, welcome messages, and notifications through this SMTP account. Misconfiguration can cause delivery failures."
        showStats
        actions={
          <button type="button" className="admin-link-btn" onClick={() => setGuideOpen(true)}>
            How to set up SMTP
          </button>
        }
      />

      <div className="admin-page-body">
        <p className="admin-inline-note">
          {smtp.isEditable
            ? "Stored in the organization database. Required for entity invites."
            : "Configured from environment variables. Those values win over the database and cannot be edited here."}
        </p>

        <form className="admin-card admin-form-card" onSubmit={onSave}>
          <div className="admin-form-section">
            <h2>SMTP server</h2>
            <div className="admin-field-grid">
              <label className="admin-field">
                <span>Host</span>
                <input
                  value={smtp.host}
                  onChange={(event) => setSmtp({ ...smtp, host: event.target.value })}
                  required
                  disabled={!smtp.isEditable}
                />
              </label>
              <label className="admin-field">
                <span>Port</span>
                <input
                  value={smtp.port}
                  onChange={(event) => setSmtp({ ...smtp, port: event.target.value })}
                  required
                  disabled={!smtp.isEditable}
                />
              </label>
            </div>
          </div>

          <div className="admin-form-section">
            <h2>Sender</h2>
            <div className="admin-field-grid">
              <label className="admin-field">
                <span>Sender&apos;s email address</span>
                <input
                  type="email"
                  value={smtp.fromEmail}
                  onChange={(event) => setSmtp({ ...smtp, fromEmail: event.target.value })}
                  required
                  disabled={!smtp.isEditable}
                />
                <small>This is what recipients will see in their inbox.</small>
              </label>
              <label className="admin-field">
                <span>Sender name</span>
                <input
                  value={smtp.fromName}
                  onChange={(event) => setSmtp({ ...smtp, fromName: event.target.value })}
                  required
                  disabled={!smtp.isEditable}
                />
              </label>
            </div>
          </div>

          <div className="admin-form-section">
            <h2>Authentication</h2>
            <p className="admin-help">Optional but recommended for most mail providers.</p>
            <div className="admin-field-grid">
              <label className="admin-field">
                <span>Username</span>
                <input
                  value={smtp.username}
                  onChange={(event) => setSmtp({ ...smtp, username: event.target.value })}
                  required
                  disabled={!smtp.isEditable}
                />
              </label>
              <label className="admin-field">
                <span>Password {smtp.passwordSet ? <em>(leave blank to keep)</em> : null}</span>
                <input
                  type="password"
                  value={smtp.password}
                  onChange={(event) => setSmtp({ ...smtp, password: event.target.value })}
                  required={!smtp.passwordSet && smtp.isEditable}
                  autoComplete="new-password"
                  disabled={!smtp.isEditable}
                />
              </label>
            </div>
          </div>

          {smtp.isEditable ? (
            <div className="admin-form-footer">
              <Button type="submit" className="admin-btn-primary">
                Save changes
              </Button>
            </div>
          ) : null}
        </form>

        <form className="admin-card admin-form-card admin-test-card" onSubmit={onTest}>
          <div className="admin-form-section">
            <h2>Test SMTP</h2>
            <p className="admin-help">
              Send a test message to confirm delivery. Uses saved settings, or the values above if
              you have not saved yet.
            </p>
            <label className="admin-field admin-test-field">
              <span>Recipient email</span>
              <div className="admin-test-row">
                <input
                  type="email"
                  value={testEmail}
                  onChange={(event) => setTestEmail(event.target.value)}
                  placeholder="you@company.com"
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

      {guideOpen ? (
        <GuideModal title="How to set up SMTP" onClose={() => setGuideOpen(false)}>
          <SmtpGuide />
        </GuideModal>
      ) : null}
    </>
  );
}
