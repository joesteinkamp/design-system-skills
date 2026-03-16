import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SETTINGS_PATH = path.resolve(__dirname, ".settings.json");

export interface FigmaSettings {
  serverUrl: string;
  accessToken: string;
  enabled: boolean;
}

export interface AiModelSettings {
  provider: "anthropic" | "openai" | "google" | "custom";
  model: string;
  apiKey: string;
  baseUrl?: string;
  enabled: boolean;
}

export interface AppSettings {
  figma: FigmaSettings;
  ai: AiModelSettings;
}

const DEFAULT_SETTINGS: AppSettings = {
  figma: {
    serverUrl: "http://127.0.0.1:3845/mcp",
    accessToken: "",
    enabled: false
  },
  ai: {
    provider: "anthropic",
    model: "claude-sonnet-4-20250514",
    apiKey: "",
    enabled: false
  }
};

export async function loadSettings(): Promise<AppSettings> {
  let settings: AppSettings;
  try {
    const raw = await readFile(SETTINGS_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    settings = {
      figma: { ...DEFAULT_SETTINGS.figma, ...parsed.figma },
      ai: { ...DEFAULT_SETTINGS.ai, ...parsed.ai }
    };
  } catch {
    settings = {
      figma: { ...DEFAULT_SETTINGS.figma },
      ai: { ...DEFAULT_SETTINGS.ai }
    };
  }

  // Overlay environment variables (secrets never need to be in .settings.json)
  if (process.env.DS_AI_API_KEY) {
    settings.ai.apiKey = process.env.DS_AI_API_KEY;
    settings.ai.enabled = true;
  }
  if (process.env.DS_AI_PROVIDER) {
    settings.ai.provider = process.env.DS_AI_PROVIDER as AppSettings["ai"]["provider"];
  }
  if (process.env.DS_AI_MODEL) {
    settings.ai.model = process.env.DS_AI_MODEL;
  }
  if (process.env.DS_FIGMA_SERVER_URL) {
    settings.figma.serverUrl = process.env.DS_FIGMA_SERVER_URL;
    settings.figma.enabled = true;
  }

  return settings;
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  await writeFile(SETTINGS_PATH, JSON.stringify(settings, null, 2) + "\n", "utf8");
}

export function sanitizeSettingsForClient(settings: AppSettings): {
  figma: { serverUrl: string; enabled: boolean };
  ai: { provider: string; model: string; baseUrl?: string; enabled: boolean; hasKey: boolean };
} {
  return {
    figma: {
      serverUrl: settings.figma.serverUrl,
      enabled: settings.figma.enabled
    },
    ai: {
      provider: settings.ai.provider,
      model: settings.ai.model,
      baseUrl: settings.ai.baseUrl,
      enabled: settings.ai.enabled,
      hasKey: settings.ai.apiKey.length > 0
    }
  };
}

// ===== MCP HTTP invoker for remote Figma MCP server =====

export interface McpInvoker {
  callTool(toolName: string, args: Record<string, unknown>): Promise<unknown>;
}

/**
 * Create an McpInvoker that communicates with the remote Figma MCP server
 * via StreamableHTTP transport (POST JSON-RPC to the server URL).
 */
export function createFigmaMcpInvoker(serverUrl: string, accessToken: string): McpInvoker {
  let sessionId: string | undefined;
  let initialized = false;
  let requestId = 0;

  async function sendRequest(method: string, params?: Record<string, unknown>, isNotification = false): Promise<unknown> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Accept": "application/json, text/event-stream"
    };
    if (accessToken) {
      headers["Authorization"] = `Bearer ${accessToken}`;
    }
    if (sessionId) {
      headers["Mcp-Session-Id"] = sessionId;
    }

    const body: Record<string, unknown> = { jsonrpc: "2.0", method };
    if (!isNotification) {
      body.id = ++requestId;
    }
    if (params) {
      body.params = params;
    }

    const res = await fetch(serverUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(body)
    });

    // Capture session ID
    const respSessionId = res.headers.get("mcp-session-id");
    if (respSessionId) {
      sessionId = respSessionId;
    }

    if (isNotification) {
      return undefined;
    }

    const text = await res.text();

    // Response may be SSE format: "event: message\ndata: {...}\n\n"
    const dataLines = text.split("\n")
      .filter(line => line.startsWith("data: "))
      .map(line => line.slice(6));

    for (const dataLine of dataLines) {
      try {
        const msg = JSON.parse(dataLine);
        if (msg.id === body.id) {
          if (msg.error) {
            throw new Error(msg.error.message ?? JSON.stringify(msg.error));
          }
          return msg.result;
        }
      } catch (e) {
        if (e instanceof SyntaxError) continue;
        throw e;
      }
    }

    // Try plain JSON
    try {
      const msg = JSON.parse(text);
      if (msg.error) {
        throw new Error(msg.error.message ?? JSON.stringify(msg.error));
      }
      return msg.result;
    } catch (e) {
      if (e instanceof SyntaxError) {
        throw new Error(`Unexpected MCP response: ${text.slice(0, 300)}`);
      }
      throw e;
    }
  }

  async function initialize(): Promise<void> {
    if (initialized) return;

    await sendRequest("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "design-system-skills-webapp", version: "0.1.0" }
    });

    await sendRequest("notifications/initialized", undefined, true);
    initialized = true;
  }

  return {
    async callTool(toolName: string, args: Record<string, unknown>): Promise<unknown> {
      await initialize();
      const result = await sendRequest("tools/call", { name: toolName, arguments: args }) as
        { content?: Array<{ text?: string; type?: string }> } | undefined;

      // MCP tool results come as content array
      if (result && typeof result === "object" && "content" in result && Array.isArray(result.content)) {
        const textParts = result.content
          .filter((c: { type?: string }) => c.type === "text")
          .map((c: { text?: string }) => c.text ?? "");
        const combined = textParts.join("\n");

        try {
          return JSON.parse(combined);
        } catch {
          return combined;
        }
      }

      return result;
    }
  };
}

