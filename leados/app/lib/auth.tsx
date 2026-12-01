"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { api, post, refreshSession, setAccessToken, setAuthLostHandler } from "./api";
import type { Me } from "./types";

type Toast = { id: number; msg: string; kind: "info" | "error" };
interface Ctx {
  me: Me | null;
  ready: boolean;
  can: (perm: string) => boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  toast: (msg: string, kind?: "info" | "error") => void;
  toasts: Toast[];
  theme: "light" | "dark" | "system";
  setTheme: (t: "light" | "dark" | "system") => void;
}
const C = createContext<Ctx | null>(null);
export const useApp = () => {
  const v = useContext(C);
  if (!v) throw new Error("useApp outside provider");
  return v;
};

export function Providers({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [ready, setReady] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [theme, setThemeState] = useState<Ctx["theme"]>("system");

  const loadMe = useCallback(async () => {
    const r = await api<{ data: Me }>("/me");
    setMe(r.data);
  }, []);

  useEffect(() => {
    try {
      const t = localStorage.getItem("leados-theme");
      if (t === "light" || t === "dark" || t === "system") setThemeState(t);
    } catch { /* storage blocked */ }
    setAuthLostHandler(() => { setMe(null); setAccessToken(null); router.replace("/signin"); });
    (async () => {
      if (await refreshSession()) await loadMe().catch(() => setMe(null));
      setReady(true);
    })();
    return () => setAuthLostHandler(null);
  }, [loadMe, router]);

  const setTheme = (t: Ctx["theme"]) => {
    setThemeState(t);
    try { localStorage.setItem("leados-theme", t); } catch { /* ignore */ }
    const dark = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
  };

  const toast = useCallback((msg: string, kind: "info" | "error" = "info") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);

  const value = useMemo<Ctx>(() => ({
    me, ready, toasts, toast, theme, setTheme,
    can: (p) => !!me && (me.permissions.includes(p) || me.permissions.includes("org:manage")),
    login: async (email, password) => {
      const r = await post<{ accessToken: string }>("/auth/login", { email, password });
      setAccessToken(r.data.accessToken);
      await loadMe();
    },
    logout: async () => {
      await post("/auth/logout").catch(() => undefined);
      setAccessToken(null);
      setMe(null);
      router.replace("/signin");
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [me, ready, toasts, toast, theme, loadMe, router]);

  return <C.Provider value={value}>{children}</C.Provider>;
}
