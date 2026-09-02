import { brandLogoSrc } from "../lib/brand";

type Props = {
  size?: "sm" | "md" | "lg";
};

export default function BrandMark({ size = "md" }: Props) {
  return (
    <span className={`brand-mark brand-mark-${size}`}>
      <img src={brandLogoSrc} alt="Mitt Arv" />
    </span>
  );
}
