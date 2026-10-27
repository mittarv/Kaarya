type MarkProps = {
  className?: string;
};

/** Circular people badge for nomination steps and counts. */
export function RewardPeopleMark({ className }: MarkProps) {
  return (
    <svg
      className={className}
      width="48"
      height="48"
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden
    >
      <rect width="48" height="48" rx="24" fill="#E4EAFF" />
      <path
        d="M22.5 33C22.5 33 21 33 21 31.5C21 30 22.5 25.5 28.5 25.5C34.5 25.5 36 30 36 31.5C36 33 34.5 33 34.5 33H22.5ZM28.5 24C29.6935 24 30.8381 23.5259 31.682 22.682C32.5259 21.8381 33 20.6935 33 19.5C33 18.3065 32.5259 17.1619 31.682 16.318C30.8381 15.4741 29.6935 15 28.5 15C27.3065 15 26.1619 15.4741 25.318 16.318C24.4741 17.1619 24 18.3065 24 19.5C24 20.6935 24.4741 21.8381 25.318 22.682C26.1619 23.5259 27.3065 24 28.5 24ZM19.824 33C19.6017 32.5317 19.4908 32.0183 19.5 31.5C19.5 29.4675 20.52 27.375 22.404 25.92C21.4638 25.6297 20.484 25.4879 19.5 25.5C13.5 25.5 12 30 12 31.5C12 33 13.5 33 13.5 33H19.824ZM18.75 24C19.7446 24 20.6984 23.6049 21.4017 22.9017C22.1049 22.1984 22.5 21.2446 22.5 20.25C22.5 19.2554 22.1049 18.3016 21.4017 17.5983C20.6984 16.8951 19.7446 16.5 18.75 16.5C17.7554 16.5 16.8016 16.8951 16.0983 17.5983C15.3951 18.3016 15 19.2554 15 20.25C15 21.2446 15.3951 22.1984 16.0983 22.9017C16.8016 23.6049 17.7554 24 18.75 24Z"
        fill="#455AC3"
      />
    </svg>
  );
}

/** Circular check badge for voting steps and submitted votes. */
export function RewardVoteMark({ className }: MarkProps) {
  return (
    <svg
      className={className}
      width="48"
      height="48"
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden
    >
      <rect width="48" height="48" rx="24" fill="#E4EAFF" />
      <path
        d="M24 14C18.5 14 14 18.5 14 24C14 29.5 18.5 34 24 34C29.5 34 34 29.5 34 24C34 18.5 29.5 14 24 14ZM22 29L17 24L18.41 22.59L22 26.17L29.59 18.58L31 20L22 29Z"
        fill="#455AC3"
      />
    </svg>
  );
}

/** Circular trophy badge for winners and award categories. */
export function RewardTrophyMark({ className }: MarkProps) {
  return (
    <svg
      className={className}
      width="48"
      height="48"
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden
    >
      <rect width="48" height="48" rx="24" fill="#F4F1B8" fillOpacity="0.45" />
      <path
        d="M32.75 17H30.5V15.25C30.5 14.56 29.94 14 29.25 14H18.75C18.06 14 17.5 14.56 17.5 15.25V17H15.25C14.56 17 14 17.56 14 18.25V20.25C14 22.59 15.9 24.495 18.24 24.5C18.7311 25.4399 19.4441 26.2458 20.3172 26.8479C21.1902 27.45 22.1969 27.83 23.25 27.955V29.75H22.25C21.5211 29.7513 20.8224 30.0415 20.3069 30.5569C19.7915 31.0724 19.5013 31.7711 19.5 32.5V34H28.5V32.5C28.4987 31.7711 28.2085 31.0724 27.6931 30.5569C27.1776 30.0415 26.4789 29.7513 25.75 29.75H24.75V27.955C25.8036 27.8316 26.811 27.4523 27.6843 26.8501C28.5576 26.2478 29.2702 25.441 29.76 24.5C30.8851 24.4963 31.9629 24.047 32.7576 23.2505C33.5522 22.454 33.9989 21.3751 34 20.25V18.25C34 17.56 33.44 17 32.75 17ZM15.5 20.25V18.5H17.5V21.5C17.5 21.995 17.56 22.475 17.665 22.935C17.0524 22.8007 16.504 22.4614 16.1103 21.9732C15.7167 21.485 15.5014 20.8771 15.5 20.25ZM32.5 20.25C32.5 21.565 31.57 22.665 30.335 22.935C30.44 22.47 30.5 21.995 30.5 21.5V18.5H32.5V20.25Z"
        fill="#F59E0B"
      />
    </svg>
  );
}

const STEP_MARKS = [RewardPeopleMark, RewardVoteMark, RewardTrophyMark] as const;

export function RewardStepMark({ index }: { index: number }) {
  const Mark = STEP_MARKS[index] ?? RewardTrophyMark;
  return <Mark />;
}
