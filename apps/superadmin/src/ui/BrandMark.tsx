type Props = {
  size?: "sm" | "md" | "lg";
};

/** Text wordmark — the Mitt Arv logo is not used in the product UI. */
export default function BrandMark({ size = "md" }: Props) {
  return <span className={`brand-mark brand-mark-${size}`}>Mitt Arv</span>;
}
