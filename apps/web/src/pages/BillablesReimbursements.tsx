import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { useResponsivePageSize } from "../lib/useResponsivePageSize";
import TablePagination from "../ui/TablePagination";
import LoadingMark from "../ui/LoadingMark";

type Status = { connected: boolean; lastSync: string | null; syncFailed: boolean };
type Claim = {
  id: string;
  employeeEmail: string | null;
  title: string;
  expenseDate: string;
  amount: number;
  currency: string;
  status: string;
  description: string | null;
};
type Page = { total: number; page: number; claims: Claim[] };

export default function BillablesReimbursements({
  finance = false,
  children,
}: {
  finance?: boolean;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const result = await api<Status>("/api/org/payroll/billables/status");
        if (live) {
          setStatus(result);
          setError("");
        }
      } catch (err) {
        if (live)
          setError(err instanceof Error ? err.message : "Could not load reimbursement settings.");
      }
    };
    void load();
    const timer = setInterval(() => void load(), 20000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!status) return <LoadingMark label="Loading reimbursements" />;
  if (!status.connected) return <>{children}</>;
  return <BillablesTable finance={finance} status={status} />;
}

function BillablesTable({ finance, status }: { finance: boolean; status: Status }) {
  const ref = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState("");
  const size = useResponsivePageSize({ containerRef: ref, measureKey: data?.claims[0]?.id });
  useEffect(() => {
    let live = true;
    void api<Page>(
      `/api/org/payroll/billables/${finance ? "finance" : "me"}?page=${page}&size=${size}`,
    )
      .then((result) => {
        if (live) {
          setData(result);
          setPage(result.page);
          setError("");
        }
      })
      .catch((err) => {
        if (live) setError(err instanceof Error ? err.message : "Could not load claims.");
      });
    return () => {
      live = false;
    };
  }, [finance, page, size, status]);
  return (
    <section>
      <h1>{finance ? "Reimbursements" : "My Reimbursements"}</h1>
      <p className="muted">
        {status.syncFailed
          ? "Billables sync is delayed. Kaarya will retry automatically."
          : status.lastSync
            ? `Billables · Synced ${new Date(status.lastSync).toLocaleString()}`
            : "Importing claims from Billables…"}
      </p>
      {error && <p role="alert">{error}</p>}
      <div ref={ref} className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Claim</th>
              {finance && <th>Employee email</th>}
              <th>Expense date</th>
              <th>Amount</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {data?.claims.map((c) => (
              <tr key={c.id}>
                <td>
                  {c.title}
                  {c.description && <div className="muted">{c.description}</div>}
                </td>
                {finance && <td>{c.employeeEmail || "Email unavailable"}</td>}
                <td>{c.expenseDate}</td>
                <td>
                  {c.currency} {c.amount.toLocaleString()}
                </td>
                <td>{c.status}</td>
              </tr>
            ))}
            {!data?.claims.length && (
              <tr>
                <td colSpan={finance ? 5 : 4}>
                  {data ? "No Billables claims yet." : "Loading claims…"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
        <TablePagination
          page={data?.page ?? page}
          pageSize={size}
          totalItems={data?.total ?? 0}
          onPageChange={setPage}
          itemLabel="claims"
        />
      </div>
    </section>
  );
}
