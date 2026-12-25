import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Download, FileText, RefreshCw, Send } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { form16Name, formatFileSize, type MyForm16, type MyForm16Year } from "../lib/form16";
import { downloadFromApi, formatShortDate } from "../lib/payroll";
import Button from "./Button";
import FromEntityTag from "./FromEntityTag";
import LoadingMark from "./LoadingMark";

const BASE = "/api/org/me/form16";

export default function MyForm16Panel({ focusYear }: { focusYear: string | null }) {
  const { showError, showSuccess } = useAppSnackbar();
  const [data, setData] = useState<MyForm16 | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api<{ success: true; data: MyForm16 }>(BASE);
      setData(res.data);
      setLoadError(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not load Form 130.";
      showError(message);
      setLoadError(message);
    }
  }, [showError]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!data || !focusYear) return;
    document.getElementById(`form16-${focusYear}`)?.scrollIntoView({ block: "center" });
  }, [data, focusYear]);

  const download = async (doc: MyForm16Year["documents"][number], year: MyForm16Year) => {
    setBusy(doc.id);
    try {
      await downloadFromApi(
        `${BASE}/${doc.id}/file`,
        `${form16Name(year.financialYear).replace(" ", "")}_${doc.documentType}_FY${year.financialYear}.pdf`,
      );
    } catch (err) {
      showError(
        err instanceof Error
          ? err.message
          : `Could not download ${form16Name(year.financialYear)}.`,
      );
    } finally {
      setBusy(null);
    }
  };

  const request = async (year: MyForm16Year) => {
    setBusy(`request:${year.financialYear}`);
    try {
      await api(`${BASE}/requests`, {
        method: "POST",
        body: JSON.stringify({ financialYear: year.financialYear }),
      });
      showSuccess(
        `Finance has been asked for your ${form16Name(year.financialYear)} for ${year.label}.`,
      );
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not send the request.");
    } finally {
      setBusy(null);
    }
  };

  if (!data) {
    return loadError ? (
      <div className="payrun-empty">
        <AlertTriangle size={28} aria-hidden />
        <h3>Form 130 could not be loaded</h3>
        <p>{loadError}</p>
        <Button variant="ghost" onClick={() => void load()}>
          <RefreshCw size={15} aria-hidden /> Try again
        </Button>
      </div>
    ) : (
      <LoadingMark label="Loading Form 130" />
    );
  }

  if (data.years.length === 0) {
    return (
      <div className="payrun-empty">
        <FileText size={30} aria-hidden />
        <h3>No Form 130 yet</h3>
        <p>
          Form 130 is issued after each financial year ends (31 March). It will appear here once
          Finance publishes it.
        </p>
      </div>
    );
  }

  return (
    <div className="form16-years">
      <p className="payrun-hint">Issued by {data.entityName}</p>
      {data.years.map((year) => (
        <section
          key={year.financialYear}
          id={`form16-${year.financialYear}`}
          className={`form16-year${focusYear === year.financialYear ? " is-focus" : ""}`}
        >
          <header>
            <h3>{year.label}</h3>
            <span className="payrun-muted">
              1 Apr {year.financialYear.slice(0, 4)} – 31 Mar{" "}
              {Number(year.financialYear.slice(0, 4)) + 1}
            </span>
          </header>
          {year.documents.length ? (
            <ul>
              {year.documents.map((doc) => (
                <li key={doc.id}>
                  <FileText size={18} aria-hidden />
                  <div>
                    <strong>
                      {doc.documentLabel}
                      {doc.revised ? <span className="form16-tag">Revised</span> : null}{" "}
                      <FromEntityTag name={doc.fromEntity} />
                    </strong>
                    <span className="payrun-muted">
                      Published {formatShortDate(doc.publishedAt)} · {formatFileSize(doc.fileSize)}
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    onClick={() => void download(doc, year)}
                    disabled={busy === doc.id}
                  >
                    <Download size={15} aria-hidden />
                    {busy === doc.id ? "Downloading…" : "Download"}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {!year.employedHere || year.documents.some((doc) => !doc.fromEntity) ? null : (
            <div className="form16-missing">
              <p>
                {form16Name(year.financialYear)} for {year.label}
                {year.documents.length ? ` from ${data.entityName}` : ""} is not available yet.
              </p>
              {year.request?.status === "open" ? (
                <span className="payrun-status is-finalized">
                  Requested {formatShortDate(year.request.requestedAt)}
                </span>
              ) : (
                <Button
                  variant="ghost"
                  onClick={() => void request(year)}
                  disabled={busy === `request:${year.financialYear}`}
                >
                  <Send size={15} aria-hidden />
                  {busy === `request:${year.financialYear}`
                    ? "Sending…"
                    : `Request ${form16Name(year.financialYear)}`}
                </Button>
              )}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}
