import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileCheck,
  FileText,
  GraduationCap,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { getToken } from "../lib/auth";
import { readRequestOrganizationId } from "../lib/org-routes";
import { useAppSnackbar } from "../lib/app-snackbar";
import { displayDate, displayLabel } from "../lib/profile-display";
import type { EmployeeDocument, EmployeeDocumentType } from "../lib/types";
import Button from "../ui/Button";
import PagedTable from "./PagedTable";
import ConfirmDialog from "../ui/ConfirmDialog";
import EmployeeDocumentModal from "../ui/EmployeeDocumentModal";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";
import SettingsFold from "../ui/SettingsFold";

type DocumentTabKey = "all" | "identity" | "education" | "other";

const downloadName = (row: EmployeeDocument) => {
  const ext = row.fileName.includes(".") ? row.fileName.slice(row.fileName.lastIndexOf(".")) : "";
  return `${row.title}${ext}`;
};

const formatSize = (bytes?: number) => {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const fileBadgeVariant = (mime?: string, name?: string) => {
  const m = (mime || "").toLowerCase();
  const n = (name || "").toLowerCase();
  if (m === "application/pdf" || n.endsWith(".pdf")) return "is-pdf";
  if (m.startsWith("image/") || /\.(png|jpe?g|webp|svg)$/i.test(n)) return "is-img";
  return "is-doc";
};

const categoryTheme = (category?: string) => {
  const c = (category || "").toLowerCase();
  if (c.includes("education")) return "cat-education";
  if (c.includes("identity")) return "cat-identity";
  if (c.includes("statutory")) return "cat-statutory";
  if (c.includes("career") || c.includes("employment")) return "cat-career";
  return "cat-general";
};

const authHeaders = () => {
  const token = getToken();
  const orgId = readRequestOrganizationId();
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (orgId) {
    headers["x-organization-id"] = orgId;
  }
  return headers;
};

export default function OrgEmployeeDocuments({
  userId,
  canEdit,
  canUpload,
  canDelete,
  canVerify: canVerifyProp,
  endpointBase,
  nested = false,
  typesEndpoint = "/api/org/employees/document-types",
  initialTypes,
  showToolbar = true,
  emptyLabel,
  onBindUpload,
  onDocumentsChange,
}: {
  userId?: string;
  canEdit: boolean;
  canUpload?: boolean;
  canDelete?: boolean;
  canVerify?: boolean;
  endpointBase?: string;
  nested?: boolean;
  typesEndpoint?: string;
  initialTypes?: EmployeeDocumentType[];
  showToolbar?: boolean;
  emptyLabel?: string;
  onBindUpload?: (open: () => void) => void;
  onDocumentsChange?: (documents: EmployeeDocument[]) => void;
}) {
  const allowUpload = canUpload ?? canEdit;
  const allowDelete = canDelete ?? canEdit;
  const allowVerify = canVerifyProp ?? (canEdit && !endpointBase);
  const selfProfile = Boolean(endpointBase);
  const sentForApprovalMessage = "This document has been sent for admin approval.";
  const base = endpointBase || `/api/org/employees/${userId}/documents`;
  const { showError, showSuccess } = useAppSnackbar();

  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [documentTypes, setDocumentTypes] = useState<EmployeeDocumentType[]>(initialTypes ?? []);
  const [documentType, setDocumentType] = useState("other");
  const [title, setTitle] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const expiryEnabled = documentTypes.find((type) => type.key === documentType)?.hasExpiry === true;
  const [files, setFiles] = useState<File[]>([]);
  const [documents, setDocuments] = useState<EmployeeDocument[]>([]);

  // Mandatory records states
  const [idFile, setIdFile] = useState<File | null>(null);
  const [idExpiry, setIdExpiry] = useState("");
  const [educationFile, setEducationFile] = useState<File | null>(null);
  const [requiredUploading, setRequiredUploading] = useState<string | null>(null);

  // Edit document state
  const [editDoc, setEditDoc] = useState<EmployeeDocument | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDocumentType, setEditDocumentType] = useState("other");
  const [editExpiresOn, setEditExpiresOn] = useState("");
  const [editFile, setEditFile] = useState<File | null>(null);
  const [editing, setEditing] = useState(false);

  // Tab filter state
  const [activeTab, setActiveTab] = useState<DocumentTabKey>("all");

  // Delete & preview states
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [previewDoc, setPreviewDoc] = useState<EmployeeDocument | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewBlobUrlRef = useRef<string | null>(null);

  const [pendingRejectId, setPendingRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [deciding, setDeciding] = useState(false);

  const closePreview = () => {
    if (previewBlobUrlRef.current) {
      URL.revokeObjectURL(previewBlobUrlRef.current);
      previewBlobUrlRef.current = null;
    }
    setPreviewDoc(null);
    setPreviewBlobUrl(null);
    setPreviewLoading(false);
    setPreviewError(null);
  };

  useEffect(() => {
    return () => {
      if (previewBlobUrlRef.current) {
        URL.revokeObjectURL(previewBlobUrlRef.current);
        previewBlobUrlRef.current = null;
      }
    };
  }, []);

  const publishDocuments = (rows: EmployeeDocument[]) => {
    setDocuments(rows);
    onDocumentsChange?.(rows);
  };

  const decide = async (documentId: string, decision: "approved" | "rejected", reason?: string) => {
    setDeciding(true);
    try {
      await api(`${base}/${documentId}/decision`, {
        method: "POST",
        body: JSON.stringify({ decision, reason }),
      });
      showSuccess(decision === "approved" ? "Document approved." : "Document rejected.");
      await load();
      if (decision === "rejected") {
        setPendingRejectId(null);
        setRejectReason("");
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update this document.");
    } finally {
      setDeciding(false);
    }
  };
  const load = async () => {
    const body = await api<{ success: true; data: EmployeeDocument[] }>(base);
    publishDocuments(body.data);
  };

  useEffect(() => {
    setLoading(true);
    const typesPromise =
      initialTypes !== undefined
        ? Promise.resolve()
        : api<{ success: true; data: EmployeeDocumentType[] }>(typesEndpoint).then((body) =>
            setDocumentTypes(body.data),
          );
    void Promise.all([load(), typesPromise])
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load documents."))
      .finally(() => setLoading(false));
  }, [base, typesEndpoint, showError, initialTypes?.length]);

  const resetUploadForm = () => {
    setDocumentType("other");
    setTitle("");
    setExpiresOn("");
    setFiles([]);
  };

  const openUpload = (nextDocumentType = "other", defaultTitle = "") => {
    resetUploadForm();
    setDocumentType(nextDocumentType);
    if (defaultTitle) {
      setTitle(defaultTitle);
    }
    setUploadOpen(true);
  };

  useEffect(() => {
    onBindUpload?.(openUpload);
  }, [onBindUpload]);

  useEffect(() => {
    if (!expiryEnabled && expiresOn) setExpiresOn("");
  }, [expiryEnabled, expiresOn]);

  const uploadFile = async (input: {
    documentType: string;
    title: string;
    file: File;
    expiresOn?: string;
  }) => {
    if (input.file.size < 1024 || input.file.size > 10 * 1024 * 1024) {
      throw new Error("Each file must be 1 KB – 10 MB.");
    }
    const form = new FormData();
    form.append("documentType", input.documentType);
    form.append("title", input.title);
    form.append("document", input.file);
    if (input.expiresOn) {
      form.append("expiresOn", input.expiresOn);
    }
    const response = await fetch(base, {
      method: "POST",
      headers: authHeaders(),
      body: form,
    });
    const body = (await response.json()) as {
      success: boolean;
      data?: EmployeeDocument;
      error?: string;
    };
    if (!response.ok || !body.success || !body.data) {
      throw new Error(body.error || "Upload failed.");
    }
    return body.data;
  };

  const uploadRequired = async (typeKey: "id_proof" | "education_certificate") => {
    const file = typeKey === "id_proof" ? idFile : educationFile;
    if (!file) {
      showError("Choose a document file to upload.");
      return;
    }
    const label = typeKey === "id_proof" ? "ID proof" : "Education certificate";
    setRequiredUploading(typeKey);
    try {
      const created = await uploadFile({
        documentType: typeKey,
        title: label,
        file,
        expiresOn: typeKey === "id_proof" && idExpiry ? idExpiry : undefined,
      });
      const next = [created, ...documents.filter((row) => row.documentType !== typeKey)];
      publishDocuments(next);
      if (typeKey === "id_proof") {
        setIdFile(null);
        setIdExpiry("");
      } else {
        setEducationFile(null);
      }
      showSuccess(selfProfile ? sentForApprovalMessage : `${label} uploaded successfully.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not upload document.");
    } finally {
      setRequiredUploading(null);
    }
  };

  const onUpload = async () => {
    if (!files.length) {
      showError("Choose at least one document file.");
      return;
    }
    if (title.trim().length < 2) {
      showError("Document name must be at least 2 characters.");
      return;
    }
    if (expiryEnabled && !expiresOn) {
      showError("Expiry date is required for this document type.");
      return;
    }
    const oversized = files.find((item) => item.size < 1024 || item.size > 10 * 1024 * 1024);
    if (oversized) {
      showError("Each file must be 1 KB – 10 MB.");
      return;
    }
    setUploading(true);
    try {
      const uploaded = [];
      for (const [index, item] of files.entries()) {
        uploaded.push(
          await uploadFile({
            documentType,
            title: files.length > 1 ? `${title.trim()} (${index + 1})` : title.trim(),
            file: item,
            expiresOn: expiryEnabled && expiresOn ? expiresOn : undefined,
          }),
        );
      }
      publishDocuments([...uploaded.slice().reverse(), ...documents]);
      setUploadOpen(false);
      resetUploadForm();
      showSuccess(
        selfProfile
          ? uploaded.length > 1
            ? `${uploaded.length} documents have been sent for admin approval.`
            : sentForApprovalMessage
          : uploaded.length > 1
            ? `${uploaded.length} documents uploaded.`
            : "Document uploaded successfully.",
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not upload document.");
    } finally {
      setUploading(false);
    }
  };

  const onDelete = async () => {
    if (!pendingDeleteId || deleting) {
      return;
    }
    const documentId = pendingDeleteId;
    setDeleting(true);
    try {
      await api(`${base}/${documentId}`, { method: "DELETE" });
      publishDocuments(documents.filter((row) => row.id !== documentId));
      showSuccess("Document deleted.");
      setPendingDeleteId(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not delete document.");
    } finally {
      setDeleting(false);
    }
  };

  const fetchBlob = async (row: EmployeeDocument, inline = false) => {
    const response = await fetch(`${base}/${row.id}/download${inline ? "?inline=1" : ""}`, {
      headers: authHeaders(),
      credentials: "include",
      cache: "no-store",
    });
    const contentType = response.headers.get("content-type") || "";
    if (!response.ok || contentType.includes("application/json")) {
      const body = (await response.json().catch(() => null)) as { message?: string } | null;
      throw new Error(body?.message || (inline ? "Preview failed." : "Download failed."));
    }
    return response.blob();
  };

  const onDownload = async (row: EmployeeDocument) => {
    try {
      const blob = await fetchBlob(row, false);
      const typedBlob = row.mimeType ? new Blob([blob], { type: row.mimeType }) : blob;
      const url = URL.createObjectURL(typedBlob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = downloadName(row);
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download document.");
    }
  };

  const onPreview = async (row: EmployeeDocument) => {
    setPreviewDoc(row);
    setPreviewLoading(true);
    setPreviewError(null);
    if (previewBlobUrlRef.current) {
      URL.revokeObjectURL(previewBlobUrlRef.current);
      previewBlobUrlRef.current = null;
      setPreviewBlobUrl(null);
    }
    try {
      const blob = await fetchBlob(row, true);
      const typedBlob = row.mimeType ? new Blob([blob], { type: row.mimeType }) : blob;
      const url = URL.createObjectURL(typedBlob);
      previewBlobUrlRef.current = url;
      setPreviewBlobUrl(url);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not preview document.";
      setPreviewError(message);
      showError(message);
    } finally {
      setPreviewLoading(false);
    }
  };

  const onOpenInNewTab = async (row: EmployeeDocument) => {
    if (previewBlobUrl) {
      window.open(previewBlobUrl, "_blank", "noopener,noreferrer");
      return;
    }
    try {
      const blob = await fetchBlob(row, true);
      const typedBlob = row.mimeType ? new Blob([blob], { type: row.mimeType }) : blob;
      const url = URL.createObjectURL(typedBlob);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not open document in new tab.");
    }
  };

  const replaceFile = async (
    documentId: string,
    input: {
      documentType: string;
      title: string;
      file: File;
      expiresOn?: string;
    },
  ) => {
    if (input.file.size < 1024 || input.file.size > 10 * 1024 * 1024) {
      throw new Error("Each file must be 1 KB – 10 MB.");
    }
    const form = new FormData();
    form.append("documentType", input.documentType);
    form.append("title", input.title);
    form.append("document", input.file);
    if (input.expiresOn) {
      form.append("expiresOn", input.expiresOn);
    }
    const response = await fetch(`${base}/${documentId}/replace`, {
      method: "POST",
      headers: authHeaders(),
      body: form,
    });
    const body = (await response.json()) as {
      success: boolean;
      data?: EmployeeDocument;
      message?: string;
      error?: string;
    };
    if (!response.ok || !body.success || !body.data) {
      throw new Error(body.message || body.error || "Could not replace document file.");
    }
    return body.data;
  };

  const handleStartEdit = (doc: EmployeeDocument) => {
    setEditDoc(doc);
    setEditTitle(doc.title);
    setEditDocumentType(doc.documentType);
    setEditExpiresOn(doc.expiresOn ? doc.expiresOn.slice(0, 10) : "");
    setEditFile(null);
  };

  const onSaveEdit = async () => {
    if (!editDoc) return;
    if (editTitle.trim().length < 2) {
      showError("Document name must be at least 2 characters.");
      return;
    }
    const hasExpiry = documentTypes.find((t) => t.key === editDocumentType)?.hasExpiry === true;
    if (hasExpiry && !editExpiresOn) {
      showError("Expiry date is required for this document type.");
      return;
    }
    setEditing(true);
    try {
      let saved: EmployeeDocument;
      if (editFile) {
        saved = await replaceFile(editDoc.id, {
          documentType: editDocumentType,
          title: editTitle.trim(),
          file: editFile,
          expiresOn: editExpiresOn || undefined,
        });
      } else {
        const response = await api<{ success: true; data: EmployeeDocument }>(
          `${base}/${editDoc.id}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              title: editTitle.trim(),
              documentType: editDocumentType,
              expiresOn: editExpiresOn || null,
            }),
          },
        );
        saved = response.data;
      }
      publishDocuments(documents.map((d) => (d.id === editDoc.id ? saved : d)));
      if (previewDoc?.id === editDoc.id) {
        setPreviewDoc(saved);
      }
      const sentBack =
        selfProfile &&
        (editDoc.verificationStatus === "verified" || editDoc.verificationStatus === "rejected") &&
        saved.verificationStatus === "pending";
      showSuccess(sentBack ? sentForApprovalMessage : "Document updated successfully.");
      setEditDoc(null);
      setEditFile(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update document.");
    } finally {
      setEditing(false);
    }
  };

  // Document categorization for tabs
  const idDoc = documents.find((row) => row.documentType === "id_proof");
  const educationDoc = documents.find((row) => row.documentType === "education_certificate");

  const identityDocs = documents.filter(
    (row) =>
      row.documentType === "id_proof" ||
      row.documentType === "address_proof" ||
      row.category?.toLowerCase() === "identity",
  );

  const educationDocs = documents.filter(
    (row) =>
      row.documentType === "education_certificate" || row.category?.toLowerCase() === "education",
  );

  const otherDocs = documents.filter(
    (row) =>
      !identityDocs.some((d) => d.id === row.id) && !educationDocs.some((d) => d.id === row.id),
  );

  const filteredDocs =
    activeTab === "identity"
      ? identityDocs
      : activeTab === "education"
        ? educationDocs
        : activeTab === "other"
          ? otherDocs
          : documents;

  const completedMandatoryCount = (idDoc ? 1 : 0) + (educationDoc ? 1 : 0);
  const allMandatorySubmitted = completedMandatoryCount === 2;
  const allMandatoryVerified =
    allMandatorySubmitted &&
    idDoc?.verificationStatus === "verified" &&
    educationDoc?.verificationStatus === "verified";
  const hasMandatoryRejected =
    idDoc?.verificationStatus === "rejected" || educationDoc?.verificationStatus === "rejected";

  const wrapBody = (body: ReactNode) =>
    nested ? (
      <section className="employee-documents">{body}</section>
    ) : (
      <SettingsFold
        icon={<FileText size={17} />}
        title="Documents"
        hint="Upload and manage files on this employee record."
      >
        {body}
      </SettingsFold>
    );

  if (loading) {
    return wrapBody(<LoadingMark label="Loading documents" />);
  }

  const list = (
    <div className="employee-docs-container">
      {/* 1. Header Hero Banner: Compliance & Status Summary */}
      <div
        className={`employee-docs-hero-card ${allMandatoryVerified ? "is-complete" : "is-pending"}`}
      >
        <div className="docs-hero-left">
          <div className="docs-hero-icon-badge" aria-hidden>
            {allMandatoryVerified ? (
              <CheckCircle2 size={24} />
            ) : hasMandatoryRejected ? (
              <AlertCircle size={24} />
            ) : allMandatorySubmitted ? (
              <Clock size={24} />
            ) : (
              <ShieldCheck size={24} />
            )}
          </div>
          <div className="docs-hero-copy">
            <div className="docs-hero-title-row">
              <h3>
                {allMandatoryVerified
                  ? "Mandatory Verification Complete"
                  : hasMandatoryRejected
                    ? "Mandatory Records Need Attention"
                    : allMandatorySubmitted
                      ? "Mandatory Records Awaiting Review"
                      : "Required Verification Records"}
              </h3>
              <span
                className={`status-pill ${
                  allMandatoryVerified
                    ? "is-success"
                    : hasMandatoryRejected
                      ? "is-danger"
                      : "is-attention"
                }`}
              >
                {allMandatoryVerified
                  ? "2 of 2 Verified"
                  : hasMandatoryRejected
                    ? "Action Required"
                    : `${completedMandatoryCount} of 2 Submitted`}
              </span>
            </div>
            <p className="docs-hero-desc">
              {allMandatoryVerified
                ? "All mandatory employee records (Government ID and Educational Certificate) are verified and on file."
                : hasMandatoryRejected
                  ? "One or more mandatory records were rejected. Please replace the rejected document(s) for verification."
                  : allMandatorySubmitted
                    ? selfProfile
                      ? "Both mandatory records have been sent for admin approval."
                      : "Both mandatory employee records (Government ID and Educational Certificate) are submitted and awaiting review."
                    : "Government ID proof and highest educational certificate are required before this employee record is complete."}
            </p>
          </div>
        </div>
        <div className="docs-hero-progress-wrapper">
          <div
            className="docs-hero-progress-bar"
            role="progressbar"
            aria-valuenow={completedMandatoryCount}
            aria-valuemin={0}
            aria-valuemax={2}
          >
            <div
              className="docs-hero-progress-fill"
              style={{ width: `${(completedMandatoryCount / 2) * 100}%` }}
            />
          </div>
          <span className="docs-hero-progress-text">
            {allMandatoryVerified
              ? "100% Verified"
              : hasMandatoryRejected
                ? "Action Required"
                : allMandatorySubmitted
                  ? "Submitted (Pending Review)"
                  : `${(completedMandatoryCount / 2) * 100}% Complete`}
          </span>
        </div>
      </div>

      {/* 2. Mandatory Verification Cards Grid */}
      <div className="employee-required-grid">
        {/* Card 1: Government ID Proof */}
        <div className={`employee-verif-card ${idDoc ? "is-uploaded" : "is-pending"}`}>
          <div className="verif-card-header">
            <div className="verif-card-title-group">
              <div className="verif-card-icon-badge is-blue" aria-hidden>
                <ShieldCheck size={22} />
              </div>
              <div className="verif-card-headings">
                <h4>Government ID Proof</h4>
                <p className="verif-card-sub">
                  Passport, Driver&apos;s License, Aadhaar, or National ID
                </p>
              </div>
            </div>
            {idDoc ? (
              <span
                className={`status-pill ${
                  idDoc.verificationStatus === "verified"
                    ? "is-success"
                    : idDoc.verificationStatus === "rejected"
                      ? "is-danger"
                      : "is-attention"
                }`}
                style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}
                title={idDoc.rejectionReason ? `Reason: ${idDoc.rejectionReason}` : undefined}
              >
                {idDoc.verificationStatus === "verified" ? (
                  <>
                    <CheckCircle2 size={12} /> Verified
                  </>
                ) : idDoc.verificationStatus === "rejected" ? (
                  <>
                    <AlertCircle size={12} /> Rejected
                  </>
                ) : (
                  <>
                    <Clock size={12} />{" "}
                    {selfProfile && idDoc.verificationStatus === "pending"
                      ? "Sent for approval"
                      : "Pending review"}
                  </>
                )}
              </span>
            ) : (
              <span className="status-pill is-attention">
                <Clock size={12} /> Action Required
              </span>
            )}
          </div>

          <div className="verif-card-body">
            {idDoc ? (
              <>
                <div className="verif-doc-tile">
                  <div className="verif-doc-tile-info">
                    <div
                      className={`verif-doc-file-badge ${fileBadgeVariant(idDoc.mimeType, idDoc.fileName)}`}
                      aria-hidden
                    >
                      <FileCheck size={18} />
                    </div>
                    <div className="verif-doc-file-text">
                      <strong className="verif-doc-title" title={idDoc.title}>
                        {idDoc.title}
                      </strong>
                      <div className="verif-doc-meta">
                        <span className="verif-doc-filename" title={idDoc.fileName}>
                          {idDoc.fileName}
                        </span>
                        {idDoc.fileSize ? <span>· {formatSize(idDoc.fileSize)}</span> : null}
                        <span>· Uploaded {displayDate(idDoc.uploadedAt.slice(0, 10))}</span>
                        {idDoc.expiresOn ? (
                          <span className="verif-doc-expiry-badge">
                            Expires {displayDate(idDoc.expiresOn)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="verif-doc-actions">
                    <button
                      type="button"
                      className="doc-table-btn is-view"
                      onClick={() => void onPreview(idDoc)}
                      title="View ID proof"
                    >
                      <Eye size={13} aria-hidden />
                      <span>View</span>
                    </button>
                    <button
                      type="button"
                      className="doc-table-btn is-download"
                      onClick={() => void onDownload(idDoc)}
                      title="Download ID proof"
                    >
                      <Download size={13} aria-hidden />
                      <span>Download</span>
                    </button>
                    {allowVerify && idDoc.verificationStatus === "pending" ? (
                      <>
                        <button
                          type="button"
                          className="doc-table-btn is-approve"
                          style={{ color: "var(--success)" }}
                          disabled={deciding}
                          onClick={() => void decide(idDoc.id, "approved")}
                          title="Approve ID proof"
                        >
                          <CheckCircle2 size={13} aria-hidden />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          className="doc-table-btn is-reject"
                          style={{ color: "var(--danger)" }}
                          disabled={deciding}
                          onClick={() => {
                            setPendingRejectId(idDoc.id);
                            setRejectReason("");
                          }}
                          title="Reject ID proof"
                        >
                          <X size={13} aria-hidden />
                          <span>Reject</span>
                        </button>
                      </>
                    ) : null}
                    {allowDelete ? (
                      <button
                        type="button"
                        className="doc-table-btn is-delete"
                        onClick={() => setPendingDeleteId(idDoc.id)}
                        title="Delete ID proof"
                      >
                        <Trash2 size={13} aria-hidden />
                        <span>Delete</span>
                      </button>
                    ) : null}
                  </div>
                </div>
                {idDoc.verificationStatus === "rejected" ? (
                  <div
                    style={{
                      marginTop: "0.75rem",
                      padding: "0.5rem 0.75rem",
                      background: "rgba(239, 68, 68, 0.08)",
                      border: "1px solid rgba(239, 68, 68, 0.25)",
                      borderRadius: "6px",
                      fontSize: "0.85rem",
                      color: "var(--danger, #ef4444)",
                    }}
                  >
                    <strong>Rejection reason:</strong>{" "}
                    {idDoc.rejectionReason || "No specific reason provided."}
                  </div>
                ) : null}
                {idDoc.verificationStatus === "rejected" && allowUpload ? (
                  <div
                    style={{
                      marginTop: "0.75rem",
                      borderTop: "1px dashed var(--border)",
                      paddingTop: "0.75rem",
                    }}
                  >
                    <p className="hint" style={{ marginBottom: "0.5rem" }}>
                      Upload a replacement document:
                    </p>
                    <div className="verif-upload-box">
                      <div className="verif-dropzone-row">
                        <div className="verif-input-col verif-file-col">
                          <span className="verif-field-label">
                            <UploadCloud size={13} aria-hidden />
                            <span>Document File</span>
                          </span>
                          <label className="verif-file-picker">
                            <UploadCloud size={15} aria-hidden />
                            <span>{idFile ? "Change file" : "Choose ID proof file"}</span>
                            <input
                              type="file"
                              className="sr-only-file-input"
                              accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
                              onChange={(event) => setIdFile(event.target.files?.[0] ?? null)}
                            />
                          </label>
                        </div>

                        <div
                          className="verif-input-col verif-expiry-col"
                          title="Document expiration date"
                        >
                          <span className="verif-field-label">
                            <Calendar size={13} aria-hidden />
                            <span>Expiry Date (Optional)</span>
                          </span>
                          <input
                            className="verif-date-input"
                            type="date"
                            value={idExpiry}
                            onChange={(event) => setIdExpiry(event.target.value)}
                          />
                        </div>
                      </div>

                      {idFile ? (
                        <div className="verif-selected-row">
                          <div className="verif-file-tag">
                            <CheckCircle2 size={14} className="text-success" aria-hidden />
                            <span className="verif-file-name" title={idFile.name}>
                              {idFile.name}
                            </span>
                            <span className="verif-file-size">({formatSize(idFile.size)})</span>
                            <button
                              type="button"
                              className="verif-remove-file-btn"
                              onClick={() => setIdFile(null)}
                              title="Remove file"
                            >
                              <X size={13} aria-hidden />
                            </button>
                          </div>

                          <Button
                            type="button"
                            variant="primary"
                            disabled={requiredUploading === "id_proof"}
                            onClick={() => void uploadRequired("id_proof")}
                          >
                            {requiredUploading === "id_proof" ? "Uploading…" : "Upload ID Proof"}
                          </Button>
                        </div>
                      ) : (
                        <p className="verif-format-hint">
                          Supported formats: PDF, Word, JPG, PNG · Max 10 MB
                        </p>
                      )}
                    </div>
                  </div>
                ) : null}
              </>
            ) : allowUpload ? (
              <div className="verif-upload-box">
                <div className="verif-dropzone-row">
                  <div className="verif-input-col verif-file-col">
                    <span className="verif-field-label">
                      <UploadCloud size={13} aria-hidden />
                      <span>Document File</span>
                    </span>
                    <label className="verif-file-picker">
                      <UploadCloud size={15} aria-hidden />
                      <span>{idFile ? "Change file" : "Choose ID proof file"}</span>
                      <input
                        type="file"
                        className="sr-only-file-input"
                        accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
                        onChange={(event) => setIdFile(event.target.files?.[0] ?? null)}
                      />
                    </label>
                  </div>

                  <div
                    className="verif-input-col verif-expiry-col"
                    title="Document expiration date"
                  >
                    <span className="verif-field-label">
                      <Calendar size={13} aria-hidden />
                      <span>Expiry Date (Optional)</span>
                    </span>
                    <input
                      className="verif-date-input"
                      type="date"
                      value={idExpiry}
                      onChange={(event) => setIdExpiry(event.target.value)}
                    />
                  </div>
                </div>

                {idFile ? (
                  <div className="verif-selected-row">
                    <div className="verif-file-tag">
                      <CheckCircle2 size={14} className="text-success" aria-hidden />
                      <span className="verif-file-name" title={idFile.name}>
                        {idFile.name}
                      </span>
                      <span className="verif-file-size">({formatSize(idFile.size)})</span>
                      <button
                        type="button"
                        className="verif-remove-file-btn"
                        onClick={() => setIdFile(null)}
                        title="Remove file"
                      >
                        <X size={13} aria-hidden />
                      </button>
                    </div>

                    <Button
                      type="button"
                      variant="primary"
                      disabled={requiredUploading === "id_proof"}
                      onClick={() => void uploadRequired("id_proof")}
                    >
                      {requiredUploading === "id_proof" ? "Uploading…" : "Upload ID Proof"}
                    </Button>
                  </div>
                ) : (
                  <p className="verif-format-hint">
                    Supported formats: PDF, Word, JPG, PNG · Max 10 MB
                  </p>
                )}
              </div>
            ) : (
              <p className="hint">ID proof not uploaded yet.</p>
            )}
          </div>
        </div>

        {/* Card 2: Educational Certificate */}
        <div className={`employee-verif-card ${educationDoc ? "is-uploaded" : "is-pending"}`}>
          <div className="verif-card-header">
            <div className="verif-card-title-group">
              <div className="verif-card-icon-badge is-purple" aria-hidden>
                <GraduationCap size={22} />
              </div>
              <div className="verif-card-headings">
                <h4>Educational Certificate</h4>
                <p className="verif-card-sub">
                  Degree diploma, highest qualification, or academic transcript
                </p>
              </div>
            </div>
            {educationDoc ? (
              <span
                className={`status-pill ${
                  educationDoc.verificationStatus === "verified"
                    ? "is-success"
                    : educationDoc.verificationStatus === "rejected"
                      ? "is-danger"
                      : "is-attention"
                }`}
                style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}
                title={
                  educationDoc.rejectionReason
                    ? `Reason: ${educationDoc.rejectionReason}`
                    : undefined
                }
              >
                {educationDoc.verificationStatus === "verified" ? (
                  <>
                    <CheckCircle2 size={12} /> Verified
                  </>
                ) : educationDoc.verificationStatus === "rejected" ? (
                  <>
                    <AlertCircle size={12} /> Rejected
                  </>
                ) : (
                  <>
                    <Clock size={12} />{" "}
                    {selfProfile && educationDoc.verificationStatus === "pending"
                      ? "Sent for approval"
                      : "Pending review"}
                  </>
                )}
              </span>
            ) : (
              <span className="status-pill is-attention">
                <Clock size={12} /> Action Required
              </span>
            )}
          </div>

          <div className="verif-card-body">
            {educationDoc ? (
              <>
                <div className="verif-doc-tile">
                  <div className="verif-doc-tile-info">
                    <div
                      className={`verif-doc-file-badge ${fileBadgeVariant(educationDoc.mimeType, educationDoc.fileName)}`}
                      aria-hidden
                    >
                      <FileCheck size={18} />
                    </div>
                    <div className="verif-doc-file-text">
                      <strong className="verif-doc-title" title={educationDoc.title}>
                        {educationDoc.title}
                      </strong>
                      <div className="verif-doc-meta">
                        <span className="verif-doc-filename" title={educationDoc.fileName}>
                          {educationDoc.fileName}
                        </span>
                        {educationDoc.fileSize ? (
                          <span>· {formatSize(educationDoc.fileSize)}</span>
                        ) : null}
                        <span>· Uploaded {displayDate(educationDoc.uploadedAt.slice(0, 10))}</span>
                      </div>
                    </div>
                  </div>

                  <div className="verif-doc-actions">
                    <button
                      type="button"
                      className="doc-table-btn is-view"
                      onClick={() => void onPreview(educationDoc)}
                      title="View certificate"
                    >
                      <Eye size={13} aria-hidden />
                      <span>View</span>
                    </button>
                    <button
                      type="button"
                      className="doc-table-btn is-download"
                      onClick={() => void onDownload(educationDoc)}
                      title="Download certificate"
                    >
                      <Download size={13} aria-hidden />
                      <span>Download</span>
                    </button>
                    {allowVerify && educationDoc.verificationStatus === "pending" ? (
                      <>
                        <button
                          type="button"
                          className="doc-table-btn is-approve"
                          style={{ color: "var(--success)" }}
                          disabled={deciding}
                          onClick={() => void decide(educationDoc.id, "approved")}
                          title="Approve certificate"
                        >
                          <CheckCircle2 size={13} aria-hidden />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          className="doc-table-btn is-reject"
                          style={{ color: "var(--danger)" }}
                          disabled={deciding}
                          onClick={() => {
                            setPendingRejectId(educationDoc.id);
                            setRejectReason("");
                          }}
                          title="Reject certificate"
                        >
                          <X size={13} aria-hidden />
                          <span>Reject</span>
                        </button>
                      </>
                    ) : null}
                    {allowDelete ? (
                      <button
                        type="button"
                        className="doc-table-btn is-delete"
                        onClick={() => setPendingDeleteId(educationDoc.id)}
                        title="Delete certificate"
                      >
                        <Trash2 size={13} aria-hidden />
                        <span>Delete</span>
                      </button>
                    ) : null}
                  </div>
                </div>
                {educationDoc.verificationStatus === "rejected" ? (
                  <div
                    style={{
                      marginTop: "0.75rem",
                      padding: "0.5rem 0.75rem",
                      background: "rgba(239, 68, 68, 0.08)",
                      border: "1px solid rgba(239, 68, 68, 0.25)",
                      borderRadius: "6px",
                      fontSize: "0.85rem",
                      color: "var(--danger, #ef4444)",
                    }}
                  >
                    <strong>Rejection reason:</strong>{" "}
                    {educationDoc.rejectionReason || "No specific reason provided."}
                  </div>
                ) : null}
                {educationDoc.verificationStatus === "rejected" && allowUpload ? (
                  <div
                    style={{
                      marginTop: "0.75rem",
                      borderTop: "1px dashed var(--border)",
                      paddingTop: "0.75rem",
                    }}
                  >
                    <p className="hint" style={{ marginBottom: "0.5rem" }}>
                      Upload a replacement document:
                    </p>
                    <div className="verif-upload-box">
                      <div className="verif-dropzone-row">
                        <div className="verif-input-col verif-file-col is-full">
                          <span className="verif-field-label">
                            <UploadCloud size={13} aria-hidden />
                            <span>Document File</span>
                          </span>
                          <label className="verif-file-picker">
                            <UploadCloud size={15} aria-hidden />
                            <span>{educationFile ? "Change file" : "Choose Certificate file"}</span>
                            <input
                              type="file"
                              className="sr-only-file-input"
                              accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
                              onChange={(event) =>
                                setEducationFile(event.target.files?.[0] ?? null)
                              }
                            />
                          </label>
                        </div>
                      </div>

                      {educationFile ? (
                        <div className="verif-selected-row">
                          <div className="verif-file-tag">
                            <CheckCircle2 size={14} className="text-success" aria-hidden />
                            <span className="verif-file-name" title={educationFile.name}>
                              {educationFile.name}
                            </span>
                            <span className="verif-file-size">
                              ({formatSize(educationFile.size)})
                            </span>
                            <button
                              type="button"
                              className="verif-remove-file-btn"
                              onClick={() => setEducationFile(null)}
                              title="Remove file"
                            >
                              <X size={13} aria-hidden />
                            </button>
                          </div>

                          <Button
                            type="button"
                            variant="primary"
                            disabled={requiredUploading === "education_certificate"}
                            onClick={() => void uploadRequired("education_certificate")}
                          >
                            {requiredUploading === "education_certificate"
                              ? "Uploading…"
                              : "Upload Certificate"}
                          </Button>
                        </div>
                      ) : (
                        <p className="verif-format-hint">
                          Supported formats: PDF, Word, JPG, PNG · Max 10 MB
                        </p>
                      )}
                    </div>
                  </div>
                ) : null}
              </>
            ) : allowUpload ? (
              <div className="verif-upload-box">
                <div className="verif-dropzone-row">
                  <div className="verif-input-col verif-file-col is-full">
                    <span className="verif-field-label">
                      <UploadCloud size={13} aria-hidden />
                      <span>Document File</span>
                    </span>
                    <label className="verif-file-picker">
                      <UploadCloud size={15} aria-hidden />
                      <span>{educationFile ? "Change file" : "Choose Certificate file"}</span>
                      <input
                        type="file"
                        className="sr-only-file-input"
                        accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
                        onChange={(event) => setEducationFile(event.target.files?.[0] ?? null)}
                      />
                    </label>
                  </div>
                </div>

                {educationFile ? (
                  <div className="verif-selected-row">
                    <div className="verif-file-tag">
                      <CheckCircle2 size={14} className="text-success" aria-hidden />
                      <span className="verif-file-name" title={educationFile.name}>
                        {educationFile.name}
                      </span>
                      <span className="verif-file-size">({formatSize(educationFile.size)})</span>
                      <button
                        type="button"
                        className="verif-remove-file-btn"
                        onClick={() => setEducationFile(null)}
                        title="Remove file"
                      >
                        <X size={13} aria-hidden />
                      </button>
                    </div>

                    <Button
                      type="button"
                      variant="primary"
                      disabled={requiredUploading === "education_certificate"}
                      onClick={() => void uploadRequired("education_certificate")}
                    >
                      {requiredUploading === "education_certificate"
                        ? "Uploading…"
                        : "Upload Certificate"}
                    </Button>
                  </div>
                ) : (
                  <p className="verif-format-hint">
                    Supported formats: PDF, Word, JPG, PNG · Max 10 MB
                  </p>
                )}
              </div>
            ) : (
              <p className="hint">Educational certificate not uploaded yet.</p>
            )}
          </div>
        </div>
      </div>

      {/* 3. Records Section & Segmented Filter Navigation */}
      <div className="docs-records-section">
        <div className="docs-records-header">
          <div className="docs-records-title-group">
            <h4>All Documents & Records</h4>
            <p className="hint">
              Review, filter, and manage all verified credentials, certifications, and uploaded
              files.
            </p>
          </div>

          {allowUpload && showToolbar ? (
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                if (activeTab === "education") {
                  openUpload("education_certificate", "Degree Certificate");
                } else if (activeTab === "identity") {
                  openUpload("address_proof", "Address Proof");
                } else {
                  openUpload("other");
                }
              }}
            >
              <Plus size={15} aria-hidden /> Upload document
            </Button>
          ) : null}
        </div>

        {/* Filter Navigation Tabs */}
        <div className="docs-filter-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "all"}
            className={`docs-tab-btn ${activeTab === "all" ? "is-active" : ""}`}
            onClick={() => setActiveTab("all")}
          >
            <FileText size={14} aria-hidden />
            <span>All Documents</span>
            <span className="docs-tab-count">{documents.length}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "identity"}
            className={`docs-tab-btn ${activeTab === "identity" ? "is-active" : ""}`}
            onClick={() => setActiveTab("identity")}
          >
            <ShieldCheck size={14} aria-hidden />
            <span>Identity Proofs</span>
            <span className="docs-tab-count">{identityDocs.length}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "education"}
            className={`docs-tab-btn ${activeTab === "education" ? "is-active" : ""}`}
            onClick={() => setActiveTab("education")}
          >
            <GraduationCap size={14} aria-hidden />
            <span>Educational Certificates</span>
            <span className="docs-tab-count">{educationDocs.length}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "other"}
            className={`docs-tab-btn ${activeTab === "other" ? "is-active" : ""}`}
            onClick={() => setActiveTab("other")}
          >
            <FileCheck size={14} aria-hidden />
            <span>Other Records</span>
            <span className="docs-tab-count">{otherDocs.length}</span>
          </button>
        </div>

        {/* 4. Documents Table or Rich Empty State */}
        {filteredDocs.length ? (
          <PagedTable
            items={filteredDocs}
            resetKey={activeTab}
            itemLabel="documents"
            className="data-table-wrap employee-docs-table-wrap"
          >
            {(rows) => (
              <table className="data-table employee-docs-table">
                <thead>
                  <tr>
                    <th className="th-doc-name">Document Name</th>
                    <th className="th-doc-category">Category</th>
                    <th className="th-doc-uploaded">Uploaded</th>
                    <th className="th-doc-expiry">Expiry</th>
                    <th className="th-doc-status">Status</th>
                    <th className="th-doc-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="doc-cell-name">
                        <div className="doc-table-name-cell">
                          <div
                            className={`doc-table-icon-badge ${fileBadgeVariant(row.mimeType, row.fileName)}`}
                            aria-hidden
                          >
                            <FileText size={16} />
                          </div>
                          <div className="doc-table-title-wrap">
                            <button
                              type="button"
                              className="doc-table-title doc-table-open"
                              title={`View ${row.title}`}
                              onClick={() => void onPreview(row)}
                            >
                              {row.title}
                            </button>
                            <div className="doc-table-sub-row">
                              <span className="doc-table-sub" title={row.fileName}>
                                {row.fileName}
                              </span>
                              {row.fileSize ? (
                                <span className="doc-table-size-badge">
                                  {formatSize(row.fileSize)}
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="doc-cell-category">
                        <div className="doc-table-category-cell">
                          <span
                            className={`doc-category-pill ${categoryTheme(row.category || row.documentTypeLabel)}`}
                          >
                            {row.documentTypeLabel || row.category || "General"}
                          </span>
                        </div>
                      </td>
                      <td className="doc-cell-uploaded">
                        <span className="doc-date-text">
                          {displayDate(row.uploadedAt.slice(0, 10))}
                        </span>
                      </td>
                      <td className="doc-cell-expiry">
                        {row.expiresOn ? (
                          <span className="doc-expiry-badge">
                            <Calendar size={12} aria-hidden />
                            <span>{displayDate(row.expiresOn)}</span>
                          </span>
                        ) : (
                          <span className="doc-no-expiry">No expiry</span>
                        )}
                      </td>
                      <td className="doc-cell-status">
                        <span
                          className={`status-pill ${
                            row.verificationStatus === "verified"
                              ? "is-success"
                              : row.verificationStatus === "rejected"
                                ? "is-danger"
                                : "is-attention"
                          }`}
                          style={{ fontSize: "0.76rem" }}
                          title={row.rejectionReason ? `Reason: ${row.rejectionReason}` : undefined}
                        >
                          {displayLabel(row.verificationStatus || "unverified", {
                            unverified: "Unverified",
                            pending: selfProfile ? "Sent for approval" : "Pending",
                            verified: "Verified",
                            rejected: "Rejected",
                          })}
                        </span>
                        {row.verificationStatus === "rejected" && row.rejectionReason ? (
                          <div
                            className="hint"
                            style={{
                              fontSize: "0.72rem",
                              color: "var(--danger)",
                              marginTop: "0.2rem",
                            }}
                          >
                            {row.rejectionReason}
                          </div>
                        ) : null}
                      </td>
                      <td className="doc-table-actions-cell">
                        <div className="doc-table-actions-group">
                          <button
                            type="button"
                            className="doc-table-btn is-view"
                            onClick={() => void onPreview(row)}
                            title="View document"
                          >
                            <Eye size={13} aria-hidden />
                            <span>View</span>
                          </button>
                          <button
                            type="button"
                            className="doc-table-btn is-download"
                            onClick={() => void onDownload(row)}
                            title="Download document"
                          >
                            <Download size={13} aria-hidden />
                            <span>Download</span>
                          </button>
                          {allowVerify && row.verificationStatus === "pending" ? (
                            <>
                              <button
                                type="button"
                                className="doc-table-btn is-approve"
                                style={{ color: "var(--success)" }}
                                disabled={deciding}
                                onClick={() => void decide(row.id, "approved")}
                                title="Approve document"
                              >
                                <CheckCircle2 size={13} aria-hidden />
                                <span>Approve</span>
                              </button>
                              <button
                                type="button"
                                className="doc-table-btn is-reject"
                                style={{ color: "var(--danger)" }}
                                disabled={deciding}
                                onClick={() => {
                                  setPendingRejectId(row.id);
                                  setRejectReason("");
                                }}
                                title="Reject document"
                              >
                                <X size={13} aria-hidden />
                                <span>Reject</span>
                              </button>
                            </>
                          ) : null}
                          {allowUpload ? (
                            <button
                              type="button"
                              className="doc-table-btn is-edit"
                              onClick={() => handleStartEdit(row)}
                              title="Edit document"
                            >
                              <Pencil size={13} aria-hidden />
                              <span>Edit</span>
                            </button>
                          ) : null}
                          {allowDelete ? (
                            <button
                              type="button"
                              className="doc-table-btn is-delete"
                              onClick={() => setPendingDeleteId(row.id)}
                              title="Delete document"
                            >
                              <Trash2 size={13} aria-hidden />
                              <span>Delete</span>
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </PagedTable>
        ) : (
          <div className="employee-docs-empty-state">
            <div className="docs-empty-icon-box" aria-hidden>
              {activeTab === "education" ? (
                <GraduationCap size={28} />
              ) : activeTab === "identity" ? (
                <ShieldCheck size={28} />
              ) : (
                <FileText size={28} />
              )}
            </div>
            <div className="docs-empty-copy">
              <strong>
                {activeTab === "education"
                  ? "No Educational Certificates Found"
                  : activeTab === "identity"
                    ? "No Identity Documents Found"
                    : activeTab === "other"
                      ? "No Supporting Records Found"
                      : emptyLabel || "No Documents on Record Yet"}
              </strong>
              <p className="hint">
                {activeTab === "education"
                  ? "Upload your degree certificates, diplomas, or academic transcripts to display them here."
                  : activeTab === "identity"
                    ? "Upload your government identity cards, passport, or residence proofs."
                    : activeTab === "other"
                      ? "Additional documents like contracts, NDA, or tax forms will appear in this section."
                      : "Upload your mandatory records above or add additional credentials to keep this employee file up to date."}
              </p>
              {allowUpload ? (
                <div className="docs-empty-cta-row">
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => {
                      if (activeTab === "education") {
                        openUpload("education_certificate", "Degree Certificate");
                      } else if (activeTab === "identity") {
                        openUpload("address_proof", "Address Proof");
                      } else {
                        openUpload("other");
                      }
                    }}
                  >
                    <Plus size={14} aria-hidden />
                    {activeTab === "education"
                      ? "Upload Educational Certificate"
                      : activeTab === "identity"
                        ? "Upload Identity Proof"
                        : "Upload Document"}
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {wrapBody(list)}
      <FormModal
        open={uploadOpen}
        title="Upload Document"
        description="Attach and upload files to this employee record."
        busy={uploading}
        submitLabel="Upload documents"
        pinned
        className="employee-doc-upload-modal"
        icon={<UploadCloud size={20} />}
        onClose={() => {
          if (!uploading) {
            setUploadOpen(false);
            resetUploadForm();
          }
        }}
        onSubmit={onUpload}
      >
        <div className="doc-modal-content">
          <div className="doc-modal-field">
            <span className="doc-modal-label">
              Category <span className="req">*</span>
            </span>
            <Select
              value={documentType}
              onChange={setDocumentType}
              options={documentTypes
                .filter((type) => type.key !== "id_proof")
                .map((type) => ({
                  value: type.key,
                  label: type.label,
                }))}
            />
          </div>

          <div className="doc-modal-field">
            <span className="doc-modal-label">
              Document name <span className="req">*</span>
            </span>
            <input
              type="text"
              className="doc-modal-input"
              value={title}
              maxLength={191}
              placeholder="e.g. Master's Degree Certificate, Passport, Signed Offer Letter"
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>

          <div className="doc-modal-field">
            <div className="doc-modal-label-row">
              <span className="doc-modal-label">
                Expiry date {expiryEnabled ? <span className="req">*</span> : null}
              </span>
              {expiryEnabled ? (
                <span
                  className="status-pill is-attention"
                  style={{ fontSize: "0.72rem", padding: "0.1rem 0.45rem" }}
                >
                  Required
                </span>
              ) : (
                <span className="hint" style={{ fontSize: "0.75rem" }}>
                  Optional for this document type
                </span>
              )}
            </div>
            <input
              className="doc-modal-input employee-doc-expiry"
              type="date"
              value={expiryEnabled ? expiresOn : ""}
              disabled={!expiryEnabled}
              required={expiryEnabled}
              aria-disabled={!expiryEnabled}
              onChange={(event) => setExpiresOn(event.target.value)}
            />
          </div>

          <div className="doc-modal-field">
            <span className="doc-modal-label">
              Files <span className="req">*</span>
            </span>
            <div className="doc-dropzone">
              <div className="doc-dropzone-icon-box">
                <UploadCloud size={22} />
              </div>
              <div className="doc-dropzone-text">
                <span className="doc-dropzone-title">Click to choose or drag & drop files</span>
                <span className="doc-dropzone-hint">
                  PDF, Word, JPG, or PNG · 1 KB – 10 MB each
                </span>
              </div>
              <input
                type="file"
                multiple
                className="doc-dropzone-input"
                accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
                onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
              />
            </div>
            {files.length ? (
              <div className="doc-selected-files">
                {files.map((item, index) => (
                  <div key={index} className="doc-file-tag">
                    <div className="doc-file-tag-left">
                      <FileText size={15} style={{ color: "var(--primary)", flexShrink: 0 }} />
                      <span className="doc-file-tag-name" title={item.name}>
                        {item.name}
                      </span>
                      <span className="doc-file-tag-size">({formatSize(item.size)})</span>
                    </div>
                    <button
                      type="button"
                      className="doc-file-tag-remove"
                      onClick={() => setFiles(files.filter((_, i) => i !== index))}
                      title="Remove file"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </FormModal>
      <ConfirmDialog
        open={Boolean(pendingDeleteId)}
        title="Delete document?"
        description={
          documents.find((row) => row.id === pendingDeleteId)
            ? `"${documents.find((row) => row.id === pendingDeleteId)?.title}" will be permanently removed from this employee record. This action cannot be undone.`
            : "This document will be permanently removed from the employee record."
        }
        confirmLabel="Delete document"
        danger
        busy={deleting}
        onClose={() => !deleting && setPendingDeleteId(null)}
        onConfirm={() => void onDelete()}
      />
      <FormModal
        open={Boolean(editDoc)}
        title="Edit Document"
        description="Update details or attach a new file for this document."
        busy={editing}
        submitLabel={editing ? "Saving…" : "Save changes"}
        pinned
        className="employee-doc-upload-modal"
        icon={<Pencil size={20} />}
        onClose={() => {
          if (!editing) {
            setEditDoc(null);
            setEditFile(null);
          }
        }}
        onSubmit={onSaveEdit}
      >
        {editDoc ? (
          <div className="doc-modal-content">
            <div className="doc-modal-field">
              <span className="doc-modal-label">
                Category <span className="req">*</span>
              </span>
              <Select
                value={editDocumentType}
                onChange={setEditDocumentType}
                options={documentTypes
                  .filter((type) => type.key !== "id_proof" || editDocumentType === "id_proof")
                  .map((type) => ({
                    value: type.key,
                    label: type.label,
                  }))}
              />
            </div>

            <div className="doc-modal-field">
              <span className="doc-modal-label">
                Document name <span className="req">*</span>
              </span>
              <input
                type="text"
                className="doc-modal-input"
                value={editTitle}
                maxLength={191}
                placeholder="e.g. Master's Degree Certificate, Passport, Signed Offer Letter"
                onChange={(event) => setEditTitle(event.target.value)}
              />
            </div>

            <div className="doc-modal-field">
              <div className="doc-modal-label-row">
                <span className="doc-modal-label">
                  Expiry date{" "}
                  {documentTypes.find((t) => t.key === editDocumentType)?.hasExpiry ? (
                    <span className="req">*</span>
                  ) : null}
                </span>
                {documentTypes.find((t) => t.key === editDocumentType)?.hasExpiry ? (
                  <span
                    className="status-pill is-attention"
                    style={{ fontSize: "0.72rem", padding: "0.1rem 0.45rem" }}
                  >
                    Required
                  </span>
                ) : (
                  <span className="hint" style={{ fontSize: "0.75rem" }}>
                    Optional for this document type
                  </span>
                )}
              </div>
              <input
                className="doc-modal-input employee-doc-expiry"
                type="date"
                value={editExpiresOn}
                onChange={(event) => setEditExpiresOn(event.target.value)}
              />
            </div>

            <div className="doc-modal-field">
              <span className="doc-modal-label">Files</span>
              <div className="doc-dropzone">
                <div className="doc-dropzone-icon-box">
                  <UploadCloud size={22} />
                </div>
                <div className="doc-dropzone-text">
                  <span className="doc-dropzone-title">
                    {editFile
                      ? "Change replacement file"
                      : "Click to choose or drag & drop replacement file"}
                  </span>
                  <span className="doc-dropzone-hint">
                    PDF, Word, JPG, or PNG · 1 KB – 10 MB (optional)
                  </span>
                </div>
                <input
                  type="file"
                  className="doc-dropzone-input"
                  accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
                  onChange={(event) => setEditFile(event.target.files?.[0] ?? null)}
                />
              </div>

              <div className="doc-selected-files">
                {editFile ? (
                  <div className="doc-file-tag">
                    <div className="doc-file-tag-left">
                      <FileText size={15} style={{ color: "var(--primary)", flexShrink: 0 }} />
                      <span className="doc-file-tag-name" title={editFile.name}>
                        {editFile.name}
                      </span>
                      <span className="doc-file-tag-size">({formatSize(editFile.size)})</span>
                      <span className="hint" style={{ fontSize: "0.72rem", marginLeft: "0.25rem" }}>
                        (Replacement)
                      </span>
                    </div>
                    <button
                      type="button"
                      className="doc-file-tag-remove"
                      onClick={() => setEditFile(null)}
                      title="Keep current file"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ) : (
                  <div className="doc-file-tag">
                    <div className="doc-file-tag-left">
                      <FileText size={15} style={{ color: "var(--primary)", flexShrink: 0 }} />
                      <span className="doc-file-tag-name" title={editDoc.fileName}>
                        {editDoc.fileName}
                      </span>
                      {editDoc.fileSize ? (
                        <span className="doc-file-tag-size">({formatSize(editDoc.fileSize)})</span>
                      ) : null}
                      <span className="hint" style={{ fontSize: "0.72rem", marginLeft: "0.25rem" }}>
                        (Current file)
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : null}
      </FormModal>
      {previewDoc ? (
        <EmployeeDocumentModal
          document={previewDoc}
          blobUrl={previewBlobUrl}
          loading={previewLoading}
          error={previewError}
          onClose={closePreview}
          onDownload={() => void onDownload(previewDoc)}
          onRetry={() => void onPreview(previewDoc)}
          onOpenInNewTab={() => void onOpenInNewTab(previewDoc)}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(pendingRejectId)}
        title="Reject document?"
        description={
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "0.75rem",
              marginTop: "0.5rem",
            }}
          >
            <p style={{ margin: 0 }}>
              The employee will be notified that this document was rejected so they can re-upload.
            </p>
            <label
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.35rem",
                fontSize: "0.85rem",
                fontWeight: 500,
              }}
            >
              <span>Reason for rejection (optional)</span>
              <textarea
                className="doc-modal-input"
                rows={3}
                value={rejectReason}
                maxLength={500}
                placeholder="e.g. Expired document, blurry text, incorrect file uploaded..."
                onChange={(event) => setRejectReason(event.target.value)}
                style={{ resize: "vertical", fontFamily: "inherit" }}
              />
            </label>
          </div>
        }
        confirmLabel="Reject document"
        danger
        busy={deciding}
        onClose={() => {
          if (!deciding) {
            setPendingRejectId(null);
            setRejectReason("");
          }
        }}
        onConfirm={() => {
          if (pendingRejectId) {
            void decide(pendingRejectId, "rejected", rejectReason.trim() || undefined);
          }
        }}
      />
    </>
  );
}
