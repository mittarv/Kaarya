import type { ReactNode } from "react";
import SiteHeader from "./SiteHeader";

type Step = { id: string; label: string };

type Props = {
  children: ReactNode;
  steps?: Step[];
  currentStep?: string;
  unlockedStep?: string;
  onStepSelect?: (id: string) => void;
};

export default function ProductFrame({
  children,
  steps,
  currentStep,
  unlockedStep,
  onStepSelect,
}: Props) {
  const currentIndex = steps?.findIndex((step) => step.id === currentStep) ?? -1;
  const unlockedIndex = Math.max(
    currentIndex,
    steps?.findIndex((step) => step.id === (unlockedStep || currentStep)) ?? -1,
  );

  return (
    <div className="product-frame">
      <SiteHeader badge="Open source · Self-hosted" />

      {steps ? (
        <nav className="setup-nav" aria-label="Setup progress">
          {steps.map((step, index) => {
            const state =
              index === currentIndex ? "current" : index <= unlockedIndex ? "done" : "upcoming";
            const clickable = Boolean(onStepSelect) && index <= unlockedIndex;
            return (
              <button
                key={step.id}
                type="button"
                className={`setup-nav-item is-${state}`}
                disabled={!clickable}
                onClick={() => onStepSelect?.(step.id)}
              >
                <span className="setup-nav-index">{index + 1}</span>
                {step.label}
              </button>
            );
          })}
        </nav>
      ) : null}

      <main className="product-main">{children}</main>

      <footer className="brand-foot">
        <p>A Mitt Arv product. Your people data stays on the organization you host.</p>
        <p>AGPL-3.0-or-later</p>
      </footer>
    </div>
  );
}
