import { useEffect, useRef, useState, useMemo, type FormEvent, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import { api } from "../../lib/api";
import { IconX, IconCalendar, IconChevronDown, IconUploadTray, IconCheck } from "../admin/icons";

export type PolicyAddModalProps = {
  isOpen: boolean;
  onClose: () => void;
  categories: string[];
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  onReload: () => Promise<void>;
};

const DEFAULT_CATEGORIES = [
  "Attendance",
  "Leave",
  "Compliance",
  "Code of Conduct",
  "Health & Safety",
  "Benefits & Compensation",
  "Remote Work",
  "Information Security",
  "General",
];

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const MIN_FILE_BYTES = 1024; // 1 KB
const ACCEPTED_FILE_TYPES =
  ".pdf,.docx,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function PolicyAddModal({
  isOpen,
  onClose,
  categories,
  onSuccess,
  onError,
  onReload,
}: PolicyAddModalProps) {
  // Form state
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Attendance");
  const [isCustomCategory, setIsCustomCategory] = useState(false);
  const [customCategory, setCustomCategory] = useState("");
  const [effectiveOn, setEffectiveOn] = useState("");
  const [contentType, setContentType] = useState<"file" | "link" | "text">("file");
  const [file, setFile] = useState<File | null>(null);
  const [externalUrl, setExternalUrl] = useState("");
  const [bodyText, setBodyText] = useState("");
  const [applicability, setApplicability] = useState<"mandatory" | "optional">("mandatory");
  const [requiresAcknowledgement, setRequiresAcknowledgement] = useState(true);
  const [changeSummary, setChangeSummary] = useState("");

  const [isDragging, setIsDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [isCategoryOpen, setIsCategoryOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const categoryTriggerRef = useRef<HTMLButtonElement>(null);
  const categoryMenuRef = useRef<HTMLDivElement>(null);
  const categoryWrapRef = useRef<HTMLDivElement>(null);

  // Merge default categories with existing organization categories
  const categoryOptions = useMemo(() => {
    const set = new Set<string>(DEFAULT_CATEGORIES);
    for (const cat of categories) {
      if (cat?.trim()) set.add(cat.trim());
    }
    return Array.from(set);
  }, [categories]);

  // Reset form when modal opens
  useEffect(() => {
    if (isOpen) {
      setTitle("");
      setCategory(categoryOptions[0] || "Attendance");
      setIsCustomCategory(false);
      setCustomCategory("");
      setIsCategoryOpen(false);
      setEffectiveOn("");
      setContentType("file");
      setFile(null);
      setExternalUrl("");
      setBodyText("");
      setApplicability("mandatory");
      setRequiresAcknowledgement(true);
      setChangeSummary("");
      setFormError("");
      setBusy(false);
    }
  }, [isOpen, categoryOptions]);

  // Outside click & escape listeners for category dropdown
  useEffect(() => {
    if (!isCategoryOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (categoryWrapRef.current && !categoryWrapRef.current.contains(e.target as Node)) {
        setIsCategoryOpen(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsCategoryOpen(false);
        categoryTriggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isCategoryOpen]);

  // Escape key listener for modal
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        if (isCategoryOpen) {
          // handled by category dropdown
          return;
        }
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, busy, isCategoryOpen, onClose]);

  if (!isOpen) return null;

  // File handling
  const handleFile = (selectedFile: File) => {
    if (selectedFile.size > MAX_FILE_BYTES) {
      setFormError("File exceeds the 10 MB limit.");
      return;
    }
    if (selectedFile.size < MIN_FILE_BYTES) {
      setFormError("File must be at least 1 KB.");
      return;
    }
    setFile(selectedFile);
    setFormError("");
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) handleFile(f);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) handleFile(f);
  };

  // Applicability & Acknowledgement sync
  const handleSelectMandatory = () => {
    setApplicability("mandatory");
    setRequiresAcknowledgement(true);
  };

  const handleSelectOptional = () => {
    setApplicability("optional");
    setRequiresAcknowledgement(false);
  };

  const handleToggleAcknowledgement = () => {
    const next = !requiresAcknowledgement;
    setRequiresAcknowledgement(next);
    setApplicability(next ? "mandatory" : "optional");
  };

  // Custom Category dropdown selection & keyboard navigation
  const handleCategorySelect = (selectedCat: string) => {
    if (selectedCat === "__CUSTOM__") {
      setIsCustomCategory(true);
      setCustomCategory("");
    } else {
      setCategory(selectedCat);
      setIsCustomCategory(false);
    }
    setIsCategoryOpen(false);
    categoryTriggerRef.current?.focus();
  };

  const handleCategoryTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setIsCategoryOpen(true);
      setTimeout(() => {
        const selectedBtn = categoryMenuRef.current?.querySelector<HTMLButtonElement>(
          ".policy-add-dropdown-option.is-selected",
        );
        const firstBtn = categoryMenuRef.current?.querySelector<HTMLButtonElement>(
          ".policy-add-dropdown-option",
        );
        (selectedBtn || firstBtn)?.focus();
      }, 0);
    }
  };

  const handleCategoryMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(
      categoryMenuRef.current?.querySelectorAll<HTMLButtonElement>(".policy-add-dropdown-option") ||
        [],
    );
    if (!buttons.length) return;
    const currentIndex = buttons.findIndex((btn) => btn === document.activeElement);

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const nextIndex = currentIndex < buttons.length - 1 ? currentIndex + 1 : 0;
      buttons[nextIndex]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prevIndex = currentIndex > 0 ? currentIndex - 1 : buttons.length - 1;
      buttons[prevIndex]?.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      buttons[0]?.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      buttons[buttons.length - 1]?.focus();
    } else if (e.key === "Tab") {
      setIsCategoryOpen(false);
    }
  };

  // Form submission
  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError("");

    // Validate Title
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setFormError("Policy title is required.");
      return;
    }
    if (trimmedTitle.length < 2) {
      setFormError("Policy title must be at least 2 characters.");
      return;
    }

    // Validate Category
    const finalCategory = isCustomCategory ? customCategory.trim() : category.trim();
    if (!finalCategory) {
      setFormError("Please select or enter a policy category.");
      return;
    }

    // Validate Content
    if (contentType === "file") {
      if (!file) {
        setFormError("Please upload a policy document file before publishing.");
        return;
      }
    } else if (contentType === "link") {
      const trimmedUrl = externalUrl.trim();
      if (!trimmedUrl) {
        setFormError("Please enter a valid document link.");
        return;
      }
      if (!/^https?:\/\//i.test(trimmedUrl)) {
        setFormError("Link must start with http:// or https://");
        return;
      }
    } else if (contentType === "text") {
      if (!bodyText.trim()) {
        setFormError("Please enter policy text before publishing.");
        return;
      }
    }

    setBusy(true);

    try {
      const payload = new FormData();
      payload.append("title", trimmedTitle);
      payload.append("category", finalCategory);
      if (effectiveOn) payload.append("effectiveOn", effectiveOn);
      payload.append("requiresAcknowledgement", String(requiresAcknowledgement));
      payload.append("publish", "true");

      if (contentType === "file" && file) {
        payload.append("file", file, file.name);
        if (changeSummary.trim()) {
          payload.append("body", changeSummary.trim());
        }
      } else if (contentType === "link") {
        payload.append("externalUrl", externalUrl.trim());
        if (changeSummary.trim()) {
          payload.append("body", changeSummary.trim());
        }
      } else if (contentType === "text") {
        payload.append("body", bodyText.trim());
      }

      const body = await api<{ success: true; message: string }>(
        "/api/platform/handbook-policies",
        {
          method: "POST",
          body: payload,
        },
      );

      onClose();
      onSuccess(body.message);
      await onReload();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not create organization policy.";
      setFormError(msg);
      onError(msg);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="policy-add-modal-overlay"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="policy-add-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="policy-add-modal-title"
      >
        {/* Modal Header */}
        <header className="policy-add-modal-header">
          <div className="policy-add-modal-header-copy">
            <h2 id="policy-add-modal-title" className="policy-add-modal-title">
              Add Policy
            </h2>
            <p className="policy-add-modal-subtitle">
              Save as a draft, or publish the policy for the selected entities.
            </p>
          </div>
          <button
            type="button"
            className="policy-add-modal-close"
            onClick={onClose}
            disabled={busy}
            aria-label="Close dialog"
          >
            <IconX width={18} height={18} aria-hidden />
          </button>
        </header>

        {/* Modal Form Body */}
        <form
          id="policy-add-form"
          onSubmit={(e) => void handleSubmit(e)}
          className="policy-add-form"
        >
          <div className="policy-add-modal-body">
            {formError ? (
              <div className="policy-add-error-banner" role="alert">
                {formError}
              </div>
            ) : null}

            {/* Section 1: Policy Details */}
            <section className="policy-add-card policy-add-card-details">
              <h3 className="policy-add-card-title">Policy details</h3>

              <div className="policy-add-card-details-fields">
                <div className="policy-add-field">
                  <label className="policy-add-label" htmlFor="policy-add-title">
                    Policy title <span className="policy-add-required">*</span>
                  </label>
                  <input
                    id="policy-add-title"
                    type="text"
                    className="policy-add-input"
                    placeholder="Enter policy title"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    maxLength={191}
                    disabled={busy}
                    required
                  />
                </div>

                <div className="policy-add-grid-2">
                  <div className="policy-add-field">
                    <label className="policy-add-label" htmlFor="policy-add-category-trigger">
                      Category <span className="policy-add-required">*</span>
                    </label>
                    {!isCustomCategory ? (
                      <div
                        ref={categoryWrapRef}
                        className={`policy-add-dropdown-wrap ${isCategoryOpen ? "is-open" : ""}`}
                      >
                        <button
                          ref={categoryTriggerRef}
                          type="button"
                          id="policy-add-category-trigger"
                          className="policy-add-dropdown-trigger"
                          onClick={() => setIsCategoryOpen((prev) => !prev)}
                          onKeyDown={handleCategoryTriggerKeyDown}
                          aria-haspopup="listbox"
                          aria-expanded={isCategoryOpen}
                          aria-label="Category"
                          disabled={busy}
                        >
                          <span className="policy-add-dropdown-trigger-label">
                            {category || "Select category"}
                          </span>
                          <IconChevronDown
                            width={14}
                            height={14}
                            className={`policy-add-dropdown-chevron ${isCategoryOpen ? "is-open" : ""}`}
                            aria-hidden
                          />
                        </button>

                        {isCategoryOpen ? (
                          <div
                            ref={categoryMenuRef}
                            className="policy-add-dropdown-menu"
                            role="listbox"
                            aria-label="Category"
                            onKeyDown={handleCategoryMenuKeyDown}
                          >
                            {categoryOptions.map((cat) => {
                              const isSelected = cat === category;
                              return (
                                <button
                                  key={cat}
                                  type="button"
                                  role="option"
                                  aria-selected={isSelected}
                                  className={`policy-add-dropdown-option ${isSelected ? "is-selected" : ""}`}
                                  onClick={() => handleCategorySelect(cat)}
                                >
                                  <span>{cat}</span>
                                </button>
                              );
                            })}
                            <div className="policy-add-dropdown-divider" />
                            <button
                              type="button"
                              role="option"
                              className="policy-add-dropdown-option policy-add-dropdown-custom-option"
                              onClick={() => handleCategorySelect("__CUSTOM__")}
                            >
                              <span>+ Add Custom Category…</span>
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <div className="policy-add-custom-cat-wrap">
                        <input
                          type="text"
                          className="policy-add-input"
                          placeholder="Enter custom category"
                          value={customCategory}
                          onChange={(e) => setCustomCategory(e.target.value)}
                          maxLength={120}
                          disabled={busy}
                        />
                        <button
                          type="button"
                          className="policy-add-custom-cat-back"
                          onClick={() => setIsCustomCategory(false)}
                        >
                          Choose existing
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="policy-add-field">
                    <label className="policy-add-label" htmlFor="policy-add-effective-date">
                      Effective date <span className="policy-add-required">*</span>
                    </label>
                    <div className="policy-add-date-wrap">
                      <input
                        id="policy-add-effective-date"
                        type="date"
                        className="policy-add-input policy-add-date-input"
                        value={effectiveOn}
                        onChange={(e) => setEffectiveOn(e.target.value)}
                        onClick={(e) => {
                          try {
                            (e.currentTarget as HTMLInputElement).showPicker?.();
                          } catch {
                            // ignore if unsupported
                          }
                        }}
                        disabled={busy}
                      />
                      <IconCalendar
                        width={16}
                        height={16}
                        className="policy-add-date-icon"
                        aria-hidden
                      />
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Section 2: Policy Document */}
            <section className="policy-add-card policy-add-card-document">
              <h3 className="policy-add-card-title">Policy document</h3>

              <div className="policy-add-field">
                <span className="policy-add-label">
                  Content type <span className="policy-add-required">*</span>
                </span>
                <div className="policy-add-tabs" role="tablist" aria-label="Content type">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={contentType === "file"}
                    className={`policy-add-tab ${contentType === "file" ? "is-active" : ""}`}
                    onClick={() => setContentType("file")}
                    disabled={busy}
                  >
                    File
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={contentType === "link"}
                    className={`policy-add-tab ${contentType === "link" ? "is-active" : ""}`}
                    onClick={() => setContentType("link")}
                    disabled={busy}
                  >
                    Link
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={contentType === "text"}
                    className={`policy-add-tab ${contentType === "text" ? "is-active" : ""}`}
                    onClick={() => setContentType("text")}
                    disabled={busy}
                  >
                    Text
                  </button>
                </div>
              </div>

              {/* Tab 1: File Upload */}
              {contentType === "file" ? (
                <div className="policy-add-content-pane">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={ACCEPTED_FILE_TYPES}
                    className="policy-add-file-hidden"
                    onChange={handleFileInputChange}
                    disabled={busy}
                  />

                  {!file ? (
                    <div
                      className={`policy-add-dropzone ${isDragging ? "is-dragging" : ""}`}
                      onClick={() => fileInputRef.current?.click()}
                      onDragOver={handleDragOver}
                      onDragLeave={handleDragLeave}
                      onDrop={handleDrop}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          fileInputRef.current?.click();
                        }
                      }}
                    >
                      <IconUploadTray
                        width={24}
                        height={24}
                        className="policy-add-dropzone-icon"
                        aria-hidden
                      />
                      <p className="policy-add-dropzone-title">
                        Drag and drop a file here or browse
                      </p>
                      <p className="policy-add-dropzone-sub">Supports PDF, DOCX · Up to 10 MB</p>
                    </div>
                  ) : (
                    <div className="policy-add-file-selected">
                      <div className="policy-add-file-info">
                        <IconCheck width={18} height={18} className="policy-add-file-check" />
                        <div>
                          <p className="policy-add-file-name">{file.name}</p>
                          <p className="policy-add-file-size">{formatFileSize(file.size)}</p>
                        </div>
                      </div>
                      <div className="policy-add-file-actions">
                        <button
                          type="button"
                          className="policy-add-file-btn"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={busy}
                        >
                          Change
                        </button>
                        <button
                          type="button"
                          className="policy-add-file-remove"
                          onClick={() => setFile(null)}
                          disabled={busy}
                          aria-label="Remove uploaded file"
                        >
                          <IconX width={16} height={16} aria-hidden />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : null}

              {/* Tab 2: External Link */}
              {contentType === "link" ? (
                <div className="policy-add-content-pane">
                  <div className="policy-add-field">
                    <label className="policy-add-label" htmlFor="policy-add-external-url">
                      Document link <span className="policy-add-required">*</span>
                    </label>
                    <input
                      id="policy-add-external-url"
                      type="url"
                      className="policy-add-input"
                      placeholder="https://docs.google.com/..."
                      value={externalUrl}
                      onChange={(e) => setExternalUrl(e.target.value)}
                      maxLength={2000}
                      disabled={busy}
                    />
                    <small className="policy-add-helper">
                      Supports public links to Google Docs, Notion, or internal intranet pages.
                    </small>
                  </div>
                </div>
              ) : null}

              {/* Tab 3: Text */}
              {contentType === "text" ? (
                <div className="policy-add-content-pane">
                  <div className="policy-add-field">
                    <label className="policy-add-label" htmlFor="policy-add-body-text">
                      Policy text <span className="policy-add-required">*</span>
                    </label>
                    <textarea
                      id="policy-add-body-text"
                      className="policy-add-textarea policy-add-body-textarea"
                      placeholder="Paste or type the policy text employees should read…"
                      value={bodyText}
                      onChange={(e) => setBodyText(e.target.value)}
                      rows={6}
                      disabled={busy}
                    />
                    <small className="policy-add-helper">
                      Employees can read this full text directly in the policy viewer.
                    </small>
                  </div>
                </div>
              ) : null}
            </section>

            {/* Section 3: Policy Settings */}
            <section className="policy-add-card policy-add-card-settings">
              <h3 className="policy-add-card-title">Policy settings</h3>

              <div className="policy-add-field">
                <span className="policy-add-label">
                  Applicability <span className="policy-add-required">*</span>
                </span>
                <div className="policy-add-applicability-grid">
                  {/* Card 1: Mandatory */}
                  <div
                    className={`policy-add-radio-card ${
                      applicability === "mandatory" ? "is-selected" : ""
                    }`}
                    onClick={handleSelectMandatory}
                    role="radio"
                    aria-checked={applicability === "mandatory"}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleSelectMandatory();
                      }
                    }}
                  >
                    <div
                      className={`policy-add-radio-circle ${
                        applicability === "mandatory" ? "is-checked" : ""
                      }`}
                    >
                      {applicability === "mandatory" ? (
                        <div className="policy-add-radio-dot" />
                      ) : null}
                    </div>
                    <div className="policy-add-radio-copy">
                      <strong className="policy-add-radio-title">Mandatory</strong>
                      <span className="policy-add-radio-desc">
                        Employees must acknowledge this policy.
                      </span>
                    </div>
                  </div>

                  {/* Card 2: Optional */}
                  <div
                    className={`policy-add-radio-card ${
                      applicability === "optional" ? "is-selected" : ""
                    }`}
                    onClick={handleSelectOptional}
                    role="radio"
                    aria-checked={applicability === "optional"}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleSelectOptional();
                      }
                    }}
                  >
                    <div
                      className={`policy-add-radio-circle ${
                        applicability === "optional" ? "is-checked" : ""
                      }`}
                    >
                      {applicability === "optional" ? (
                        <div className="policy-add-radio-dot" />
                      ) : null}
                    </div>
                    <div className="policy-add-radio-copy">
                      <strong className="policy-add-radio-title">Optional</strong>
                      <span className="policy-add-radio-desc">
                        Employees can view without acknowledgement.
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Checkbox: Require Acknowledgement */}
              <div
                className="policy-add-checkbox-row"
                onClick={handleToggleAcknowledgement}
                role="checkbox"
                aria-checked={requiresAcknowledgement}
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleToggleAcknowledgement();
                  }
                }}
              >
                <div
                  className={`policy-add-checkbox-box ${
                    requiresAcknowledgement ? "is-checked" : ""
                  }`}
                >
                  {requiresAcknowledgement ? (
                    <IconCheck
                      width={12}
                      height={12}
                      className="policy-add-checkbox-check"
                      aria-hidden
                    />
                  ) : null}
                </div>
                <div className="policy-add-checkbox-copy">
                  <strong className="policy-add-checkbox-title">Require acknowledgement</strong>
                  <span className="policy-add-checkbox-desc">
                    Employees confirm they've read and understood the policy.
                  </span>
                </div>
              </div>

              {/* Change Summary */}
              <div className="policy-add-field policy-add-summary-field">
                <label className="policy-add-label" htmlFor="policy-add-change-summary">
                  Change summary
                </label>
                <textarea
                  id="policy-add-change-summary"
                  className="policy-add-textarea policy-add-summary-textarea"
                  placeholder="Describe what's updated in this version."
                  value={changeSummary}
                  onChange={(e) => setChangeSummary(e.target.value)}
                  maxLength={300}
                  rows={3}
                  disabled={busy}
                />
                <div className="policy-add-summary-counter">{changeSummary.length} / 300</div>
              </div>
            </section>
          </div>

          {/* Modal Footer */}
          <footer className="policy-add-modal-footer">
            <button
              type="button"
              className="policy-add-btn-cancel"
              onClick={onClose}
              disabled={busy}
            >
              Cancel
            </button>
            <button type="submit" className="policy-add-btn-submit" disabled={busy}>
              {busy ? "Publishing…" : "Publish Policy"}
            </button>
          </footer>
        </form>
      </div>
    </div>,
    document.body,
  );
}
