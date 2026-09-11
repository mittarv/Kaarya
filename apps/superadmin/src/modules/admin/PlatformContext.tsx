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
import type { HrmsModule } from "../../lib/types";
import { emptyGoogle, emptySmtp, type GoogleForm, type OrgRow, type SmtpForm } from "./utils";

type PlatformContextValue = {
  orgs: OrgRow[];
  modules: HrmsModule[];
  redirectUri: string;
  instanceGoogleConfigured: boolean;
  smtp: SmtpForm;
  setSmtp: React.Dispatch<React.SetStateAction<SmtpForm>>;
  google: GoogleForm;
  setGoogle: React.Dispatch<React.SetStateAction<GoogleForm>>;
  pendingInvites: number;
  loading: boolean;
  error: string;
  notice: string;
  setError: (message: string) => void;
  setNotice: (message: string) => void;
  reloadOrgs: () => Promise<void>;
  reloadGoogle: () => Promise<void>;
};

const PlatformContext = createContext<PlatformContextValue | null>(null);

export function PlatformProvider({ children }: { children: ReactNode }) {
  const [orgs, setOrgs] = useState<OrgRow[]>([]);
  const [modules, setModules] = useState<HrmsModule[]>([]);
  const [redirectUri, setRedirectUri] = useState("http://localhost:3000/login/google/callback");
  const [instanceGoogleConfigured, setInstanceGoogleConfigured] = useState(false);
  const [smtp, setSmtp] = useState<SmtpForm>(emptySmtp());
  const [google, setGoogle] = useState<GoogleForm>(emptyGoogle());
  const [loading, setLoading] = useState(true);
  const [error, setErrorState] = useState("");
  const [notice, setNoticeState] = useState("");

  const setError = useCallback((message: string) => {
    setErrorState(message);
  }, []);

  const setNotice = useCallback((message: string) => {
    setNoticeState(message);
  }, []);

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
    setInstanceGoogleConfigured(body.data.instanceGoogleConfigured);
    setOrgs(body.data.organizations);
  }, []);

  const reloadGoogle = useCallback(async () => {
    const body = await api<{
      success: true;
      data: { clientId: string; secretSet: boolean; configured: boolean };
    }>("/api/platform/google");
    setGoogle({
      clientId: body.data.clientId,
      clientSecret: "",
      secretSet: body.data.secretSet,
    });
    setInstanceGoogleConfigured(body.data.configured);
  }, []);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setErrorState("");
      try {
        await reloadOrgs();
        const [moduleBody, smtpBody, googleBody] = await Promise.all([
          api<{ success: true; data: HrmsModule[] }>("/api/catalog/modules"),
          api<{
            success: true;
            data: Omit<SmtpForm, "password"> & { port: number; isEditable?: boolean };
          }>("/api/platform/smtp"),
          api<{
            success: true;
            data: { clientId: string; secretSet: boolean; configured: boolean };
          }>("/api/platform/google"),
        ]);
        setModules(moduleBody.data);
        setSmtp({
          host: smtpBody.data.host,
          port: String(smtpBody.data.port),
          username: smtpBody.data.username,
          password: "",
          fromEmail: smtpBody.data.fromEmail,
          fromName: smtpBody.data.fromName,
          passwordSet: smtpBody.data.passwordSet,
          isEditable: smtpBody.data.isEditable !== false,
        });
        setGoogle({
          clientId: googleBody.data.clientId,
          clientSecret: "",
          secretSet: googleBody.data.secretSet,
        });
        setInstanceGoogleConfigured(googleBody.data.configured);
      } catch {
        setErrorState("Could not load organization settings.");
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [reloadOrgs]);

  const pendingInvites = useMemo(
    () => orgs.reduce((count, org) => count + (org.invites?.length ?? 0), 0),
    [orgs],
  );

  const value = useMemo(
    () => ({
      orgs,
      modules,
      redirectUri,
      instanceGoogleConfigured,
      smtp,
      setSmtp,
      google,
      setGoogle,
      pendingInvites,
      loading,
      error,
      notice,
      setError,
      setNotice,
      reloadOrgs,
      reloadGoogle,
    }),
    [
      orgs,
      modules,
      redirectUri,
      instanceGoogleConfigured,
      smtp,
      google,
      pendingInvites,
      loading,
      error,
      notice,
      reloadOrgs,
      reloadGoogle,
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
