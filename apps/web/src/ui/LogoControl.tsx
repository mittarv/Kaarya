import { useEffect, useId, useRef, useState, type ChangeEvent } from "react";
import { readLogoFile } from "../lib/org";

type Props = {
  previewUrl: string | null;
  alt?: string;
  readOnly?: boolean;
  error?: string;
  hint?: string;
  emptyLabel?: string;
  onPicked: (dataUrl: string) => void;
  onRemove?: () => void;
  onError?: (message: string) => void;
};

export default function LogoControl({
  previewUrl,
  alt = "Logo preview",
  readOnly = false,
  error,
  hint = "PNG · JPEG · WebP · SVG · max 1.5 MB",
  emptyLabel,
  onPicked,
  onRemove,
  onError,
}: Props) {
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [viewOpen, setViewOpen] = useState(false);

  const hasLogo = Boolean(previewUrl);
  const addLabel = emptyLabel ?? (readOnly ? "No logo" : "Add logo");

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        setViewOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const openFilePicker = () => {
    setMenuOpen(false);
    fileRef.current?.click();
  };

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    try {
      const dataUrl = await readLogoFile(file);
      onPicked(dataUrl);
      onError?.("");
    } catch (err) {
      onError?.(
        err instanceof Error ? err.message : "Unable to upload the company logo. Please try again.",
      );
    }
  };

  const onTileClick = () => {
    if (readOnly) {
      if (hasLogo) {
        setViewOpen(true);
      }
      return;
    }
    if (!hasLogo) {
      openFilePicker();
      return;
    }
    setMenuOpen((open) => !open);
  };

  return (
    <div className="logo-control" ref={rootRef}>
      <button
        type="button"
        className={`logo-picker ${hasLogo ? "has-logo" : ""} ${menuOpen ? "is-open" : ""}`}
        onClick={onTileClick}
        aria-haspopup={hasLogo && !readOnly ? "menu" : undefined}
        aria-expanded={hasLogo && !readOnly ? menuOpen : undefined}
        aria-controls={hasLogo && !readOnly ? menuId : undefined}
        aria-label={hasLogo ? (readOnly ? "View logo" : "Logo options") : addLabel}
      >
        {hasLogo ? (
          <img src={previewUrl!} alt="" />
        ) : (
          <span className="logo-picker-empty">
            <span className="logo-picker-title">{addLabel}</span>
            {!readOnly && hint ? <span className="logo-picker-hint">{hint}</span> : null}
          </span>
        )}
      </button>

      {menuOpen && hasLogo && !readOnly ? (
        <div className="logo-menu" role="menu" id={menuId}>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setMenuOpen(false);
              setViewOpen(true);
            }}
          >
            View
          </button>
          <button type="button" role="menuitem" onClick={openFilePicker}>
            Change
          </button>
          {onRemove ? (
            <button
              type="button"
              role="menuitem"
              className="is-danger"
              onClick={() => {
                setMenuOpen(false);
                onRemove();
              }}
            >
              Delete
            </button>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="field-error">{error}</p> : null}

      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="logo-file-input"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => void onFile(event)}
      />

      {viewOpen && previewUrl ? (
        <div className="logo-view-overlay" role="presentation" onClick={() => setViewOpen(false)}>
          <div
            className="logo-view-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={alt}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="logo-view-head">
              <strong>Logo</strong>
              <button type="button" className="text-btn" onClick={() => setViewOpen(false)}>
                Close
              </button>
            </div>
            <img src={previewUrl} alt={alt} />
            {!readOnly ? (
              <div className="logo-view-actions">
                <button type="button" className="text-btn" onClick={openFilePicker}>
                  Change
                </button>
                {onRemove ? (
                  <button
                    type="button"
                    className="text-btn is-danger"
                    onClick={() => {
                      setViewOpen(false);
                      onRemove();
                    }}
                  >
                    Delete
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
