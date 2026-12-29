import { X } from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import Button from "../ui/Button";
import { useModalLayer } from "../ui/modal-layer";

const base = "/api/org/payroll/billables";
type Project = { id: string; name: string; canUpload: boolean };
type Upload = { uploadId: string; url: string; headers: Record<string, string> };
type ClaimInput = {
  projectId: string;
  title: string;
  description: string;
  expenseDate: string;
  amount: number;
  currency: string;
  uploadIds: string[];
};

export default function BillablesClaimForm({
  onSaved,
  onClose,
}: {
  onSaved: () => void;
  onClose: () => void;
}) {
  const [projects, setProjects] = useState<Project[]>();
  const [projectError, setProjectError] = useState("");
  const [projectId, setProjectId] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [working, setWorking] = useState("");
  const [attempt, setAttempt] = useState<{ key: string; body: ClaimInput }>();
  const inFlight = useRef(false);
  const project = projects?.find((item) => item.id === projectId);

  const closeButton = useRef<HTMLButtonElement>(null);
  const isTopLayer = useModalLayer(true);

  useEffect(() => {
    const previous = document.activeElement;
    closeButton.current?.focus();
    return () => {
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !inFlight.current && isTopLayer()) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isTopLayer, onClose]);

  useEffect(() => {
    const controller = new AbortController();
    void api<{ projects: Project[] }>(base + "/projects", { signal: controller.signal }).then(
      (result) => setProjects(result.projects),
      (failure: unknown) => {
        if (!controller.signal.aborted)
          setProjectError(
            failure instanceof Error ? failure.message : "Couldn’t load Billables projects.",
          );
      },
    );
    return () => controller.abort();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !project) return;
    inFlight.current = true;
    setError("");
    const form = event.currentTarget;
    try {
      let submission = attempt;
      if (!submission) {
        const formData = new FormData(form);
        const title = String(formData.get("title") ?? "").trim();
        const description = String(formData.get("description") ?? "").trim();
        if (!title || !description) throw new Error("Enter a title and description.");
        if (files.length > 10 || files.some((file) => !file.size || file.size > 10 * 1024 * 1024)) {
          throw new Error("Choose up to 10 receipts of 10 MB or less each.");
        }
        const uploadIds = [];
        for (const [index, file] of files.entries()) {
          setWorking(`Uploading receipt ${index + 1} of ${files.length}…`);
          const upload = await api<Upload>(base + "/uploads", {
            method: "POST",
            body: JSON.stringify({
              projectId,
              filename: file.name,
              mimetype: file.type,
              size: file.size,
            }),
          });
          const headers = new Headers(upload.headers);
          // Browsers set Content-Length themselves for a File request body.
          headers.delete("Content-Length");
          const response = await fetch(upload.url, {
            method: "PUT",
            body: file,
            headers,
            credentials: "omit",
            redirect: "error",
            signal: AbortSignal.timeout(60000),
          });
          if (!response.ok) throw new Error(`Couldn’t upload ${file.name}. Try again.`);
          uploadIds.push(upload.uploadId);
        }
        submission = {
          key: crypto.randomUUID(),
          body: {
            projectId,
            title,
            description,
            expenseDate: String(formData.get("expenseDate") ?? ""),
            amount: Number(formData.get("amount")),
            currency: String(formData.get("currency") ?? "").toUpperCase(),
            uploadIds,
          },
        };
        setAttempt(submission);
      }
      setWorking("Submitting claim…");
      await api(base + "/claims", {
        method: "POST",
        headers: { "Idempotency-Key": submission.key },
        body: JSON.stringify(submission.body),
      });
      setAttempt(undefined);
      setFiles([]);
      setProjectId("");
      form.reset();
      onSaved();
    } catch (failure) {
      if (failure instanceof ApiError && [400, 403, 422].includes(failure.status))
        setAttempt(undefined);
      setError(failure instanceof Error ? failure.message : "Couldn’t submit this claim.");
    } finally {
      inFlight.current = false;
      setWorking("");
    }
  }

  return createPortal(
    <div
      className="myr-overlay"
      role="presentation"
      onClick={() => {
        if (!inFlight.current) onClose();
      }}
    >
      <div
        className="myr-dialog billables-claim-form-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="billables-new-claim-heading"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const controls = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)",
            ),
          );
          const first = controls[0];
          const last = controls.at(-1);
          if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first?.focus();
          }
        }}
      >
        <header className="myr-dialog-head">
          <div>
            <h2 id="billables-new-claim-heading">Claim a Reimbursement</h2>
            <p className="muted">Choose a project and submit your expense to Billables.</p>
          </div>
          <button
            type="button"
            className="myr-icon-x"
            aria-label="Close"
            disabled={Boolean(working)}
            ref={closeButton}
            onClick={onClose}
          >
            <X size={18} aria-hidden />
          </button>
        </header>
        {projectError ? (
          <p role="alert">{projectError}</p>
        ) : !projects ? (
          <p role="status">Loading eligible projects…</p>
        ) : !projects.length ? (
          <p>No active Billables projects are available for your account.</p>
        ) : (
          <form noValidate={Boolean(attempt)} onSubmit={(event) => void submit(event)}>
            <fieldset className="billables-claim-fields" disabled={Boolean(working || attempt)}>
              <div className="myr-form-grid">
                <label className="myr-field">
                  <span className="billables-field-label">
                    Project{" "}
                    <span className="req billables-required-mark" aria-hidden="true">
                      *
                    </span>
                  </span>
                  <select
                    required
                    value={projectId}
                    onChange={(event) => {
                      setProjectId(event.target.value);
                      setFiles([]);
                    }}
                  >
                    <option value="">Select a project</option>
                    {projects.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="myr-field">
                  <span className="billables-field-label">
                    Title{" "}
                    <span className="req billables-required-mark" aria-hidden="true">
                      *
                    </span>
                  </span>
                  <input name="title" required maxLength={160} />
                </label>
                <label className="myr-field">
                  <span className="billables-field-label">
                    Expense date{" "}
                    <span className="req billables-required-mark" aria-hidden="true">
                      *
                    </span>
                  </span>
                  <input name="expenseDate" type="date" required />
                </label>
                <label className="myr-field">
                  <span className="billables-field-label">
                    Amount{" "}
                    <span className="req billables-required-mark" aria-hidden="true">
                      *
                    </span>
                  </span>
                  <input
                    name="amount"
                    type="number"
                    min="0.01"
                    max="1000000000000"
                    step="0.01"
                    required
                  />
                </label>
                <label className="myr-field">
                  <span className="billables-field-label">
                    Currency{" "}
                    <span className="req billables-required-mark" aria-hidden="true">
                      *
                    </span>
                  </span>
                  <input
                    name="currency"
                    defaultValue="INR"
                    pattern="[A-Za-z]{3}"
                    maxLength={3}
                    required
                  />
                </label>
              </div>
              <label className="myr-field">
                <span className="billables-field-label">
                  Description{" "}
                  <span className="req billables-required-mark" aria-hidden="true">
                    *
                  </span>
                </span>
                <textarea name="description" rows={3} maxLength={1000} required />
              </label>
              {project?.canUpload && (
                <label className="myr-field" key={project.id}>
                  <span className="billables-field-label">Receipts (optional)</span>
                  <input
                    type="file"
                    multiple
                    accept="application/pdf,image/jpeg,image/png,image/webp"
                    onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
                  />
                  <span>PDF, JPEG, PNG or WebP. Up to 10 files, 10 MB each.</span>
                </label>
              )}
            </fieldset>
            {error && <p role="alert">{error}</p>}
            <div className="myr-form-actions">
              <Button type="button" variant="ghost" disabled={Boolean(working)} onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={Boolean(working) || !project}>
                {working || (attempt ? "Retry submission" : "Submit to Billables")}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}
