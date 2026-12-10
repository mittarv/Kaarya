import { useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";

/** Legacy own-OAuth redirect; forwards to the shared /auth/complete door. */
export default function GoogleCallbackPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();

  useEffect(() => {
    const next = new URLSearchParams(params);
    navigate(`/auth/complete?${next.toString()}`, { replace: true });
  }, [navigate, params]);

  return null;
}
