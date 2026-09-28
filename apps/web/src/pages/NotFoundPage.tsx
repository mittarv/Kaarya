export default function NotFoundPage({
  title = "We lost this page",
  message = "The page you are looking for doesn't exist or has been moved.",
}: {
  homeTo?: string;
  homeLabel?: string;
  title?: string;
  message?: string;
}) {
  return (
    <div className="not-found-page">
      <p className="not-found-watermark" aria-hidden>
        404
      </p>
      <div className="not-found-card">
        <h1>{title}</h1>
        <p className="not-found-copy">{message}</p>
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
        </div>
      </div>
    </div>
  );
}
