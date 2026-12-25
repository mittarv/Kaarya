import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";

export default function BillablesCallbackPage() {
  const started = useRef(false);
  const navigate = useNavigate();
  const [error, setError] = useState("");
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const params = new URLSearchParams(location.hash.slice(1));
    history.replaceState(history.state, "", location.pathname);
    void api<{ organizationId: string | null }>("/api/platform/billables/callback", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(params)),
    })
      .then((result) =>
        navigate(
          result.organizationId
            ? `/platform/organizations?entity=${encodeURIComponent(result.organizationId)}&panel=features`
            : "/platform/billables",
          { replace: true },
        ),
      )
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Could not finish connecting Billables."),
      );
  }, [navigate]);
  return (
    <main className="billables-connection-result">
      <section className="card">
        {error ? (
          <>
            <div className="billables-connection-alert" role="alert">
              <h1>Couldn’t connect to Billables</h1>
              <p>{error}</p>
            </div>
            <Link className="btn-primary" to="/platform/organizations">
              Return to entities
            </Link>
          </>
        ) : (
          <div role="status">
            <h1>Connecting to Billables</h1>
            <p>Verifying your authorization…</p>
          </div>
        )}
      </section>
    </main>
  );
}
