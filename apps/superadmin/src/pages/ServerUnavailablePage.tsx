import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";

/** Shown instead of sign-in when the setup check fails, so a new install never looks finished. */
export default function ServerUnavailablePage() {
  return (
    <AuthScreen
      title="Kaarya isn’t ready yet"
      subtitle="We couldn’t reach the Kaarya server. Wait a moment, then try again."
    >
      <div className="auth-screen-fields">
        <p className="auth-screen-hint">
          Setting up Kaarya? Check that the API is running and the database tables have been
          created.
        </p>
        <Button type="button" onClick={() => window.location.reload()}>
          Try again
        </Button>
      </div>
    </AuthScreen>
  );
}
