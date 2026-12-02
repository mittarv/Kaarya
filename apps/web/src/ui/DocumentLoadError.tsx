import { RefreshCw } from "lucide-react";
import Button from "./Button";

export const isAbortError = (error: unknown) =>
  error instanceof DOMException && error.name === "AbortError";

export const loadErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message.trim() ? error.message : fallback;

const HIDDEN_NAMED_DOCUMENT_TYPES = new Set([
  "id_proof",
  "address_proof",
  "identity_document",
  "bank_statutory",
  "tax_form",
]);

export const filterNamedDocuments = <T extends { documentType: string }>(
  rows: readonly T[],
  includeTypes?: readonly string[],
) =>
  rows.filter((row) =>
    includeTypes
      ? includeTypes.includes(row.documentType)
      : !HIDDEN_NAMED_DOCUMENT_TYPES.has(row.documentType),
  );

export const namedDocumentsViewState = (input: {
  canEdit: boolean;
  editing: boolean;
  canUpload?: boolean;
  canDelete?: boolean;
  hint?: string;
  hasQuickDocuments?: boolean;
}) => {
  const showUploadControls = input.canUpload ?? input.canEdit;
  return {
    showUploadControls,
    allowUpload: input.editing && showUploadControls,
    allowDelete: input.editing && (input.canDelete ?? input.canEdit),
    resolvedHint:
      input.hint ?? (input.hasQuickDocuments ? "" : "Add a document name and upload the file."),
  };
};

/** Inline error banner with retry so passive list failures stay scoped to their section. */
export function DocumentLoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="document-load-error" role="alert">
      <p className="field-error">{message}</p>
      <Button type="button" variant="ghost" className="btn-sm" onClick={onRetry}>
        <RefreshCw size={14} aria-hidden />
        <span>Retry</span>
      </Button>
    </div>
  );
}
