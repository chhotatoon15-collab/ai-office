import type { DatabaseSync } from "node:sqlite";
import { recordAudit } from "./schema.js";
import { TokenCipher, generatePkceChallenge, generateStateToken } from "./security.js";

export type SocialPlatform = "youtube" | "facebook" | "instagram";

export type PlatformConfig = {
  id: SocialPlatform;
  name: string;
  configured: boolean;
  clientId?: string;
  clientSecret?: string;
  redirectUri: string;
  requiredEnv: string[];
  defaultScopes: string[];
  limitations: string[];
  status: "configured" | "not_configured";
  capabilities: string[];
};

export type PublicSocialAccount = {
  id: string;
  platform: SocialPlatform;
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
  createdAt: string;
  updatedAt: string;
};

export class SocialIntegrationError extends Error {
  constructor(message: string, readonly statusCode = 502, readonly code = "social_api_error") {
    super(message);
    this.name = "SocialIntegrationError";
  }
}

export class SocialService {
  readonly #env: NodeJS.ProcessEnv;
  readonly #fetcher: typeof fetch;
  readonly #cipher: TokenCipher;
  readonly #db: DatabaseSync;

  constructor(options: {
    db: DatabaseSync;
    cipher: TokenCipher;
    env?: NodeJS.ProcessEnv;
    fetcher?: typeof fetch;
  }) {
    this.#db = options.db;
    this.#cipher = options.cipher;
    this.#env = options.env ?? process.env;
    this.#fetcher = options.fetcher ?? fetch;
  }

