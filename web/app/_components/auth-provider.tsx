"use client";

import type { Session, User } from "@supabase/supabase-js";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";

type AuthContextValue = {
  configured: boolean;
  loading: boolean;
  user: User | null;
  signIn(email: string, password: string): Promise<string | null>;
  signUp(email: string, password: string): Promise<string | null>;
  signOut(): Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

function messageFor(error: { message: string } | null) {
  if (!error) return null;
  return "We could not complete that request. Check your details and try again.";
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(configured);

  useEffect(() => {
    if (!configured) return;
    const client = getSupabaseBrowserClient();
    client.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null);
      setLoading(false);
    });
    const { data: listener } = client.auth.onAuthStateChange((_event, session: Session | null) => {
      setUser(session?.user ?? null);
      setLoading(false);
    });
    return () => listener.subscription.unsubscribe();
  }, [configured]);

  async function signIn(email: string, password: string) {
    if (!configured) return "Authentication is not configured for this environment.";
    const { error } = await getSupabaseBrowserClient().auth.signInWithPassword({ email, password });
    return messageFor(error);
  }

  async function signUp(email: string, password: string) {
    if (!configured) return "Authentication is not configured for this environment.";
    const redirectTo = `${window.location.origin}/auth/callback`;
    const { error } = await getSupabaseBrowserClient().auth.signUp({ email, password, options: { emailRedirectTo: redirectTo } });
    return messageFor(error);
  }

  async function signOut() {
    if (configured) await getSupabaseBrowserClient().auth.signOut();
    setUser(null);
  }

  return <AuthContext.Provider value={{ configured, loading, user, signIn, signUp, signOut }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used within AuthProvider.");
  return value;
}
