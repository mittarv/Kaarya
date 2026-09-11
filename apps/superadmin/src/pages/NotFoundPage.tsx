import { Link } from "react-router-dom";
import { brandLogoSrc } from "@/lib/brand";

type Props = {
  homeTo?: string;
  homeLabel?: string;
};

export default function NotFoundPage({
  homeTo = "/",
  homeLabel = "Back to organization admin",
}: Props) {
  return (
    <div className="not-found-page">
      <div className="not-found-card">
        <div className="brand-lockup not-found-brand">
          <img src={brandLogoSrc} alt="Mitt Arv" height={28} />
          <span className="brand-product">Organization</span>
        </div>
        <p className="not-found-code" aria-hidden>
          404
        </p>
        <h1>Page not found</h1>
        <p className="not-found-copy">
          That path isn’t part of Mitt Arv organization admin. Check the URL or return to the
          platform.
        </p>
        <div className="not-found-actions">
          <Link className="btn" to={homeTo}>
            {homeLabel}
          </Link>
        </div>
      </div>
    </div>
  );
}
