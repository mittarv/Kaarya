import { useRef, useState, type DragEvent } from "react";
import { Upload } from "lucide-react";

export default function FilePicker({
  accept,
  file,
  onChange,
  label = "Choose file",
  hint = "PDF, Word, JPG or PNG",
  id,
  disabled = false,
  onFiles,
}: {
  accept: string;
  file: File | null;
  onChange: (file: File | null) => void;
  label?: string;
  hint?: string;
  id?: string;
  disabled?: boolean;
  /** Lets the user pick several files. Called in place of `onChange`. */
  onFiles?: (files: File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const pick = (next: FileList | null) => {
    if (disabled) return;
    if (onFiles) {
      if (next?.length) onFiles(Array.from(next));
    } else {
      onChange(next?.[0] ?? null);
    }
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  };

  const onDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setOver(false);
    if (disabled) return;
    if (event.dataTransfer.files.length > 0) {
      pick(event.dataTransfer.files);
    }
  };

  return (
    <div
      className={`file-picker${over ? " is-over" : ""}${file ? " has-file" : ""}${disabled ? " is-disabled" : ""}`}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={Boolean(onFiles)}
        hidden
        disabled={disabled}
        onChange={(event) => pick(event.target.files)}
      />
      <button
        id={id}
        type="button"
        className="file-picker-target"
        disabled={disabled}
        tabIndex={disabled ? -1 : undefined}
        onClick={() => {
          if (!disabled) inputRef.current?.click();
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <span className="file-picker-icon" aria-hidden>
          <Upload size={18} strokeWidth={2.2} />
        </span>
        <span className="file-picker-copy">
          <strong>{file ? file.name : label}</strong>
          <small>
            {file ? `${Math.max(1, Math.round(file.size / 1024))} KB · Click to replace` : hint}
          </small>
        </span>
      </button>
    </div>
  );
}
