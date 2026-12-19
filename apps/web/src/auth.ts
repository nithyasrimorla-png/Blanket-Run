import { useCallback, useEffect, useMemo, useState } from "react";
import {
  UserManager,
  WebStorageStateStore,
  type User,
} from "oidc-client-ts";
import { configureApiAuthentication } from "./api";

export type AppRole = "administrator" | "volunteer" | "unassigned";

export interface AuthIdentity {
  readonly subject: string;
  readonly email?: string;
  readonly role: AppRole;
}

interface CognitoSettings {
  readonly authority: string;
  readonly clientId: string;
  readonly hostedUiDomain: string;
  readonly adminGroup: string;
  readonly volunteerGroup: string;
  readonly redirectUri: string;
  readonly signOutRedirectUri: string;
}

const config = readCognitoSettings();
let callbackPromise: Promise<User> | undefined;

export function getCognitoConfiguration(): {
  readonly settings: CognitoSettings | null;
  readonly missing: readonly string[];
} {
  return config;
}

export interface CognitoAuthController {
  readonly isConfigured: boolean;
  readonly isDemoMode: boolean;
  readonly identity: AuthIdentity | null;
  readonly isReady: boolean;
  readonly error: string | null;
  readonly notice: string | null;
  signIn(): Promise<void>;
  signOut(): Promise<void>;
  setDemoRole(role: "administrator" | "volunteer"): void;
}

export function useCognitoAuth(): CognitoAuthController {
  const isDemoMode =
    import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE === "true";
  const [client] = useState(() =>
    createUserManager(isDemoMode ? null : config.settings),
  );
  const [demoRole, setDemoRole] = useState<AppRole>("administrator");
  const [user, setUser] = useState<User | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [error, setError] = useState<string | null>(client.error);
  const [notice, setNotice] = useState<string | null>(null);

  const identity = useMemo(
    () =>
      isDemoMode
        ? {
            subject:
              demoRole === "volunteer"
                ? "demo-volunteer-01"
                : "demo-administrator-01",
            email:
              demoRole === "volunteer"
                ? "demo.volunteer@example.invalid"
                : "demo.admin@example.invalid",
            role: demoRole,
          }
        : user && config.settings
          ? getIdentity(user, config.settings)
          : null,
    [demoRole, isDemoMode, user],
  );

  useEffect(() => {
    const manager = client.manager;
    if (!manager) {
      setIsReady(true);
      return;
    }
    const activeManager: UserManager = manager;

    let active = true;
    const clearSession = async (message: string) => {
      try {
        await activeManager.removeUser();
        if (active) {
          setUser(null);
          setNotice(message);
        }
      } catch (sessionError) {
        if (active) {
          setError(errorMessage(sessionError));
        }
      }
    };
    const onUserLoaded = (loadedUser: User) => {
      if (active) {
        setUser(loadedUser);
        setNotice(null);
        setError(null);
      }
    };
    const onUserUnloaded = () => {
      if (active) {
        setUser(null);
      }
    };
    const unsubscribeLoaded =
      activeManager.events.addUserLoaded(onUserLoaded);
    const unsubscribeUnloaded =
      activeManager.events.addUserUnloaded(onUserUnloaded);
    const unsubscribeExpired = activeManager.events.addAccessTokenExpired(() => {
      void clearSession("Your Cognito session expired. Sign in again to continue.");
    });
    const removeApiAuthentication = configureApiAuthentication(
      async () => {
        const currentUser = await activeManager.getUser();
        return currentUser && !currentUser.expired
          ? currentUser.id_token
          : undefined;
      },
      async () => {
        await clearSession("Your Cognito session expired. Sign in again to continue.");
      },
    );

    async function loadSession() {
      try {
        const currentUser = await getCurrentUser(activeManager);
        if (currentUser?.expired) {
          await activeManager.removeUser();
          if (active) {
            setNotice("Your Cognito session expired. Sign in again to continue.");
          }
        } else if (currentUser) {
          const currentIdentity = getIdentity(currentUser, config.settings!);
          if (!currentIdentity) {
            await activeManager.removeUser();
            if (active) {
              setError("The Cognito identity is missing a verified subject claim.");
            }
          } else if (active) {
            setUser(currentUser);
          }
        }
      } catch (sessionError) {
        if (active) {
          setError(errorMessage(sessionError));
        }
      } finally {
        if (active) {
          setIsReady(true);
        }
      }
    }

    void loadSession();
    return () => {
      active = false;
      unsubscribeLoaded();
      unsubscribeUnloaded();
      unsubscribeExpired();
      removeApiAuthentication();
    };
  }, [client.manager]);

  const signIn = useCallback(async () => {
    if (!client.manager) {
      return;
    }
    callbackPromise = undefined;
    setError(null);
    setNotice(null);
    try {
      await client.manager.signinRedirect();
    } catch (signInError) {
      setError(errorMessage(signInError));
    }
  }, [client.manager]);

  const signOut = useCallback(async () => {
    if (!client.manager || !config.settings) {
      return;
    }
    try {
      await client.manager.removeUser();
      callbackPromise = undefined;
      const logoutUrl = new URL("/logout", config.settings.hostedUiDomain);
      logoutUrl.searchParams.set("client_id", config.settings.clientId);
      logoutUrl.searchParams.set(
        "logout_uri",
        config.settings.signOutRedirectUri,
      );
      window.location.assign(logoutUrl.toString());
    } catch (signOutError) {
      setError(errorMessage(signOutError));
    }
  }, [client.manager]);

  return {
    isConfigured: isDemoMode || Boolean(client.manager && config.settings),
    isDemoMode,
    identity,
    isReady,
    error,
    notice,
    signIn,
    signOut,
    setDemoRole: (role) => setDemoRole(role),
  };
}