// ===== OAuth flow for Figma MCP =====

// Figma MCP uses OAuth — we need to handle the authorization flow.
// The remote server may return 401 with an auth URL on first request.

export async function testFigmaMcpConnection(
  serverUrl: string,
  accessToken: string
): Promise<{ ok: boolean; detail?: string; error?: string; authUrl?: string }> {
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Accept": "application/json, text/event-stream"
    };
    if (accessToken) {
      headers["Authorization"] = `Bearer ${accessToken}`;
    }

    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "design-system-skills-webapp", version: "0.1.0" }
      }
    });

    const res = await fetch(serverUrl, { method: "POST", headers, body });

    if (res.status === 401) {
      // Check for OAuth redirect
      const wwwAuth = res.headers.get("www-authenticate");
      const text = await res.text();

      // Try to extract resource_metadata or auth URL
      if (wwwAuth) {
        const resourceMatch = wwwAuth.match(/resource_metadata="([^"]+)"/);
        if (resourceMatch) {
          return { ok: false, error: "Authentication required", authUrl: resourceMatch[1] };
        }
      }

      return { ok: false, error: `Authentication required (401). ${text.slice(0, 200)}` };
    }

    if (!res.ok) {
      const text = await res.text();
      return { ok: false, error: `HTTP ${res.status}: ${text.slice(0, 200)}` };
    }

    const text = await res.text();

    // Parse SSE or JSON response
    const dataLines = text.split("\n")
      .filter(line => line.startsWith("data: "))
      .map(line => line.slice(6));

    for (const line of dataLines) {
      try {
        const msg = JSON.parse(line);
        if (msg.result?.serverInfo) {
          return {
            ok: true,
            detail: `${msg.result.serverInfo.name} v${msg.result.serverInfo.version}`
          };
        }
      } catch { /* skip */ }
    }

    // Try plain JSON
    try {
      const msg = JSON.parse(text);
      if (msg.result?.serverInfo) {
        return { ok: true, detail: `${msg.result.serverInfo.name} v${msg.result.serverInfo.version}` };
      }
    } catch { /* skip */ }

    return { ok: true, detail: "Server responded" };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

// ===== Figma OAuth flow =====

