import { Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { IDENTITY_DOCUMENT_OPTIONS, identityExpiryRule } from "../lib/profile-display";
import Button from "./Button";
import CountrySelect from "./CountrySelect";
import FilePicker from "./FilePicker";
import Select from "./Select";

type IdentityDocument = {
  id: string;
  documentType: string;
  documentTypeLabel: string;
  documentNumber: string | null;
  issuingCountry: string | null;
  expiresOn: string | null;
  file: { id: string; fileName: string; title: string } | null;
};

export default function OrgIdentityDocuments({
  endpoint,
  canEdit,
  onChanged,
}: {
  endpoint: string;
  canEdit: boolean;
  onChanged?: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [rows, setRows] = useState<IdentityDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [documentType, setDocumentType] = useState("");
  const [documentNumber, setDocumentNumber] = useState("");
  const [issuingCountry, setIssuingCountry] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const expiry = identityExpiryRule(documentType);

  const load = useCallback(async () => {
    try {
      const body = await api<{ success: true; data: IdentityDocument[] }>(endpoint);
      setRows(body.data || []);
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not load identity documents.");
    } finally {
      setLoading(false);
    }
  }, [endpoint, showError]);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async () => {
    if (!documentType) {
      showError("Select the identity document type.");
      return;
    }
    if (documentNumber.trim().length < 3) {
      showError("Enter the document number.");
      return;
    }
    if (!issuingCountry) {
      showError("Select the issuing country.");
      return;
    }
    if (expiry === "required" && !expiresOn) {
      showError("Expiry date is required for this document.");
      return;
    }
    if (!file) {
      showError("Upload the identity document.");
      return;
    }
    setSaving(true);
    try {
      const form = new FormData();
      form.append("document", file);
      form.append("identityDocumentType", documentType);
      form.append("documentType", documentType);
      form.append("documentNumber", documentNumber.trim());
      form.append("issuingCountry", issuingCountry);
      if (expiry !== "none" && expiresOn) form.append("expiresOn", expiresOn);
      form.append(
        "title",
        IDENTITY_DOCUMENT_OPTIONS.find((option) => option.value === documentType)?.label ||
          "Identity document",
      );
      await api(endpoint, { method: "POST", body: form });
      setDocumentType("");
      setDocumentNumber("");
      setIssuingCountry("");
      setExpiresOn("");
      setFile(null);
      showSuccess("Identity document added.");
      await load();
      onChanged?.();
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not add identity document.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await api(`${endpoint}/${id}`, { method: "DELETE" });
      setRows((current) => current.filter((row) => row.id !== id));
      onChanged?.();
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not remove identity document.");
    }
  };

  return (
    <div className="identity-documents">
      <div className="employee-profile-subhead identity-documents-head">
        <div>
          <h3>Identity Documents</h3>
          <p className="hint">
            Select the document type, enter its details, and upload the file. You can add more than
            one.
          </p>
        </div>
      </div>
      {loading ? <p className="hint">Loading identity documents…</p> : null}
      {rows.map((row) => (
        <div key={row.id} className="identity-documents-row">
          <div>
            <strong>{row.documentTypeLabel}</strong>
            <p>Number · {row.documentNumber || "Not provided"}</p>
            <p>Issuing country · {row.issuingCountry || "Not provided"}</p>
            <p>Expiry · {row.expiresOn || "Not provided"}</p>
            <p>File · {row.file?.fileName || "Not uploaded"}</p>
          </div>
          {canEdit ? (
            <Button type="button" variant="ghost" onClick={() => void remove(row.id)}>
              <Trash2 size={14} /> Remove
            </Button>
          ) : null}
        </div>
      ))}
      {!loading && rows.length === 0 ? <p className="hint">No identity documents yet.</p> : null}
      {canEdit ? (
        <div className="identity-documents-form">
          <label>
            Document type
            <Select
              value={documentType}
              onChange={setDocumentType}
              placeholder="Select document type"
              options={IDENTITY_DOCUMENT_OPTIONS}
            />
          </label>
          <label>
            Document number
            <input
              value={documentNumber}
              onChange={(event) => setDocumentNumber(event.target.value)}
              maxLength={64}
            />
          </label>
          <label>
            Issuing country
            <CountrySelect value={issuingCountry} onChange={setIssuingCountry} />
          </label>
          <label>
            Expiry date
            <input
              type="date"
              value={expiry === "none" ? "" : expiresOn}
              disabled={expiry === "none"}
              onChange={(event) => setExpiresOn(event.target.value)}
            />
          </label>
          <div className="identity-documents-upload">
            <FilePicker
              accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              file={file}
              onChange={setFile}
              label="Upload identity document"
            />
          </div>
          <div className="identity-documents-actions">
            <Button type="button" onClick={() => void add()} disabled={saving}>
              {saving ? "Saving…" : "Add identity document"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
