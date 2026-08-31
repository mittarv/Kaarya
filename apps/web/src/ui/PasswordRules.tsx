import { passwordRuleState } from "../lib/password-rules";

type Props = {
  password: string;
  id?: string;
};

export default function PasswordRules({ password, id = "signup-password-rules" }: Props) {
  const rules = passwordRuleState(password);
  return (
    <ul id={id} className="password-rules" aria-live="polite">
      {rules.map((rule) => (
        <li key={rule.id} className={rule.met ? "is-met" : ""}>
          <span className="password-rules-mark" aria-hidden="true">
            {rule.met ? "✓" : "○"}
          </span>
          {rule.label}
        </li>
      ))}
    </ul>
  );
}