  getPlatformConfigs(): PlatformConfig[] {
    const baseUrl = (this.#env.PUBLIC_BASE_URL?.trim() || `http://${this.#env.HOST ?? "127.0.0.1"}:${this.#env.PORT ?? "4100"}`).replace(/\/+$/, "");
    const ytId = this.#env.YOUTUBE_CLIENT_ID?.trim();
    const ytSecret = this.#env.YOUTUBE_CLIENT_SECRET?.trim();
    const metaId = this.#env.META_APP_ID?.trim() || this.#env.FACEBOOK_APP_ID?.trim();
    const metaSecret = this.#env.META_APP_SECRET?.trim() || this.#env.FACEBOOK_APP_SECRET?.trim();

    return [
      {
        id: "youtube",
        name: "YouTube",
        configured: Boolean(ytId && ytSecret),
        clientId: ytId,
        clientSecret: ytSecret,
        redirectUri: this.#env.YOUTUBE_REDIRECT_URI?.trim() || `${baseUrl}/api/social/oauth/youtube/callback`,
        requiredEnv: ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET", "YOUTUBE_REDIRECT_URI"],
        defaultScopes: [
          "https://www.googleapis.com/auth/youtube.readonly",
          "https://www.googleapis.com/auth/youtube.upload",
          "https://www.googleapis.com/auth/youtube.force-ssl",
          "https://www.googleapis.com/auth/yt-analytics.readonly",
        ],
        limitations: [
          "YouTube Data API daily quota applies (default 10,000 units/day; video upload costs ~1,600 units).",
          "Thumbnail upload requires a verified channel phone number.",
          "Impressions & CTR metrics may require YouTube Analytics API verification and have 24–72h delay.",
        ],
        status: ytId && ytSecret ? "configured" : "not_configured",
        capabilities: ["channels:read", "comments:read", "comments:reply", "videos:upload", "analytics:read"],
      },
      {
        id: "facebook",
        name: "Facebook Pages",
        configured: Boolean(metaId && metaSecret),
        clientId: metaId,
        clientSecret: metaSecret,
        redirectUri: this.#env.META_REDIRECT_URI?.trim() || `${baseUrl}/api/social/oauth/facebook/callback`,
        requiredEnv: ["META_APP_ID", "META_APP_SECRET", "META_REDIRECT_URI"],
        defaultScopes: [
          "pages_show_list",
          "pages_read_engagement",
          "pages_read_user_content",
          "pages_manage_posts",
          "pages_manage_engagement",
          "read_insights",
        ],
        limitations: [
          "Requires Meta App Review for live access beyond app developers/testers.",
          "Only Facebook Pages (not personal profiles) are supported by the Graph API.",
          "Page Insights metrics differ from YouTube; watch time and CTR may be unavailable depending on post type.",
        ],
        status: metaId && metaSecret ? "configured" : "not_configured",
        capabilities: ["pages:read", "posts:publish", "comments:read", "comments:reply", "insights:read"],
      },
      {
        id: "instagram",
        name: "Instagram Professional",
        configured: Boolean(metaId && metaSecret),
        clientId: metaId,
        clientSecret: metaSecret,
        redirectUri: this.#env.META_REDIRECT_URI?.trim() || `${baseUrl}/api/social/oauth/instagram/callback`,
        requiredEnv: ["META_APP_ID", "META_APP_SECRET", "META_REDIRECT_URI"],
        defaultScopes: [
          "instagram_basic",
          "instagram_content_publish",
          "instagram_manage_comments",
          "instagram_manage_insights",
          "pages_show_list",
        ],
        limitations: [
          "Requires an Instagram Business or Creator account linked to a Facebook Page.",
          "Media publishing uses container-based APIs and requires publicly reachable HTTPS media URLs.",
          "API publishing quota is capped (typically 50–100 posts per 24h rolling window). CTR is unavailable.",
        ],
        status: metaId && metaSecret ? "configured" : "not_configured",
        capabilities: ["profile:read", "media:publish", "comments:read", "comments:reply", "insights:read"],
      },
    ];
  }

  getPlatformConfig(platform: SocialPlatform): PlatformConfig {
    const config = this.getPlatformConfigs().find((item) => item.id === platform);
    if (!config) throw new SocialIntegrationError("Unsupported social platform.", 400, "unsupported_platform");
    return config;
  }

  listAccounts(): PublicSocialAccount[] {
    const rows = this.#db.prepare(`
      SELECT id, platform, platform_account_id AS platformAccountId, account_name AS accountName,
        handle, profile_image_url AS profileImageUrl, status, scopes_json AS scopesJson,
        limitations_json AS limitationsJson, refresh_token_enc AS refreshTokenEnc,
        token_expires_at AS tokenExpiresAt, last_error AS lastError, last_synced_at AS lastSyncedAt,
        created_at AS createdAt, updated_at AS updatedAt
      FROM social_accounts
      ORDER BY platform, created_at DESC
    `).all() as Array<Record<string, unknown>>;

    const now = Date.now();
    return rows.map((row) => {
      const expiresAt = row.tokenExpiresAt as string | null;
      const expiresMs = expiresAt ? Date.parse(expiresAt) : null;
      const expired = expiresMs !== null && Number.isFinite(expiresMs) && expiresMs <= now;
      const expiringSoon = expiresMs !== null && Number.isFinite(expiresMs) && expiresMs > now && (expiresMs - now) < 48 * 3600_000;
      let status = row.status as PublicSocialAccount["status"];
      if (status === "connected" && expired) {
        status = "expired";
        this.#db.prepare("UPDATE social_accounts SET status = 'expired', updated_at = ? WHERE id = ?")
          .run(new Date().toISOString(), row.id as string);
      }
      return {
        id: row.id as string,
        platform: row.platform as SocialPlatform,
        platformAccountId: row.platformAccountId as string,
        accountName: row.accountName as string,
        handle: row.handle as string | null,
        profileImageUrl: row.profileImageUrl as string | null,
        status,
        scopes: JSON.parse((row.scopesJson as string) || "[]") as string[],
        limitations: JSON.parse((row.limitationsJson as string) || "[]") as string[],
        tokenExpiresAt: expiresAt,
        tokenExpiringSoon: expiringSoon,
        hasRefreshToken: Boolean(row.refreshTokenEnc),
        lastError: row.lastError as string | null,
        lastSyncedAt: row.lastSyncedAt as string | null,
        createdAt: row.createdAt as string,
        updatedAt: row.updatedAt as string,
      };
    });
  }

  getAccount(id: string): PublicSocialAccount | null {
    return this.listAccounts().find((a) => a.id === id) ?? null;
  }

  getDecryptedAccessToken(accountId: string): { accessToken: string; refreshToken: string | null; account: PublicSocialAccount } {
    const row = this.#db.prepare(`
      SELECT access_token_enc AS accessTokenEnc, refresh_token_enc AS refreshTokenEnc, status
      FROM social_accounts WHERE id = ?
    `).get(accountId) as { accessTokenEnc: string | null; refreshTokenEnc: string | null; status: string } | undefined;
    const account = this.getAccount(accountId);
    if (!row || !account) throw new SocialIntegrationError("Social account not found.", 404, "account_not_found");
    if (account.status === "disconnected" || !row.accessTokenEnc) {
      throw new SocialIntegrationError("Account is disconnected. Please reconnect via OAuth.", 409, "account_disconnected");
    }
    if (account.status === "expired") {
      throw new SocialIntegrationError("Access token has expired. Refresh or reconnect the account.", 401, "token_expired");
    }
    return {
      accessToken: this.#cipher.decrypt(row.accessTokenEnc),
      refreshToken: row.refreshTokenEnc ? this.#cipher.decrypt(row.refreshTokenEnc) : null,
      account,
    };
  }

  beginOAuth(platform: SocialPlatform): { authorizationUrl: string; state: string; redirectUri: string; scopes: string[] } {
    const config = this.getPlatformConfig(platform);
    if (!config.configured || !config.clientId) {
      throw new SocialIntegrationError(
        `${config.name} OAuth credentials are not configured. Set ${config.requiredEnv.join(", ")} on the server.`,
        503,
        "oauth_not_configured",
      );
    }
    const state = generateStateToken(24);
    const codeVerifier = generateStateToken(32);
    const codeChallenge = generatePkceChallenge(codeVerifier);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60_000).toISOString();

    this.#db.prepare("DELETE FROM oauth_states WHERE expires_at <= ?").run(now.toISOString());
    this.#db.prepare(`
      INSERT INTO oauth_states (state, platform, code_verifier, redirect_uri, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(state, platform, codeVerifier, config.redirectUri, expiresAt, now.toISOString());

    let authorizationUrl: string;
    if (platform === "youtube") {
      const params = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        response_type: "code",
        scope: config.defaultScopes.join(" "),
        access_type: "offline",
        prompt: "consent",
        state,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      });
      authorizationUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    } else {
      const params = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        response_type: "code",
        scope: config.defaultScopes.join(","),
        state,
      });
      authorizationUrl = `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`;
    }

    recordAudit(this.#db, "user", "oauth_started", "social_platform", platform, { redirectUri: config.redirectUri });
    return { authorizationUrl, state, redirectUri: config.redirectUri, scopes: config.defaultScopes };
  }

  async handleOAuthCallback(platform: SocialPlatform, code: string, state: string): Promise<PublicSocialAccount[]> {
    const config = this.getPlatformConfig(platform);
    if (!config.configured || !config.clientId || !config.clientSecret) {
      throw new SocialIntegrationError(`${config.name} OAuth credentials are not configured.`, 503, "oauth_not_configured");
    }
    const stored = this.#db.prepare(`
      SELECT state, platform, code_verifier AS codeVerifier, redirect_uri AS redirectUri, expires_at AS expiresAt
      FROM oauth_states WHERE state = ? AND platform = ?
    `).get(state, platform) as { state: string; platform: string; codeVerifier: string; redirectUri: string; expiresAt: string } | undefined;

    if (!stored) {
      throw new SocialIntegrationError("Invalid or already-used OAuth state parameter.", 400, "invalid_oauth_state");
    }
    this.#db.prepare("DELETE FROM oauth_states WHERE state = ?").run(state);
    if (Date.parse(stored.expiresAt) <= Date.now()) {
      throw new SocialIntegrationError("OAuth authorization session expired. Please restart the connection.", 400, "oauth_state_expired");
    }

    if (platform === "youtube") {
      return this.#completeYouTubeOAuth(config, code, stored.codeVerifier, stored.redirectUri);
    }
    if (platform === "facebook") {
      return this.#completeFacebookOAuth(config, code, stored.redirectUri);
    }
    return this.#completeInstagramOAuth(config, code, stored.redirectUri);
  }

  async #completeYouTubeOAuth(config: PlatformConfig, code: string, verifier: string, redirectUri: string): Promise<PublicSocialAccount[]> {
    const tokenRes = await this.#fetcher("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: config.clientId!,
        client_secret: config.clientSecret!,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: verifier,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!tokenRes.ok) {
      throw new SocialIntegrationError(`YouTube token exchange failed (HTTP ${tokenRes.status}).`, 502, "token_exchange_failed");
    }
    const token = await tokenRes.json() as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    const channelRes = await this.#fetcher(
      "https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true",
      {
        headers: { Authorization: `Bearer ${token.access_token}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!channelRes.ok) {
      throw new SocialIntegrationError(`Could not read YouTube channel profile (HTTP ${channelRes.status}).`, 502, "profile_fetch_failed");
    }
    const data = await channelRes.json() as {
      items?: Array<{
        id: string;
        snippet?: { title?: string; customUrl?: string; thumbnails?: { default?: { url?: string } } };
      }>;
    };
    const channels = data.items ?? [];
    if (!channels.length) {
      throw new SocialIntegrationError("No YouTube channel was found on the authorized Google account.", 404, "no_channel_found");
    }
    const expiresAt = token.expires_in ? new Date(Date.now() + token.expires_in * 1000).toISOString() : null;
    const scopes = token.scope ? token.scope.split(" ").filter(Boolean) : config.defaultScopes;
    const saved: PublicSocialAccount[] = [];
    for (const ch of channels) {
      saved.push(this.upsertConnectedAccount({
        platform: "youtube",
        platformAccountId: ch.id,
        accountName: ch.snippet?.title ?? "YouTube Channel",
        handle: ch.snippet?.customUrl ?? null,
        profileImageUrl: ch.snippet?.thumbnails?.default?.url ?? null,
        scopes,
        limitations: config.limitations,
        accessToken: token.access_token,
        refreshToken: token.refresh_token ?? null,
        tokenExpiresAt: expiresAt,
      }));
    }
    return saved;
  }

  async #completeFacebookOAuth(config: PlatformConfig, code: string, redirectUri: string): Promise<PublicSocialAccount[]> {
    const tokenParams = new URLSearchParams({
      client_id: config.clientId!,
      client_secret: config.clientSecret!,
      redirect_uri: redirectUri,
      code,
    });
    const tokenRes = await this.#fetcher(`https://graph.facebook.com/v21.0/oauth/access_token?${tokenParams.toString()}`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!tokenRes.ok) {
      throw new SocialIntegrationError(`Meta token exchange failed (HTTP ${tokenRes.status}).`, 502, "token_exchange_failed");
    }
    const token = await tokenRes.json() as { access_token: string; expires_in?: number };
    const pagesRes = await this.#fetcher(
      `https://graph.facebook.com/v21.0/me/accounts?fields=id,name,username,picture,access_token&access_token=${encodeURIComponent(token.access_token)}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    if (!pagesRes.ok) {
      throw new SocialIntegrationError(`Could not read Facebook Pages (HTTP ${pagesRes.status}).`, 502, "profile_fetch_failed");
    }
    const data = await pagesRes.json() as {
      data?: Array<{ id: string; name: string; username?: string; access_token?: string; picture?: { data?: { url?: string } } }>;
    };
    const pages = data.data ?? [];
    if (!pages.length) {
      throw new SocialIntegrationError("No manageable Facebook Pages were returned for this account.", 404, "no_pages_found");
    }
    const expiresAt = token.expires_in ? new Date(Date.now() + token.expires_in * 1000).toISOString() : null;
    return pages.map((page) => this.upsertConnectedAccount({
      platform: "facebook",
      platformAccountId: page.id,
      accountName: page.name,
      handle: page.username ? `@${page.username}` : null,
      profileImageUrl: page.picture?.data?.url ?? null,
      scopes: config.defaultScopes,
      limitations: config.limitations,
      accessToken: page.access_token ?? token.access_token,
      refreshToken: null,
      tokenExpiresAt: expiresAt,
    }));
  }

  async #completeInstagramOAuth(config: PlatformConfig, code: string, redirectUri: string): Promise<PublicSocialAccount[]> {
    const tokenParams = new URLSearchParams({
      client_id: config.clientId!,
      client_secret: config.clientSecret!,
      redirect_uri: redirectUri,
      code,
    });
    const tokenRes = await this.#fetcher(`https://graph.facebook.com/v21.0/oauth/access_token?${tokenParams.toString()}`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!tokenRes.ok) {
      throw new SocialIntegrationError(`Meta token exchange failed (HTTP ${tokenRes.status}).`, 502, "token_exchange_failed");
    }
    const token = await tokenRes.json() as { access_token: string; expires_in?: number };
    const pagesRes = await this.#fetcher(
      `https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name,profile_picture_url}&access_token=${encodeURIComponent(token.access_token)}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    if (!pagesRes.ok) {
      throw new SocialIntegrationError(`Could not read linked Instagram Professional accounts (HTTP ${pagesRes.status}).`, 502, "profile_fetch_failed");
    }
    const data = await pagesRes.json() as {
      data?: Array<{
        id: string;
        access_token?: string;
        instagram_business_account?: { id: string; username?: string; name?: string; profile_picture_url?: string };
      }>;
    };
    const igAccounts = (data.data ?? []).filter((p) => p.instagram_business_account);
    if (!igAccounts.length) {
      throw new SocialIntegrationError("No Instagram Professional account linked to a Facebook Page was found.", 404, "no_ig_account_found");
    }
    const expiresAt = token.expires_in ? new Date(Date.now() + token.expires_in * 1000).toISOString() : null;
    return igAccounts.map((page) => {
      const ig = page.instagram_business_account!;
      return this.upsertConnectedAccount({
        platform: "instagram",
        platformAccountId: ig.id,
        accountName: ig.name || ig.username || "Instagram Professional",
        handle: ig.username ? `@${ig.username}` : null,
        profileImageUrl: ig.profile_picture_url ?? null,
        scopes: config.defaultScopes,
        limitations: config.limitations,
        accessToken: page.access_token ?? token.access_token,
        refreshToken: null,
        tokenExpiresAt: expiresAt,
      });
    });
  }

  upsertConnectedAccount(input: {
    platform: SocialPlatform;
    platformAccountId: string;
    accountName: string;
    handle: string | null;
    profileImageUrl: string | null;
    scopes: string[];
    limitations: string[];
    accessToken: string;
    refreshToken: string | null;
    tokenExpiresAt: string | null;
  }): PublicSocialAccount {
    const now = new Date().toISOString();
    const accessEnc = this.#cipher.encrypt(input.accessToken);
    const refreshEnc = input.refreshToken ? this.#cipher.encrypt(input.refreshToken) : null;
    const existing = this.#db.prepare(`
      SELECT id FROM social_accounts WHERE platform = ? AND platform_account_id = ?
    `).get(input.platform, input.platformAccountId) as { id: string } | undefined;

    const id = existing?.id ?? crypto.randomUUID();
    if (existing) {
      this.#db.prepare(`
        UPDATE social_accounts SET
          account_name = ?, handle = ?, profile_image_url = ?, status = 'connected',
          scopes_json = ?, limitations_json = ?, access_token_enc = ?,
          refresh_token_enc = COALESCE(?, refresh_token_enc), token_expires_at = ?,
          last_error = NULL, updated_at = ?
        WHERE id = ?
      `).run(
        input.accountName, input.handle, input.profileImageUrl,
        JSON.stringify(input.scopes), JSON.stringify(input.limitations),
        accessEnc, refreshEnc, input.tokenExpiresAt, now, id,
      );
    } else {
      this.#db.prepare(`
        INSERT INTO social_accounts (
          id, platform, platform_account_id, account_name, handle, profile_image_url,
          status, scopes_json, limitations_json, access_token_enc, refresh_token_enc,
          token_expires_at, last_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'connected', ?, ?, ?, ?, ?, NULL, ?, ?)
      `).run(
        id, input.platform, input.platformAccountId, input.accountName, input.handle,
        input.profileImageUrl, JSON.stringify(input.scopes), JSON.stringify(input.limitations),
        accessEnc, refreshEnc, input.tokenExpiresAt, now, now,
      );
    }
    recordAudit(this.#db, "user", existing ? "social_account_reconnected" : "social_account_connected", "social_account", id, {
      platform: input.platform,
      accountName: input.accountName,
      scopes: input.scopes,
    });
    return this.getAccount(id)!;
  }

  async refreshAccountToken(accountId: string): Promise<PublicSocialAccount> {
    const row = this.#db.prepare(`
      SELECT id, platform, refresh_token_enc AS refreshTokenEnc FROM social_accounts WHERE id = ?
    `).get(accountId) as { id: string; platform: SocialPlatform; refreshTokenEnc: string | null } | undefined;
    if (!row) throw new SocialIntegrationError("Social account not found.", 404, "account_not_found");
    if (row.platform !== "youtube") {
      throw new SocialIntegrationError("This platform requires re-authorization via OAuth to refresh tokens.", 409, "manual_reconnect_required");
    }
    if (!row.refreshTokenEnc) {
      throw new SocialIntegrationError("No refresh token stored. Please reconnect this account via OAuth.", 409, "missing_refresh_token");
    }
    const config = this.getPlatformConfig("youtube");
    if (!config.configured || !config.clientId || !config.clientSecret) {
      throw new SocialIntegrationError("YouTube OAuth credentials are not configured.", 503, "oauth_not_configured");
    }
    const refreshToken = this.#cipher.decrypt(row.refreshTokenEnc);
    const response = await this.#fetcher("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const msg = `Token refresh failed (HTTP ${response.status}). Reconnect required.`;
      this.#db.prepare("UPDATE social_accounts SET status = 'error', last_error = ?, updated_at = ? WHERE id = ?")
        .run(msg, new Date().toISOString(), accountId);
      throw new SocialIntegrationError(msg, 502, "token_refresh_failed");
    }
    const token = await response.json() as { access_token: string; expires_in?: number };
    const expiresAt = token.expires_in ? new Date(Date.now() + token.expires_in * 1000).toISOString() : null;
    this.#db.prepare(`
      UPDATE social_accounts SET access_token_enc = ?, token_expires_at = ?, status = 'connected',
        last_error = NULL, updated_at = ? WHERE id = ?
    `).run(this.#cipher.encrypt(token.access_token), expiresAt, new Date().toISOString(), accountId);
    recordAudit(this.#db, "user", "social_token_refreshed", "social_account", accountId, { platform: row.platform });
    return this.getAccount(accountId)!;
  }

  disconnectAccount(accountId: string): PublicSocialAccount {
    const account = this.getAccount(accountId);
    if (!account) throw new SocialIntegrationError("Social account not found.", 404, "account_not_found");
    this.#db.prepare(`
      UPDATE social_accounts SET status = 'disconnected', access_token_enc = NULL,
        refresh_token_enc = NULL, token_expires_at = NULL, updated_at = ? WHERE id = ?
    `).run(new Date().toISOString(), accountId);
    recordAudit(this.#db, "user", "social_account_disconnected", "social_account", accountId, { platform: account.platform });
    return this.getAccount(accountId)!;
  }

  async syncAccountAnalytics(accountId: string): Promise<Array<Record<string, unknown>>> {
    const { accessToken, account } = this.getDecryptedAccessToken(accountId);
    const now = new Date().toISOString();
    const recorded: Array<{ metricName: string; value: number | null; unit: string | null; availability: string; sourceNote: string }> = [];

    if (account.platform === "youtube") {
      const res = await this.#fetcher(
        `https://www.googleapis.com/youtube/v3/channels?part=statistics&id=${encodeURIComponent(account.platformAccountId)}`,
        { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000) },
      );
      if (!res.ok) {
        this.#db.prepare("UPDATE social_accounts SET last_error = ?, updated_at = ? WHERE id = ?")
          .run(`YouTube statistics sync failed (HTTP ${res.status}).`, now, accountId);
        throw new SocialIntegrationError(`YouTube API returned HTTP ${res.status}.`, 502, "analytics_sync_failed");
      }
      const data = await res.json() as {
        items?: Array<{ statistics?: { viewCount?: string; subscriberCount?: string; videoCount?: string } }>;
      };
      const stats = data.items?.[0]?.statistics;
      recorded.push(
        { metricName: "views", value: stats?.viewCount ? Number(stats.viewCount) : null, unit: "count", availability: stats?.viewCount ? "available" : "unavailable_by_api", sourceNote: "YouTube Data API v3 lifetime channel views" },
        { metricName: "audience_growth", value: stats?.subscriberCount ? Number(stats.subscriberCount) : null, unit: "subscribers", availability: stats?.subscriberCount ? "available" : "unavailable_by_api", sourceNote: "YouTube Data API v3 subscriber count" },
        { metricName: "impressions", value: null, unit: "count", availability: "unavailable_by_api", sourceNote: "Requires YouTube Analytics API channel impressions report" },
        { metricName: "reach", value: null, unit: "count", availability: "unavailable_by_api", sourceNote: "Not exposed by YouTube Data API v3 channels endpoint" },
        { metricName: "ctr", value: null, unit: "percent", availability: "unavailable_by_api", sourceNote: "Requires YouTube Analytics API impressions click-through rate report" },
        { metricName: "watch_time_seconds", value: null, unit: "seconds", availability: "unavailable_by_api", sourceNote: "Requires YouTube Analytics API estimatedMinutesWatched" },
      );
    } else if (account.platform === "facebook") {
      const res = await this.#fetcher(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(account.platformAccountId)}?fields=followers_count,fan_count&access_token=${encodeURIComponent(accessToken)}`,
        { signal: AbortSignal.timeout(15_000) },
      );
      if (!res.ok) throw new SocialIntegrationError(`Facebook Graph API returned HTTP ${res.status}.`, 502, "analytics_sync_failed");
      const data = await res.json() as { followers_count?: number; fan_count?: number };
      recorded.push(
        { metricName: "audience_growth", value: data.followers_count ?? data.fan_count ?? null, unit: "followers", availability: (data.followers_count ?? data.fan_count) !== undefined ? "available" : "unavailable_by_api", sourceNote: "Meta Graph API page followers_count" },
        { metricName: "reach", value: null, unit: "count", availability: "unavailable_by_api", sourceNote: "Requires read_insights permission and page_impressions_unique metric" },
        { metricName: "ctr", value: null, unit: "percent", availability: "unavailable_by_api", sourceNote: "Not uniformly provided by basic Page endpoint" },
      );
    } else {
      const res = await this.#fetcher(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(account.platformAccountId)}?fields=followers_count,media_count&access_token=${encodeURIComponent(accessToken)}`,
        { signal: AbortSignal.timeout(15_000) },
      );
      if (!res.ok) throw new SocialIntegrationError(`Instagram Graph API returned HTTP ${res.status}.`, 502, "analytics_sync_failed");
      const data = await res.json() as { followers_count?: number; media_count?: number };
      recorded.push(
        { metricName: "audience_growth", value: data.followers_count ?? null, unit: "followers", availability: data.followers_count !== undefined ? "available" : "unavailable_by_api", sourceNote: "Instagram Graph API followers_count" },
        { metricName: "ctr", value: null, unit: "percent", availability: "unavailable_by_api", sourceNote: "Not supported by Instagram Graph API" },
      );
    }

    const insert = this.#db.prepare(`
      INSERT INTO analytics_snapshots (id, social_account_id, platform, metric_name, value, unit, availability, source_note, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const m of recorded) {
      insert.run(crypto.randomUUID(), accountId, account.platform, m.metricName, m.value, m.unit, m.availability, m.sourceNote, now);
    }
    this.#db.prepare("UPDATE social_accounts SET last_synced_at = ?, last_error = NULL, updated_at = ? WHERE id = ?")
      .run(now, now, accountId);
    recordAudit(this.#db, "user", "analytics_synced", "social_account", accountId, { metricsCount: recorded.length });
    return recorded;
  }

  async syncAccountComments(accountId: string): Promise<{ fetched: number; source: string }> {
    const { accessToken, account } = this.getDecryptedAccessToken(accountId);
    if (account.platform === "youtube") {
      const res = await this.#fetcher(
        `https://www.googleapis.com/youtube/v3/commentThreads?part=snippet&allThreadsRelatedToChannelId=${encodeURIComponent(account.platformAccountId)}&maxResults=50`,
        { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000) },
      );
      if (!res.ok) throw new SocialIntegrationError(`YouTube comments API returned HTTP ${res.status}.`, 502, "comments_sync_failed");
      const data = await res.json() as {
        items?: Array<{
          id: string;
          snippet?: {
            videoId?: string;
            topLevelComment?: {
              snippet?: { authorDisplayName?: string; textOriginal?: string; publishedAt?: string };
            };
          };
        }>;
      };
      return { fetched: (data.items ?? []).length, source: "youtube_data_api_v3" };
    }
    throw new SocialIntegrationError(
      `Direct inbox sync for ${account.platform} requires post/media IDs and Meta App Review permissions.`,
      501,
      "platform_sync_limited",
    );
  }
}
