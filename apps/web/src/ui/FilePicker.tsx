import { useRef, useState, type DragEvent } from "react";
import { Upload } from "lucide-react";

export default function FilePicker({
  accept,
  file,
  onChange,
  label = "Choose file",
  hint = "PDF, Word, JPG or PNG",
}: {
  accept: string;
  file: File | null;
  onChange: (file: File | null) => void;
  label?: string;
  hint?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const pick = (next: File | null) => {
    onChange(next);
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  };

  const onDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setOver(false);
    const next = event.dataTransfer.files?.[0] ?? null;
    if (next) {
      pick(next);
    }
  };

  return (
    <div className={`file-picker${over ? " is-over" : ""}${file ? " has-file" : ""}`}>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        hidden
        onChange={(event) => pick(event.target.files?.[0] ?? null)}
      />
      <button
        type="button"
        className="file-picker-target"
        onClick={() => inputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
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
