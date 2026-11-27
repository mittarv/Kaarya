import { useRef, type ChangeEvent } from "react";
import { X } from "lucide-react";
import { UploadCloudIcon } from "./EntityIcons";

type EntityLogoUploadProps = {
  previewUrl: string | null;
  readOnly?: boolean;
  onPicked: (file: File) => void;
  onRemove: () => void;
  onError?: (message: string) => void;
};

export function EntityLogoUpload({
  previewUrl,
  readOnly = false,
  onPicked,
  onRemove,
  onError,
}: EntityLogoUploadProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    // Enforce max 2MB (2 * 1024 * 1024 bytes)
    if (file.size > 2 * 1024 * 1024) {
      onError?.("Logo must be under 2MB.");
      return;
    }

    // Accept PNG and JPG/JPEG
    const allowed = ["image/png", "image/jpeg", "image/jpg"];
    if (!allowed.includes(file.type)) {
      onError?.("Logo must be a PNG or JPG file.");
      return;
    }

    onPicked(file);
    onError?.("");
  };

  const handleBoxClick = () => {
    if (readOnly) return;
    fileInputRef.current?.click();
  };

  return (
    <div className="entity-logo-upload-area">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/jpg"
        style={{ display: "none" }}
        onChange={handleFileChange}
        disabled={readOnly}
      />
      <div
        className={`entity-logo-dropzone ${readOnly ? "is-readonly" : ""}`}
        onClick={handleBoxClick}
        role="button"
        tabIndex={readOnly ? -1 : 0}
        onKeyDown={(e) => {
          if (!readOnly && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            handleBoxClick();
          }
        }}
        aria-label={previewUrl ? "Change entity logo" : "Add entity logo"}
      >
        {previewUrl ? (
          <div className="entity-logo-preview-wrap">
            <img src={previewUrl} alt="Entity logo preview" className="entity-logo-img" />
            {!readOnly ? (
              <button
                type="button"
                className="entity-logo-remove-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove();
                }}
                aria-label="Remove logo"
              >
                <X size={14} />
              </button>
            ) : null}
          </div>
        ) : (
          <div className="entity-logo-empty">
            <UploadCloudIcon size={24} color="#4B5563" />
            <span className="entity-logo-add-text">Add logo</span>
            <span className="entity-logo-hint-text">PNG/JPG • Max 2MB</span>
          </div>
        )}
      </div>
      <span className="entity-logo-caption">Entity logo</span>
    </div>
  );
}