// Step 1: Dynamic Client Registration (RFC 7591)
export async function registerOAuthClient(
  redirectUri: string
): Promise<{ clientId: string; clientSecret: string }> {
  const res = await fetch("https://api.figma.com/v1/oauth/mcp/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_name: "Design System Skills",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope: "mcp:connect"
    })
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Client registration failed: HTTP ${res.status} - ${text}`);
  }

  const data = await res.json() as { client_id: string; client_secret?: string };
  return {
    clientId: data.client_id,
    clientSecret: data.client_secret ?? ""
  };
}

// Step 2: Build authorization URL with PKCE
export function buildAuthorizationUrl(
  clientId: string,
  redirectUri: string,
  state: string,
  codeChallenge: string
): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "mcp:connect",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256"
  });

  return `https://www.figma.com/oauth/mcp?${params.toString()}`;
}

// PKCE helpers
export function generateCodeVerifier(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function generateCodeChallenge(verifier: string): string {
  return crypto.createHash("sha256").update(verifier).digest("base64url");
}

export function generateState(): string {
  return crypto.randomBytes(16).toString("hex");
}

// Step 3: Exchange authorization code for tokens
export async function exchangeCodeForTokens(
  clientId: string,
  clientSecret: string,
  code: string,
  redirectUri: string,
  codeVerifier: string
): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
  const params = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    code_verifier: codeVerifier
  });
  if (clientSecret) {
    params.set("client_secret", clientSecret);
  }

  const res = await fetch("https://api.figma.com/v1/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString()
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Token exchange failed: HTTP ${res.status} - ${text}`);
  }

  const data = await res.json() as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
  };

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? "",
    expiresIn: data.expires_in ?? 3600
  };
}

// Refresh access token
export async function refreshAccessToken(
  clientId: string,
  clientSecret: string,
  refreshToken: string
): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
  const params = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId
  });
  if (clientSecret) {
    params.set("client_secret", clientSecret);
  }

  const res = await fetch("https://api.figma.com/v1/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString()
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Token refresh failed: HTTP ${res.status} - ${text}`);
  }

  const data = await res.json() as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
  };

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? refreshToken,
    expiresIn: data.expires_in ?? 3600
  };
}

// Test AI model connection
export async function testAiConnection(settings: AiModelSettings): Promise<{ ok: boolean; model?: string; error?: string }> {
  try {
    if (settings.provider === "anthropic") {
      const baseUrl = settings.baseUrl || "https://api.anthropic.com";
      const res = await fetch(`${baseUrl}/v1/messages`, {
        method: "POST",
        headers: {
          "x-api-key": settings.apiKey,
          "anthropic-version": "2023-06-01",
          "content-type": "application/json"
        },
        body: JSON.stringify({
          model: settings.model,
          max_tokens: 10,
          messages: [{ role: "user", content: "Reply with just the word: connected" }]
        })
      });
      if (!res.ok) {
        const text = await res.text();
        return { ok: false, error: `HTTP ${res.status}: ${text}` };
      }
      const data = await res.json() as { model?: string };
      return { ok: true, model: data.model || settings.model };
    } else if (settings.provider === "openai") {
      const baseUrl = settings.baseUrl || "https://api.openai.com";
      const res = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${settings.apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: settings.model,
          max_tokens: 10,
          messages: [{ role: "user", content: "Reply with just the word: connected" }]
        })
      });
      if (!res.ok) {
        const text = await res.text();
        return { ok: false, error: `HTTP ${res.status}: ${text}` };
      }
      const data = await res.json() as { model?: string };
      return { ok: true, model: data.model || settings.model };
    } else if (settings.provider === "google") {
      const baseUrl = settings.baseUrl || "https://generativelanguage.googleapis.com";
      const res = await fetch(`${baseUrl}/v1beta/models/${settings.model}:generateContent?key=${settings.apiKey}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: "Reply with just the word: connected" }] }],
          generationConfig: { maxOutputTokens: 10 }
        })
      });
      if (!res.ok) {
        const text = await res.text();
        return { ok: false, error: `HTTP ${res.status}: ${text}` };
      }
      return { ok: true, model: settings.model };
    } else {
      if (!settings.baseUrl) {
        return { ok: false, error: "Custom provider requires a base URL" };
      }
      const res = await fetch(`${settings.baseUrl}/v1/chat/completions`, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${settings.apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: settings.model,
          max_tokens: 10,
          messages: [{ role: "user", content: "Reply with just the word: connected" }]
        })
      });
      if (!res.ok) {
        const text = await res.text();
        return { ok: false, error: `HTTP ${res.status}: ${text}` };
      }
      return { ok: true, model: settings.model };
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
