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
    void api<{ organizationId: string }>("/api/platform/billables/callback", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(params)),
    })
      .then((result) =>
        navigate(
          `/platform/organizations?entity=${encodeURIComponent(result.organizationId)}&panel=features`,
          { replace: true },
        ),
      )
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Could not finish connecting Billables."),
      );
  }, [navigate]);
  return (
    <main>
      <h1>Connect Billables</h1>
      <p role="status">{error || "Verifying the connection…"}</p>
      {error && <Link to="/platform/organizations">Return to entities</Link>}
    </main>
  );
}
