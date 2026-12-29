import React, { useCallback, useEffect, useState } from "react";
import { api } from "../api.js";

type Platform = {
  id: "youtube" | "facebook" | "instagram";
  name: string;
  configured: boolean;
  status: string;
  redirectUri: string;
  requiredEnv: string[];
  defaultScopes: string[];
  limitations: string[];
  capabilities: string[];
};

type SocialAccount = {
  id: string;
  platform: "youtube" | "facebook" | "instagram";
  platformAccountId: string;
  accountName: string;
  handle: string | null;
  profileImageUrl: string | null;
  status: "connected" | "expired" | "error" | "disconnected";
  scopes: string[];
  limitations: string[];
  tokenExpiresAt: string | null;
  tokenExpiringSoon: boolean;
  hasRefreshToken: boolean;
  lastError: string | null;
  lastSyncedAt: string | null;
};

export function SocialAccountsPage() {
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const load = useCallback(async () => {
    try {
      const [p, a] = await Promise.all([
        api<Platform[]>("/api/social/platforms"),
        api<SocialAccount[]>("/api/social/accounts"),
      ]);
      setPlatforms(p);
      setAccounts(a);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load social accounts.");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function startConnect(platformId: Platform["id"]) {
    setError("");
    setInfo("");
    try {
      const res = await api<{ authorizationUrl: string; redirectUri: string }>(`/api/social/oauth/${platformId}/start`, {
        method: "POST",
      });
      setInfo(`OAuth authorization URL prepared for ${platformId}. Redirecting to official provider…`);
      window.open(res.authorizationUrl, "_blank", "noopener,noreferrer");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start OAuth connection.");
    }
  }

  async function refreshToken(id: string) {
    setError("");
    try {
      await api(`/api/social/accounts/${id}/refresh`, { method: "POST" });
      await load();
      setInfo("Token refreshed successfully.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Token refresh failed.");
    }
  }

  async function disconnect(id: string) {
    setError("");
    try {
      await api(`/api/social/accounts/${id}/disconnect`, { method: "POST" });
      await load();
      setInfo("Account disconnected and stored encrypted tokens removed.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not disconnect account.");
    }
  }

  async function syncAnalytics(id: string) {
    setError("");
    try {
      const res = await api<{ synced: number }>(`/api/social/accounts/${id}/sync-analytics`, { method: "POST" });
      await load();
      setInfo(`Synced ${res.synced} real metric record(s) from the platform API.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Analytics sync failed.");
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">OFFICIAL OAUTH 2.0 ACCOUNT CENTER</div>
          <h1>Social accounts</h1>
          <p>Connect through approved platform OAuth flows. No account is considered connected until an authorized flow confirms it. Tokens are encrypted server-side with AES-256-GCM.</p>
        </div>
      </div>

      {error && <div className="alert alert-error" role="alert"><span>!</span>{error}<button onClick={() => setError("")}>×</button></div>}
      {info && <div className="honest-banner" style={{ marginBottom: 14 }}>{info}</div>}

      <div className="integration-grid">
        {platforms.map((platform) => {
          const linked = accounts.filter((a) => a.platform === platform.id);
          return (
            <article className="integration-card" key={platform.id} style={{ alignItems: "start" }}>
              <div className={`platform-symbol platform-${platform.id}`}>
                {platform.id === "youtube" ? "▶" : platform.id === "instagram" ? "◎" : "f"}
              </div>
              <div className="integration-copy">
                <h2>{platform.name}</h2>
                <p>
                  {platform.configured
                    ? "OAuth credentials detected. Ready to connect accounts."
                    : "Connection setup is not configured in this release."}
                </p>
              </div>
              <span className={`chip ${linked.some((a) => a.status === "connected") ? "chip-good" : "chip-warn"}`}>
                {linked.some((a) => a.status === "connected") ? `${linked.filter((a) => a.status === "connected").length} connected` : "Not connected"}
              </span>

              <div className="integration-note" style={{ display: "grid", gap: 8 }}>
                <div className="badge-row">
                  {platform.capabilities.map((cap) => <span key={cap} className="chip">{cap}</span>)}
                </div>
                {!platform.configured && (
                  <div style={{ fontSize: 9.5, color: "#e8c07a" }}>
                    Required env vars: {platform.requiredEnv.map((v) => <code key={v} style={{ marginRight: 6 }}>{v}</code>)}
                  </div>
                )}
                <ul style={{ margin: 0, paddingLeft: 16, fontSize: 9.5, color: "#8ba0ba", lineHeight: 1.5 }}>
                  {platform.limitations.map((lim, i) => <li key={i}>{lim}</li>)}
                </ul>
                <div>
                  <button
                    className={`button ${platform.configured ? "button-primary" : "button-quiet"}`}
                    disabled={!platform.configured}
                    onClick={() => void startConnect(platform.id)}
                  >
                    {platform.configured ? `Connect ${platform.name} account` : "Configure OAuth env vars first"}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <section className="panel studio-card" style={{ marginTop: 16 }}>
        <h3>Connected &amp; previously linked accounts ({accounts.length})</h3>
        {accounts.length === 0 ? (
          <p style={{ fontSize: 11, color: "#7f92ac", margin: 0 }}>
            No social accounts are connected yet. Configure platform OAuth credentials in <code>.env</code> and complete official authorization to link multiple channels or pages.
          </p>
        ) : (
          <div className="field-grid">
            {accounts.map((acc) => (
              <div key={acc.id} className="approval-card">
                <div>
                  <div className="badge-row">
                    <span className="chip chip-info">{acc.platform}</span>
                    <span className={`chip ${acc.status === "connected" ? "chip-good" : acc.status === "expired" || acc.status === "error" ? "chip-danger" : ""}`}>
                      {acc.status}
                    </span>
                    {acc.tokenExpiringSoon && <span className="chip chip-warn">Token expiring soon</span>}
                  </div>
                  <h3>{acc.accountName} {acc.handle ? `(${acc.handle})` : ""}</h3>
                  <p>Scopes: {acc.scopes.join(", ") || "none recorded"}</p>
                  {acc.tokenExpiresAt && <span>Token expires: {new Date(acc.tokenExpiresAt).toLocaleString()}</span>}
                  {acc.lastError && <div style={{ color: "#ff9da7", fontSize: 9.5, marginTop: 4 }}>{acc.lastError}</div>}
                </div>
                <div className="approval-actions">
                  {acc.status === "connected" && (
                    <button className="button button-quiet" onClick={() => void syncAnalytics(acc.id)}>Sync API metrics</button>
                  )}
                  {acc.hasRefreshToken && (
                    <button className="button button-quiet" onClick={() => void refreshToken(acc.id)}>Refresh token</button>
                  )}
                  {acc.status !== "disconnected" && (
                    <button className="button button-quiet" onClick={() => void disconnect(acc.id)}>Disconnect</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
