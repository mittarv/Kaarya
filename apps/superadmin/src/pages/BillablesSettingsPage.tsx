import { useEffect, useState } from "react";
import billablesLogo from "../assets/billables.jpg";
import { api, ApiError } from "../lib/api";
import { beginBillablesConsent } from "../modules/organizations/ReimbursementSetupModal";
import AdminModal from "../ui/AdminModal";
import Button from "../ui/Button";

type Connection = { connected: boolean; organizationName: string | null };
const sharedPath = "/api/platform/billables/shared";

export default function BillablesSettingsPage() {
  const [connection, setConnection] = useState<Connection>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [reset, setReset] = useState(false);

  useEffect(() => {
    let active = true;
    void api<Connection>(sharedPath).then(
      (result) => {
        if (active) setConnection(result);
      },
      () => {
        if (active) setError("Couldn’t load the Billables connection.");
      },
    );
    return () => {
      active = false;
    };
  }, [refresh]);

  async function connect() {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await beginBillablesConsent("shared");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn’t connect to Billables.");
      setBusy(false);
    }
  }

  async function disconnect() {
    setError("");
    setBusy(true);
    try {
      await api(sharedPath + "/disconnect", {
        method: "POST",
        ...(reset ? { body: JSON.stringify({ confirmLocalReset: true }) } : {}),
      });
      setConnection({ connected: false, organizationName: null });
      setNotice("Billables disconnected.");
      setConfirm(false);
      setReset(false);
    } catch (error) {
      setReset(error instanceof ApiError && error.code === "billables_local_reset_required");
      setError(error instanceof Error ? error.message : "Couldn’t disconnect Billables.");
    } finally {
      setBusy(false);
    }
  }

  function closeConfirmation() {
    if (busy) return;
    setConfirm(false);
    setReset(false);
    setError("");
  }

  const organization = connection?.organizationName || "Billables";

  return (
    <section className="card billables-settings" aria-labelledby="billables-heading">
      <header className="billables-settings-header">
        <img src={billablesLogo} alt="" width={48} height={48} />
        <div>
          <h1 id="billables-heading">Billables</h1>
          <p>Sync reimbursements from one Billables organization across Kaarya.</p>
        </div>
      </header>

      {notice && <p role="status">{notice}</p>}
      {error && !confirm && (
        <p className="billables-connection-alert" role="alert">
          {error}
        </p>
      )}

      {connection ? (
        <div className="billables-settings-details">
          <div className="billables-settings-heading">
            <div>
              <p className="billables-settings-state">
                {connection.connected ? "Connected" : "Disconnected"}
              </p>
              <h2>{connection.connected ? organization : "Connect a Billables organization"}</h2>
            </div>
            {connection.connected ? (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  setError("");
                  setConfirm(true);
                }}
              >
                Disconnect
              </Button>
            ) : (
              <Button className="admin-btn-primary" disabled={busy} onClick={() => void connect()}>
                {busy ? "Connecting…" : "Connect Billables"}
              </Button>
            )}
          </div>
          {connection.connected ? (
            <p>
              Kaarya syncs reimbursements from all current and future active projects. In an
              entity’s Features settings, choose Billables under Reimbursements to show claims for
              that entity’s employees.
            </p>
          ) : (
            <p>
              Sign in with a Billables account that can approve organization-wide reimbursement
              access. In Billables, select your organization and approve access for all active
              projects.
            </p>
          )}
        </div>
      ) : error ? (
        <Button
          variant="ghost"
          onClick={() => {
            setError("");
            setRefresh((value) => value + 1);
          }}
        >
          Retry
        </Button>
      ) : (
        <p role="status">Loading Billables connection…</p>
      )}

      {confirm && (
        <AdminModal
          title={reset ? "Reset the Billables connection?" : "Disconnect Billables?"}
          onClose={closeConfirmation}
          footer={
            <>
              <Button variant="ghost" disabled={busy} onClick={closeConfirmation}>
                Cancel
              </Button>
              <Button
                className="admin-btn-primary"
                disabled={busy}
                onClick={() => void disconnect()}
              >
                {busy ? "Disconnecting…" : reset ? "Reset connection" : "Disconnect Billables"}
              </Button>
            </>
          }
        >
          <p>
            Disconnecting {organization} stops the shared sync and removes its synced claim copies
            from Kaarya. Claims filed in Billables stay there.
          </p>
          {error && (
            <p className="billables-connection-alert" role="alert">
              {error}
            </p>
          )}
        </AdminModal>
      )}
    </section>
  );
}