function readCognitoSettings(): {
  readonly settings: CognitoSettings | null;
  readonly missing: readonly string[];
} {
  const env = import.meta.env;
  const required = {
    VITE_COGNITO_AUTHORITY: env.VITE_COGNITO_AUTHORITY?.trim(),
    VITE_COGNITO_CLIENT_ID: env.VITE_COGNITO_CLIENT_ID?.trim(),
    VITE_COGNITO_HOSTED_UI_DOMAIN: env.VITE_COGNITO_HOSTED_UI_DOMAIN?.trim(),
    VITE_COGNITO_ADMIN_GROUP: env.VITE_COGNITO_ADMIN_GROUP?.trim(),
    VITE_COGNITO_VOLUNTEER_GROUP: env.VITE_COGNITO_VOLUNTEER_GROUP?.trim(),
  };
  const missing = Object.entries(required)
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length > 0) {
    return { settings: null, missing };
  }

  const authority = normalizeHttpsUrl(required.VITE_COGNITO_AUTHORITY!);
  const hostedUiDomain = normalizeHttpsUrl(
    required.VITE_COGNITO_HOSTED_UI_DOMAIN!,
  );
  if (!authority || !hostedUiDomain) {
    return {
      settings: null,
      missing: [
        ...(!authority ? ["VITE_COGNITO_AUTHORITY (must be HTTPS)"] : []),
        ...(!hostedUiDomain
          ? ["VITE_COGNITO_HOSTED_UI_DOMAIN (must be HTTPS)"]
          : []),
      ],
    };
  }

  const redirectUri =
    env.VITE_COGNITO_REDIRECT_URI?.trim() || `${window.location.origin}/`;
  const signOutRedirectUri =
    env.VITE_COGNITO_SIGN_OUT_REDIRECT_URI?.trim() ||
    `${window.location.origin}/`;
  if (
    !isSameOrigin(redirectUri) ||
    !isSameOrigin(signOutRedirectUri)
  ) {
    return {
      settings: null,
      missing: ["Cognito redirect URLs must use this dashboard's origin"],
    };
  }

  return {
    settings: {
      authority,
      hostedUiDomain,
      clientId: required.VITE_COGNITO_CLIENT_ID!,
      adminGroup: required.VITE_COGNITO_ADMIN_GROUP!,
      volunteerGroup: required.VITE_COGNITO_VOLUNTEER_GROUP!,
      redirectUri,
      signOutRedirectUri,
    },
    missing: [],
  };
}

function createUserManager(settings: CognitoSettings | null): {
  readonly manager: UserManager | null;
  readonly error: string | null;
} {
  if (!settings) {
    return { manager: null, error: null };
  }
  try {
    return {
      manager: new UserManager({
        authority: settings.authority,
        client_id: settings.clientId,
        redirect_uri: settings.redirectUri,
        post_logout_redirect_uri: settings.signOutRedirectUri,
        response_type: "code",
        scope: "openid email profile",
        disablePKCE: false,
        userStore: new WebStorageStateStore({
          store: window.sessionStorage,
          prefix: "blanket-run.user.",
        }),
        stateStore: new WebStorageStateStore({
          store: window.sessionStorage,
          prefix: "blanket-run.state.",
        }),
        automaticSilentRenew: false,
        monitorSession: false,
        loadUserInfo: false,
      }),
      error: null,
    };
  } catch (managerError) {
    return { manager: null, error: errorMessage(managerError) };
  }
}

async function getCurrentUser(manager: UserManager): Promise<User | null> {
  const url = new URL(window.location.href);
  if (url.searchParams.has("code") || url.searchParams.has("error")) {
    callbackPromise ??= manager
      .signinRedirectCallback()
      .finally(cleanCallbackUrl);
    try {
      return await callbackPromise;
    } catch (callbackError) {
      callbackPromise = undefined;
      throw callbackError;
    }
  }
  return manager.getUser();
}

function cleanCallbackUrl(): void {
  const url = new URL(window.location.href);
  url.search = "";
  window.history.replaceState(null, document.title, `${url.pathname}${url.hash}`);
}

function getIdentity(user: User, settings: CognitoSettings): AuthIdentity | null {
  const subject = user.profile.sub;
  if (typeof subject !== "string" || subject.length === 0) {
    return null;
  }
  const groups = readGroups(user.profile["cognito:groups"]);
  const role = groups.includes(settings.adminGroup)
    ? "administrator"
    : groups.includes(settings.volunteerGroup)
      ? "volunteer"
      : "unassigned";
  const email = user.profile.email;
  return {
    subject,
    role,
    ...(typeof email === "string" ? { email } : {}),
  };
}

function readGroups(claim: unknown): string[] {
  if (Array.isArray(claim)) {
    return claim.filter((value): value is string => typeof value === "string");
  }
  if (typeof claim !== "string") {
    return [];
  }
  const value = claim.trim();
  if (value.startsWith("[") && value.endsWith("]")) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (group): group is string => typeof group === "string",
        );
      }
    } catch {
      // Continue with the comma-separated representation used by some claims.
    }
  }
  const normalized =
    value.startsWith("[") && value.endsWith("]")
      ? value.slice(1, -1)
      : value;
  return normalized
    .split(",")
    .map((group) => group.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

function normalizeHttpsUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      ? url.toString().replace(/\/$/, "")
      : null;
  } catch {
    return null;
  }
}

function isSameOrigin(value: string): boolean {
  try {
    return new URL(value).origin === window.location.origin;
  } catch {
    return false;
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Cognito authentication failed.";
}
