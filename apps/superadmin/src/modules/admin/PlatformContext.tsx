import { useAppSnackbar } from "@hrms/snackbar";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api } from "../../lib/api";
import { readEntityGoogleReady } from "../../lib/entity-google-ready";
import type { HrmsModule } from "../../lib/types";
import { emptyGoogle, emptySmtp, type GoogleForm, type OrgRow, type SmtpForm } from "./utils";

type PlatformContextValue = {
  orgs: OrgRow[];
  modules: HrmsModule[];
  redirectUri: string;
  instanceRedirectUri: string;
  instanceGoogleConfigured: boolean;
  smtp: SmtpForm;
  /** Mail is usable (database or environment). Readable without the Email panel. */
  smtpConfigured: boolean;
  setSmtp: React.Dispatch<React.SetStateAction<SmtpForm>>;
  google: GoogleForm;
  setGoogle: React.Dispatch<React.SetStateAction<GoogleForm>>;
  pendingInvites: number;
  loading: boolean;
  setError: (message: string) => void;
  setNotice: (message: string) => void;
  reloadOrgs: () => Promise<void>;
  reloadGoogle: () => Promise<void>;
  reloadSmtp: () => Promise<void>;
};

const PlatformContext = createContext<PlatformContextValue | null>(null);

export function PlatformProvider({ children }: { children: ReactNode }) {
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [modules, setModules] = useState<HrmsModule[]>([]);
  const [redirectUri, setRedirectUri] = useState("http://localhost:3000/login/google/callback");
  const [instanceRedirectUri, setInstanceRedirectUri] = useState(
    "http://localhost:3000/superadmin/auth/complete",
  );
  const [instanceGoogleConfigured, setInstanceGoogleConfigured] = useState(false);
  const [smtp, setSmtp] = useState<SmtpForm>(emptySmtp());
  const [smtpStatusConfigured, setSmtpStatusConfigured] = useState(false);
  const [google, setGoogle] = useState<GoogleForm>(emptyGoogle());
  const [loading, setLoading] = useState(true);
  const { showError: setError, showSuccess: setNotice } = useAppSnackbar();

  const reloadOrgs = useCallback(async () => {
    const body = await api<{
      success: true;
      data: {
        googleRedirectUri: string;
        instanceGoogleConfigured: boolean;
        organizations: OrgRow[];
      };
    }>("/api/platform/organizations");
    setRedirectUri(body.data.googleRedirectUri);
    setInstanceGoogleConfigured(readEntityGoogleReady(body.data));
    setOrgs(body.data.organizations);
  }, []);

  const reloadGoogle = useCallback(async () => {
    const body = await api<{
      success: true;
      data: {
        clientId: string;
        secretSet: boolean;
        configured: boolean;
        isEditable?: boolean;
        googleOAuthMode?: "relay" | "own";
        relayConfigured?: boolean;
        fallbackActive?: boolean;
        fallbackReason?: string | null;
        instanceGoogleConfigured?: boolean;
        instanceRedirectUri?: string;
        organizationRedirectUri?: string;
      };
    }>("/api/platform/google");
    setGoogle({
      clientId: body.data.clientId,
      clientSecret: "",
      secretSet: body.data.secretSet,
      isEditable: body.data.isEditable !== false,
      googleOAuthMode: body.data.googleOAuthMode === "own" ? "own" : "relay",
      relayConfigured: Boolean(body.data.relayConfigured),
      fallbackActive: Boolean(body.data.fallbackActive),
      fallbackReason: body.data.fallbackReason ?? null,
    });
    setInstanceGoogleConfigured(readEntityGoogleReady(body.data));
    if (body.data.organizationRedirectUri) {
      setRedirectUri(body.data.organizationRedirectUri);
    }
    if (body.data.instanceRedirectUri) {
      setInstanceRedirectUri(body.data.instanceRedirectUri);
    }
  }, []);

  const reloadSmtp = useCallback(async () => {
    const smtpBody = await api<{
      success: true;
      data: Omit<SmtpForm, "password"> & {
        port: number;
        configured?: boolean;
        isEditable?: boolean;
        storedInDatabase?: boolean;
      };
    }>("/api/platform/smtp");
    setSmtp({
      host: smtpBody.data.host,
      port: String(smtpBody.data.port),
      username: smtpBody.data.username,
      password: "",
      fromEmail: smtpBody.data.fromEmail,
      fromName: smtpBody.data.fromName,
      passwordSet: smtpBody.data.passwordSet,
      isEditable: smtpBody.data.isEditable !== false,
      storedInDatabase: Boolean(smtpBody.data.storedInDatabase),
    });
    if (smtpBody.data.configured) setSmtpStatusConfigured(true);
  }, []);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      const tasks: Array<Promise<void>> = [
        api<{ success: true; data: HrmsModule[] }>("/api/catalog/modules")
          .then((body) => setModules(body.data))
          .catch(() => undefined),
        reloadOrgs().catch(() => undefined),
        reloadSmtp().catch(() => undefined),
        api<{ success: true; data: { smtpConfigured?: boolean } }>("/api/setup/status")
          .then((body) => setSmtpStatusConfigured(Boolean(body.data.smtpConfigured)))
          .catch(() => undefined),
        reloadGoogle().catch(() => undefined),
      ];
      await Promise.all(tasks);
      setLoading(false);
    };
    void load();
  }, [reloadOrgs, reloadGoogle, reloadSmtp]);

  const pendingInvites = useMemo(
    () => orgs.reduce((count, org) => count + (org.invites?.length ?? 0), 0),
    [orgs],
  );

  const smtpConfigured = smtp.passwordSet || smtpStatusConfigured;

  const value = useMemo(
    () => ({
      orgs,
      modules,
      redirectUri,
      instanceRedirectUri,
      instanceGoogleConfigured,
      smtp,
      smtpConfigured,
      setSmtp,
      google,
      setGoogle,
      pendingInvites,
      loading,
      setError,
      setNotice,
      reloadOrgs,
      reloadGoogle,
      reloadSmtp,
    }),
    [
      orgs,
      modules,
      redirectUri,
      instanceRedirectUri,
      instanceGoogleConfigured,
      smtp,
      smtpConfigured,
      google,
      pendingInvites,
      loading,
      reloadOrgs,
      reloadGoogle,
      reloadSmtp,
      setError,
      setNotice,
    ],
  );

  return <PlatformContext.Provider value={value}>{children}</PlatformContext.Provider>;
}

export function usePlatform() {
  const value = useContext(PlatformContext);
  if (!value) {
    throw new Error("usePlatform must be used within PlatformProvider");
  }
  return value;
}
