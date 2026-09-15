import { type FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";

type Props = {
  homeTo?: string;
  homeLabel?: string;
  title?: string;
  message?: string;
};

export default function NotFoundPage({
  homeTo = "/",
  homeLabel = "Go home",
  title = "We lost this page",
  message = "The page you are looking for doesn't exist or has been moved.",
}: Props) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");

  const onSearch = (event: FormEvent) => {
    event.preventDefault();
    const needle = query.trim().replace(/^\/+/, "");
    if (!needle) return;
    const base = homeTo.replace(/\/$/, "");
    navigate(base ? `${base}/${needle}` : `/${needle}`);
  };

  return (
    <div className="not-found-page">
      <p className="not-found-watermark" aria-hidden>
        404
      </p>
      <div className="not-found-card">
        <h1>{title}</h1>
        <p className="not-found-copy">{message}</p>
        <form className="not-found-search" onSubmit={onSearch}>
          <label className="not-found-search-field">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <circle
                cx="11"
                cy="11"
                r="7"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
              />
              <path
                d="m20 20-3-3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
            </svg>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search our site"
              aria-label="Search our site"
            />
          </label>
          <button type="submit" className="not-found-search-btn">
            Search
          </button>
        </form>
        <div className="not-found-actions">
          <button type="button" className="not-found-back" onClick={() => window.history.back()}>
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path
                d="M19 12H5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
              />
              <path
                d="m11 18-6-6 6-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Go back
          </button>
          <Link className="not-found-home" to={homeTo}>
            {homeLabel}
          </Link>
        </div>
      </div>
    </div>
  );
}
