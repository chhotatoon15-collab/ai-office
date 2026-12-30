import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";

type Status = { authRequired: boolean; authenticated: boolean };

export function AuthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  const check = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/status");
      if (!response.ok) throw new Error();
      setStatus(await response.json() as Status);
      setError("");
    } catch {
      setError("Could not reach the server.");
    }
  }, []);

  useEffect(() => {
    void check();
    const onUnauthorized = () => void check();
    window.addEventListener("aquantix:unauthorized", onUnauthorized);
    return () => window.removeEventListener("aquantix:unauthorized", onUnauthorized);
  }, [check]);

  async function login(event: FormEvent) {
    event.preventDefault();
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    }).catch(() => null);
    if (!response?.ok) {
      const data = await response?.json().catch(() => null) as { error?: string } | null;
      setError(data?.error ?? "Sign in failed.");
      return;
    }
    setPassword("");
    await check();
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    await check();
  }

  if (status?.authenticated) {
    return (
      <>
        {children}
        {status.authRequired && <button className="auth-logout" onClick={() => void logout()}>Sign out</button>}
      </>
    );
  }

  return (
    <main className="auth-screen">
      {status ? (
        <form className="auth-card" onSubmit={(event) => void login(event)}>
          <h1>Aquantix AI Office</h1>
          <label htmlFor="auth-password">Password</label>
          <input id="auth-password" type="password" autoComplete="current-password" required autoFocus
            value={password} onChange={(event) => setPassword(event.target.value)} />
          {error && <p role="alert">{error}</p>}
          <button type="submit">Sign in</button>
        </form>
      ) : (
        <p>{error || "Loading…"}{error && <button onClick={() => void check()}>Retry</button>}</p>
      )}
    </main>
  );
}
