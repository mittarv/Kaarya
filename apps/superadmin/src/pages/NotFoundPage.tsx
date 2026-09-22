import { type FormEvent, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { IconArrowLeft, IconSearch } from "@/modules/admin/icons";

type Props = {
  homeTo?: string;
  homeLabel?: string;
};

const SEARCH_PAGES = [
  { terms: ["overview", "general", "home"], to: "/platform/overview" },
  { terms: ["email", "smtp", "mail"], to: "/platform/email" },
  {
    terms: ["google", "oauth", "authentication", "auth"],
    to: "/platform/authentication",
  },
  { terms: ["branding", "brand", "colors", "palette", "theme"], to: "/platform/branding" },
  { terms: ["calendar", "holiday", "holidays"], to: "/platform/calendars" },
  {
    terms: ["policy", "policies", "handbook", "posh", "conduct"],
    to: "/platform/policies",
  },
  {
    terms: ["entities", "entity", "organizations", "organisation"],
    to: "/platform/organizations",
  },
  { terms: ["login", "sign in"], to: "/login" },
  { terms: ["setup"], to: "/setup" },
  { terms: ["intro", "landing"], to: "/" },
];

export default function NotFoundPage({ homeTo = "/", homeLabel = "Go home" }: Props) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [miss, setMiss] = useState(false);

  const match = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle.length < 2) return null;
    return SEARCH_PAGES.find((page) => page.terms.some((term) => term.includes(needle))) ?? null;
  }, [query]);

  const onSearch = (event: FormEvent) => {
    event.preventDefault();
    if (!query.trim()) {
      setMiss(false);
      return;
    }
    if (match) {
      setMiss(false);
      navigate(match.to);
      return;
    }
    setMiss(true);
  };

  return (
    <div className="not-found-page">
      <p className="not-found-watermark" aria-hidden>
        404
      </p>
      <div className="not-found-card">
        <h1>We lost this page</h1>
        <p className="not-found-copy">
          The page you are looking for doesn&apos;t exist or has been moved.
        </p>
        <form className="not-found-search" onSubmit={onSearch}>
          <label className="not-found-search-field">
            <IconSearch width={16} height={16} />
            <input
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setMiss(false);
              }}
              placeholder="Search our site"
              aria-label="Search our site"
            />
          </label>
          <button type="submit" className="not-found-search-btn">
            Search
          </button>
        </form>
        {miss ? (
          <p className="not-found-miss">No matching page. Try Overview, Email, or Google OAuth.</p>
        ) : null}
        <div className="not-found-actions">
          <button type="button" className="not-found-back" onClick={() => window.history.back()}>
            <IconArrowLeft width={16} height={16} />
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
