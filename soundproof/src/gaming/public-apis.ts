import { ApiOptimizer, apiOptimizer, retryAfterMilliseconds } from "../streaming/api-optimizer";
import { proportion } from "../progress/statistics";

export type StatsProvider = "steam" | "wot" | "wows" | "youtube";
export type GameRegion = "eu" | "na" | "asia";
export const statsProviders = ["steam", "wot", "wows", "youtube"] as const;

export function isStatsRequest(provider: string, id: string, region: string): boolean {
  return (statsProviders as readonly string[]).includes(provider) && ["eu", "na", "asia"].includes(region) &&
    (provider === "steam" ? /^\d{17}$/.test(id) : provider === "youtube" ? /^[a-zA-Z0-9_-]{11}$/.test(id) : /^\d{1,12}$/.test(id));
}

export class PublicStatsUnavailable extends Error {
  constructor(readonly cooldownMs = 0) {
    super("Public statistics unavailable: check provider configuration, identifier, visibility, region, or API limits.");
  }
}
export interface PublicStats {
  provider: StatsProvider; id: string; region: GameRegion;
  label?: string; battles?: number; wins?: number; losses?: number;
  winPercentage?: number; viewers?: string; views?: string; likes?: string;
  presence?: string; caveat: string;
}
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const field = (value: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((current, key) => object(current) ? current[key] : undefined, value);
const count = (value: unknown): number | undefined => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
const text = (value: unknown): string | undefined => typeof value === "string" ? value.slice(0, 120) : undefined;
const numericText = (value: unknown): string | undefined => typeof value === "string" && /^\d{1,24}$/.test(value) ? value : undefined;

export function statsProviderStatus() {
  return {
    steam: Boolean(process.env.STEAM_WEB_API_KEY || process.env.STEAM_API_KEY),
    wot: Boolean(process.env.WOT_APPLICATION_ID || process.env.WARGAMING_APPLICATION_ID),
    wows: Boolean(process.env.WOWS_APPLICATION_ID || process.env.WARGAMING_APPLICATION_ID),
    youtube: Boolean(process.env.YOUTUBE_API_KEY || process.env.GOOGLE_API_KEY),
  };
}

export class PublicGameApis {
  constructor(private optimizer = apiOptimizer, private fetcher: typeof fetch = fetch) {}

  async stats(provider: StatsProvider, id: string, region: GameRegion, scope: string, deadline?: AbortSignal): Promise<PublicStats> {
    try {
      if (!isStatsRequest(provider, id, region)) throw new Error("Invalid public API request.");
      const url = this.url(provider, id, region);
      return await this.optimizer.execute({
        provider, scope, key: `public-stats-v1:${region}:${id}`, priority: "normal", signal: deadline,
        cache: deadline ? undefined : "public", deduplicate: !deadline,
        run: async signal => {
          const response = await this.fetcher(url, { signal, redirect: "error", headers: { accept: "application/json" } });
          const upstreamError = (status = response.status) => Object.assign(new Error("External API rejected the request."), { status, headers: response.headers });
          const youtubeLimitResponse = provider === "youtube" && response.status === 403;
          if (!response.ok && !youtubeLimitResponse) throw upstreamError();
          if (!response.body) throw new Error("Empty API response.");
          const reader = response.body.getReader();
          const chunks: Uint8Array[] = [];
          let size = 0;
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              size += value.byteLength;
              if (size > 65536) { await reader.cancel(); throw new Error("API response exceeds limits."); }
              chunks.push(value);
            }
          } finally { reader.releaseLock(); }
          const payload: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          if (youtubeLimitResponse) {
            const errors = field(payload, "error", "errors");
            const throttled = Array.isArray(errors) && errors.some(error => ["rateLimitExceeded", "userRateLimitExceeded"].includes(String(field(error, "reason"))));
            throw upstreamError(throttled ? 429 : 403);
          }
          if ((provider === "wot" || provider === "wows") && field(payload, "status") === "error" && field(payload, "error", "message") === "REQUEST_LIMIT_EXCEEDED") {
            throw upstreamError(429);
          }
          return this.normalize(provider, id, region, payload);
        },
      });
    } catch (error) {
      const upstream = error as { status?: number; headers?: Headers } | null;
      const cooldownMs = upstream?.status === 429 ? retryAfterMilliseconds(upstream.headers?.get("retry-after")) : 0;
      throw new PublicStatsUnavailable(cooldownMs);
    }
  }

  private url(provider: StatsProvider, id: string, region: GameRegion): URL {
    let url: URL;
    let key: string | undefined;
    if (provider === "steam") {
      key = process.env.STEAM_WEB_API_KEY || process.env.STEAM_API_KEY;
      url = new URL("https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/");
      url.searchParams.set("steamids", id);
      url.searchParams.set("key", key ?? "");
    } else if (provider === "youtube") {
      key = process.env.YOUTUBE_API_KEY || process.env.GOOGLE_API_KEY;
      url = new URL("https://www.googleapis.com/youtube/v3/videos");
      url.searchParams.set("part", "snippet,statistics,liveStreamingDetails");
      url.searchParams.set("id", id);
      url.searchParams.set("key", key ?? "");
    } else {
      key = provider === "wot" ? process.env.WOT_APPLICATION_ID || process.env.WARGAMING_APPLICATION_ID : process.env.WOWS_APPLICATION_ID || process.env.WARGAMING_APPLICATION_ID;
      const domain = provider === "wot" ? "worldoftanks" : "worldofwarships";
      const suffix = region === "na" ? "com" : region;
      url = new URL(`https://api.${domain}.${suffix}/${provider}/account/info/`);
      url.searchParams.set("application_id", key ?? "");
      url.searchParams.set("account_id", id);
      const mode = provider === "wot" ? "all" : "pvp";
      url.searchParams.set("fields", `nickname,statistics.${mode}.battles,statistics.${mode}.wins,statistics.${mode}.losses`);
    }
    if (!key) throw new Error("Provider not configured.");
    return url;
  }

  private normalize(provider: StatsProvider, id: string, region: GameRegion, payload: unknown): PublicStats {
    const result: PublicStats = { provider, id, region, caveat: "Public API snapshot, possibly delayed or incomplete; not live battlefield telemetry, verified identity, or game-control capability." };
    if (provider === "steam") {
      const players = field(payload, "response", "players");
      const player = Array.isArray(players) ? players[0] : undefined;
      if (!object(player) || player.steamid !== id) throw new Error("Profile unavailable.");
      result.label = text(player.personaname);
      if (player.communityvisibilitystate === 3) result.presence = text(player.gameextrainfo);
      return result;
    }
    if (provider === "youtube") {
      const items = field(payload, "items");
      const video = Array.isArray(items) ? items[0] : undefined;
      if (!object(video) || video.id !== id) throw new Error("Video unavailable.");
      result.label = text(field(video, "snippet", "title"));
      result.views = numericText(field(video, "statistics", "viewCount"));
      result.likes = numericText(field(video, "statistics", "likeCount"));
      result.viewers = numericText(field(video, "liveStreamingDetails", "concurrentViewers"));
      return result;
    }
    if (field(payload, "status") !== "ok") throw new Error("Game API rejected request.");
    const account = field(payload, "data", id);
    if (!object(account)) throw new Error("Game statistics unavailable or private.");
    result.label = text(account.nickname);
    const mode = provider === "wot" ? "all" : "pvp";
    result.battles = count(field(account, "statistics", mode, "battles"));
    result.wins = count(field(account, "statistics", mode, "wins"));
    result.losses = count(field(account, "statistics", mode, "losses"));
    result.winPercentage = result.wins !== undefined && result.battles !== undefined ? proportion(result.wins, result.battles)?.percentage : undefined;
    return result;
  }
}

export const publicGameApis = new PublicGameApis();
