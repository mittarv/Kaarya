import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { acceptSession, completeGoogleLogin } from "../lib/auth";

export default function GoogleCallbackPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [error, setError] = useState("");
  const exchanging = useRef(false);

  useEffect(() => {
    const googleError = params.get("error");
    const code = params.get("code");
    const state = params.get("state");
    if (googleError) {
      setError(googleError.replace(/_/g, " "));
      return;
    }
    if (!code || !state) {
      setError("Google sign-in did not return a code.");
      return;
    }
    if (exchanging.current) {
      return;
    }
    exchanging.current = true;
    void completeGoogleLogin(code, state)
      .then((body) => {
        navigate(acceptSession(body.data.token, body.data.user), { replace: true });
      })
      .catch((err: unknown) => {
        exchanging.current = false;
        setError(err instanceof Error ? err.message : "Google sign-in failed.");
      });
  }, [navigate, params]);

  return (
    <div className={`boot-screen ${error ? "" : "is-loading"}`.trim()}>
      <img src="/brand/mittarv-logo.svg" alt="Mitt Arv" />
      <p>{error || "Finishing Google sign-in"}</p>
      {error ? (
        <button type="button" className="text-btn" onClick={() => navigate("/login")}>
          Back to sign in
        </button>
      ) : null}
    </div>
  );
}
