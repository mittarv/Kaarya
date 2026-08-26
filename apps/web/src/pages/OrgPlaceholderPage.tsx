export default function OrgPlaceholderPage({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <>
      <header className="app-hero">
        <p className="eyebrow">{title}</p>
        <h1>{title}</h1>
        <p className="lede">{description}</p>
      </header>
      <section className="card">
        <h2>Coming soon</h2>
        <p className="hint">
          This feature is not built yet. Your access role already allows it, so it will appear here
          when the module ships.
        </p>
      </section>
    </>
  );
}
