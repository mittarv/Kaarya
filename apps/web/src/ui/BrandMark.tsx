type Props = {
  size?: "sm" | "md" | "lg";
};

export default function BrandMark({ size = "md" }: Props) {
  return (
    <span className={`brand-mark brand-mark-${size}`}>
      <img src="/brand/mittarv-logo.svg" alt="Mitt Arv" />
    </span>
  );
}
