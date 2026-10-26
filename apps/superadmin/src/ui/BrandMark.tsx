import { brandAsset } from "../lib/brand";

type Props = {
  size?: "sm" | "md" | "lg";
};

export default function BrandMark({ size = "md" }: Props) {
  return (
    <span className={`brand-mark brand-mark-${size}`}>
      <img className="brand-mark-img" src={brandAsset("karya-logo.png")} alt="Kaarya" />
    </span>
  );
}
