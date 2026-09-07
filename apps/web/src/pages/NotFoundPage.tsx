import { Link } from "react-router-dom";
import BrandMark from "../ui/BrandMark";
import Button from "../ui/Button";

type Props = {
  homeTo?: string;
  homeLabel?: string;
  title?: string;
  message?: string;
};

export default function NotFoundPage({
  homeTo = "/",
  homeLabel = "Back to home",
  title = "Page not found",
  message = "That link doesn’t lead anywhere in Mitt Arv HRMS. Check the URL, or head back and keep working.",
}: Props) {
  return (
    <div className="not-found-page">
      <div className="not-found-card">
        <div className="brand-lockup not-found-brand">
          <BrandMark size="md" />
          <span className="brand-product">HRMS</span>
        </div>
        <p className="not-found-code" aria-hidden>
          404
        </p>
        <h1>{title}</h1>
        <p className="not-found-copy">{message}</p>
        <div className="not-found-actions">
          <Link className="btn" to={homeTo}>
            {homeLabel}
          </Link>
          <Button type="button" variant="ghost" onClick={() => window.history.back()}>
            Go back
          </Button>
        </div>
      </div>
    </div>
  );
}
