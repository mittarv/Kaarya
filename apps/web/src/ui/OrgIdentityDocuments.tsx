import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  documentRowHighlightStatus,
  profileChangeStatusClass,
} from "../lib/employee-profile-sections";
import { IDENTITY_DOCUMENT_OPTIONS, identityExpiryRule } from "../lib/profile-display";
import type { EmployeeDocument } from "../lib/types";
import Button from "./Button";
import CountrySelect from "./CountrySelect";
import { DocumentLoadError, isAbortError, loadErrorMessage } from "./DocumentLoadError";
import {
  DocumentRemoveButton,
  DocumentViewButton,
  useEmployeeDocumentPreview,
} from "./EmployeeDocumentModal";
import FilePicker from "./FilePicker";
import FromEntityTag from "./FromEntityTag";
import Select from "./Select";

export type IdentityDocument = {
  /** The earlier entity that issued this. Such records are read only. */
  fromEntity?: string | null;
  id: string;
  documentType: string;
  otherDocumentType?: string | null;
  documentTypeLabel: string;
  documentNumber: string | null;
  issuingCountry: string | null;
  expiresOn: string | null;
  verificationStatus?: string;
  createdAt?: string;
  file:
    | ({
        id: string;
        fileName: string;
        title: string;
        verificationStatus?: string;
      } & Partial<EmployeeDocument>)
    | null;
};

type IdentityPreviewDocument = EmployeeDocument & { identityId: string };

export type IdentityProfileValues = {
  documentType?: string;
  otherDocumentType?: string;
  documentNumber?: string;
  issuingCountry?: string;
  expiresOn?: string;
};

