import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Copy } from "lucide-react";
import Button from "../ui/Button";
import {
  EXTERNAL_REIMBURSEMENT_EXAMPLE_JSON,
  EXTERNAL_REIMBURSEMENT_FIELD_GUIDE,
} from "../lib/external-reimbursement-contract";
import { useAppSnackbar } from "../lib/app-snackbar";

type Props = {
  reimbursementPath: string;
};

export default function OrgExternalReimbursementFormatPage({ reimbursementPath }: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [copied, setCopied] = useState(false);

  const copyExample = async () => {
    try {
      await navigator.clipboard.writeText(EXTERNAL_REIMBURSEMENT_EXAMPLE_JSON);
      setCopied(true);
      showSuccess("Example JSON copied.");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      showError("Could not copy example.");
    }
  };

  return (
    <div className="page-stack" style={{ maxWidth: "52rem", gap: "1.25rem" }}>
      <header style={{ display: "grid", gap: "0.45rem" }}>
        <p className="eyebrow">Integrations</p>
        <h1 className="page-title" style={{ margin: 0 }}>
          External reimbursement API format
        </h1>
        <p className="muted" style={{ margin: 0, maxWidth: "42rem" }}>
          Kaarya pulls claims with <code>GET</code>, expects JSON (array or{" "}
          <code>{`{ "data": [...] }`}</code>), and matches each row to an employee by{" "}
          <strong>email</strong> first. Configure the HTTPS URL under Reimbursement settings, then
          use Sync now.
        </p>
        <div style={{ display: "flex", gap: "0.6rem", flexWrap: "wrap" }}>
          <Button type="button" onClick={() => void copyExample()}>
            {copied ? <Check size={15} /> : <Copy size={15} />}
            {copied ? "Copied" : "Copy example JSON"}
          </Button>
          <Link to={reimbursementPath} className="btn ghost">
            Back to Reimbursement
          </Link>
        </div>
      </header>

      <section
        className="card"
        style={{ padding: "1.1rem", display: "grid", gap: "0.75rem" }}
        aria-labelledby="external-reimb-rules"
      >
        <h2 id="external-reimb-rules" style={{ margin: 0, fontSize: "1.05rem" }}>
          Request rules
        </h2>
        <ul style={{ margin: 0, paddingLeft: "1.2rem", display: "grid", gap: "0.35rem" }}>
          <li>HTTPS only. URLs with embedded credentials are rejected.</li>
          <li>
            Optional bearer token is sent as <code>Authorization: Bearer …</code>.
          </li>
          <li>Response body must be ≤ 1 MB and contain at most 5,000 claims.</li>
          <li>Redirects are rejected. Invalid rows are skipped during sync.</li>
          <li>
            New claims enter as <code>submitted</code> for employer review. After status changes in
            Kaarya, later syncs do not overwrite that claim.
          </li>
          <li>
            Employees see imported claims as read-only under My Reimbursements. Filing stays in the
            external provider.
          </li>
        </ul>
      </section>

      <section
        className="card"
        style={{ padding: "1.1rem", display: "grid", gap: "0.75rem" }}
        aria-labelledby="external-reimb-fields"
      >
        <h2 id="external-reimb-fields" style={{ margin: 0, fontSize: "1.05rem" }}>
          Claim fields
        </h2>
        <div style={{ overflowX: "auto" }}>
          <table className="data-table" style={{ width: "100%" }}>
            <thead>
              <tr>
                <th scope="col">Field</th>
                <th scope="col">Required</th>
                <th scope="col">Notes</th>
              </tr>
            </thead>
            <tbody>
              {EXTERNAL_REIMBURSEMENT_FIELD_GUIDE.map((row) => (
                <tr key={row.field}>
                  <td>
                    <code>{row.field}</code>
                  </td>
                  <td>{row.required ? "Yes" : "No"}</td>
                  <td>{row.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section
        className="card"
        style={{ padding: "1.1rem", display: "grid", gap: "0.75rem" }}
        aria-labelledby="external-reimb-example"
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            gap: "0.75rem",
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <h2 id="external-reimb-example" style={{ margin: 0, fontSize: "1.05rem" }}>
            Example response
          </h2>
          <Button type="button" variant="ghost" onClick={() => void copyExample()}>
            <Copy size={15} /> Copy
          </Button>
        </div>
        <pre
          style={{
            margin: 0,
            padding: "0.9rem",
            overflow: "auto",
            borderRadius: "0.6rem",
            background: "var(--bg)",
            border: "1px solid var(--line)",
          }}
        >
          <code>{EXTERNAL_REIMBURSEMENT_EXAMPLE_JSON}</code>
        </pre>
      </section>
    </div>
  );
}