export default function OrgIdentityDocuments({
  endpoint,
  canEdit,
  editing = true,
  canView = true,
  profileValues,
  initialRows,
  onLoaded,
  onChanged,
  showRejectedHighlight = true,
  approvedDocumentIds,
}: {
  endpoint: string;
  canEdit: boolean;
  editing?: boolean;
  canView?: boolean;
  profileValues?: IdentityProfileValues;
  initialRows?: IdentityDocument[] | null;
  onLoaded?: (rows: IdentityDocument[]) => void;
  onChanged?: () => void;
  showRejectedHighlight?: boolean;
  approvedDocumentIds?: ReadonlySet<string>;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [rows, setRows] = useState<IdentityDocument[]>(() => initialRows ?? []);
  const [loading, setLoading] = useState(() => !Array.isArray(initialRows));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [documentType, setDocumentType] = useState("");
  const [otherDocumentType, setOtherDocumentType] = useState("");
  const [documentNumber, setDocumentNumber] = useState("");
  const [issuingCountry, setIssuingCountry] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const expiry = identityExpiryRule(documentType);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;
  const retryAbortRef = useRef<AbortController | null>(null);
  const { openPreview, previewModal } = useEmployeeDocumentPreview<IdentityPreviewDocument>(
    (doc) => `${endpoint}/${doc.identityId}/download`,
    showError,
  );

  const buildPreviewDocument = (row: IdentityDocument): IdentityPreviewDocument | null => {
    if (!row.file) return null;
    return {
      id: row.file.id,
      identityId: row.id,
      documentType: row.file.documentType || row.documentType,
      documentTypeLabel: row.file.documentTypeLabel || row.documentTypeLabel,
      category: row.file.category || "Identity",
      title: row.file.title || row.documentTypeLabel,
      fileName: row.file.fileName,
      mimeType: row.file.mimeType || "",
      fileSize: row.file.fileSize ?? 0,
      uploadedAt: row.file.uploadedAt || row.createdAt || "",
      expiresOn: row.file.expiresOn ?? row.expiresOn,
      verificationStatus: row.file.verificationStatus ?? row.verificationStatus,
      rejectionReason: row.file.rejectionReason ?? null,
      uploadedBy: row.file.uploadedBy ?? null,
    };
  };

  const load = useCallback(
    async (signal?: AbortSignal) => {
      let activeSignal = signal;
      if (!activeSignal) {
        retryAbortRef.current?.abort();
        const controller = new AbortController();
        retryAbortRef.current = controller;
        activeSignal = controller.signal;
      }
      setLoadError(null);
      setLoading(true);
      try {
        const body = await api<{ success: true; data: IdentityDocument[] }>(endpoint, {
          signal: activeSignal,
        });
        if (activeSignal.aborted) return;
        const nextRows = body.data || [];
        setRows(nextRows);
        onLoadedRef.current?.(nextRows);
      } catch (error) {
        if (activeSignal.aborted || isAbortError(error)) return;
        setLoadError(loadErrorMessage(error, "Could not load identity documents."));
      } finally {
        if (!activeSignal.aborted) {
          setLoading(false);
        }
      }
    },
    [endpoint],
  );

  useEffect(() => {
    if (Array.isArray(initialRows)) {
      setRows(initialRows);
      setLoading(false);
      setLoadError(null);
      return;
    }
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
      retryAbortRef.current?.abort();
    };
  }, [initialRows, load]);

  useEffect(() => {
    if (!editing) {
      setFile(null);
    }
  }, [editing]);

  const add = async () => {
    const docType = profileValues ? profileValues.documentType || "" : documentType;
    const customDocType =
      docType === "other"
        ? (profileValues ? profileValues.otherDocumentType || "" : otherDocumentType).trim()
        : "";
    const docNumber = profileValues ? profileValues.documentNumber || "" : documentNumber;
    const country = profileValues ? profileValues.issuingCountry || "" : issuingCountry;
    const expOn = profileValues ? profileValues.expiresOn || "" : expiresOn;
    const docExpiry = identityExpiryRule(docType);

    if (!docType) {
      showError(
        profileValues ? "Select the document type above." : "Select the identity document type.",
      );
      return;
    }
    if (docNumber.trim() && docNumber.trim().length < 3) {
      showError("Document number must be at least 3 characters.");
      return;
    }
    if (!country) {
      showError(
        profileValues ? "Select the issuing country above." : "Select the issuing country.",
      );
      return;
    }
    if (docExpiry === "required" && !expOn) {
      showError("Expiry date is required for this document.");
      return;
    }
    if (!file) {
      showError("Upload the identity document.");
      return;
    }
    const resolvedDocType = docType === "other" ? customDocType || "other" : docType;
    setSaving(true);
    try {
      const form = new FormData();
      form.append("document", file);
      form.append("identityDocumentType", resolvedDocType);
      form.append("documentType", resolvedDocType);
      if (docType === "other" && customDocType) {
        form.append("otherDocumentType", customDocType);
      }
      if (docNumber.trim()) {
        form.append("documentNumber", docNumber.trim());
      }
      form.append("issuingCountry", country);
      if (docExpiry !== "none" && expOn) form.append("expiresOn", expOn);
      form.append(
        "title",
        docType === "other" && customDocType
          ? customDocType
          : IDENTITY_DOCUMENT_OPTIONS.find((option) => option.value === docType)?.label ||
              "Identity document",
      );
      await api(endpoint, { method: "POST", body: form });
      if (!profileValues) {
        setDocumentType("");
        setOtherDocumentType("");
        setDocumentNumber("");
        setIssuingCountry("");
        setExpiresOn("");
      }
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
      setRows((current) => {
        const next = current.filter((row) => row.id !== id);
        onLoadedRef.current?.(next);
        return next;
      });
      onChanged?.();
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not remove identity document.");
    }
  };

  return (
    <div className="identity-documents">
      {loading ? <p className="hint">Loading identity documents…</p> : null}
      {!loading && loadError ? (
        <DocumentLoadError message={loadError} onRetry={() => void load()} />
      ) : null}
      {rows.map((row) => {
        const rowStatusClass = profileChangeStatusClass(
          documentRowHighlightStatus(row, {
            includeRejected: showRejectedHighlight,
            approvedIds: approvedDocumentIds,
          }),
        );
        return (
          <div
            key={row.id}
            className={`identity-documents-row${rowStatusClass ? ` ${rowStatusClass}` : ""}`}
          >
            <div>
              <strong>{row.documentTypeLabel}</strong> <FromEntityTag name={row.fromEntity} />
              <p>Number : {row.documentNumber || "Not provided"}</p>
              <p>Issuing country : {row.issuingCountry || "Not provided"}</p>
              <p>Expiry : {row.expiresOn || "Not provided"}</p>
              <p>File : {row.file?.fileName || "Not uploaded"}</p>
            </div>
            {(canView && row.file) || (editing && canEdit && !row.fromEntity) ? (
              <div className="identity-documents-row-actions">
                {canView && row.file ? (
                  <DocumentViewButton
                    onClick={() => {
                      const previewDoc = buildPreviewDocument(row);
                      if (previewDoc) void openPreview(previewDoc);
                    }}
                    ariaLabel={`View ${row.documentTypeLabel}`}
                  />
                ) : null}
                {editing && canEdit && !row.fromEntity ? (
                  <DocumentRemoveButton
                    onClick={() => void remove(row.id)}
                    ariaLabel={`Remove ${row.documentTypeLabel}`}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
      {!loading && !loadError && rows.length === 0 && !editing ? (
        <p className="hint">No identity documents uploaded yet.</p>
      ) : null}
      {canEdit && editing ? (
        <div className="identity-documents-form">
          {!profileValues ? (
            <>
              <label>
                Document type
                <Select
                  value={documentType}
                  onChange={(next) => {
                    setDocumentType(next);
                    if (next !== "other") setOtherDocumentType("");
                  }}
                  placeholder="Select document type"
                  options={IDENTITY_DOCUMENT_OPTIONS}
                  className="profile-select"
                  menuClassName="profile-select-menu"
                />
              </label>
              {documentType === "other" ? (
                <label>
                  Document name
                  <input
                    value={otherDocumentType}
                    onChange={(event) => setOtherDocumentType(event.target.value)}
                    maxLength={191}
                  />
                </label>
              ) : null}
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
            </>
          ) : null}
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
      {previewModal}
    </div>
  );
}
