import {
  formatSupportEmailHtml,
  formatSupportEmailText,
  sanitiseContext,
  validateSupportInput,
  type SupportContextMap,
  type SupportMessage,
  type SupportSink,
} from "./index.js";

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSec: number;
}

export interface RateLimiter {
  check(key: string, now?: number): RateLimitDecision;
}

export interface MemoryRateLimiterOptions {
  /** Maximum requests allowed within the sliding window. Default: 5. */
  maxRequests?: number;
  /** Window length in milliseconds. Default: 600_000 (10 minutes). */
  windowMs?: number;
  /** Maximum distinct keys retained in memory before pruning. Default: 2000. */
  maxKeys?: number;
}

/**
 * In-memory fixed/sliding timestamp rate limiter suitable for single-node
 * deployments and serverless instances. Zero dependencies.
 */
export function createMemoryRateLimiter(
  opts: MemoryRateLimiterOptions = {},
): RateLimiter {
  const maxRequests = Math.max(1, opts.maxRequests ?? 5);
  const windowMs = Math.max(1000, opts.windowMs ?? 10 * 60 * 1000);
  const maxKeys = Math.max(64, opts.maxKeys ?? 2000);
  const buckets = new Map<string, number[]>();

  function prune(now: number): void {
    const cutoff = now - windowMs;
    for (const [k, stamps] of buckets) {
      const fresh = stamps.filter((t) => t > cutoff);
      if (fresh.length === 0) {
        buckets.delete(k);
      } else {
        buckets.set(k, fresh);
      }
    }
  }

  return {
    check(key: string, now = Date.now()): RateLimitDecision {
      if (buckets.size > maxKeys) prune(now);
      const cutoff = now - windowMs;
      const existing = (buckets.get(key) ?? []).filter((t) => t > cutoff);

      if (existing.length >= maxRequests) {
        const oldest = existing[0] ?? now;
        const retryAfterMs = Math.max(1000, oldest + windowMs - now);
        buckets.set(key, existing);
        return {
          allowed: false,
          retryAfterSec: Math.ceil(retryAfterMs / 1000),
        };
      }

      existing.push(now);
      buckets.set(key, existing);
      return { allowed: true, retryAfterSec: 0 };
    },
  };
}

export interface TurnstileVerifyOptions {
  secret: string;
  token: string;
  remoteIp?: string;
  allowedHostnames?: readonly string[];
  fetchImpl?: typeof fetch;
}

export interface TurnstileVerifyResult {
  ok: boolean;
  hostname?: string;
  error?: string;
}

const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Verifies a Cloudflare Turnstile response token server-side.
 * Fails closed on network errors, non-2xx responses, or hostname mismatches.
 */
export async function verifyTurnstileToken(
  opts: TurnstileVerifyOptions,
): Promise<TurnstileVerifyResult> {
  const token = opts.token.trim();
  if (!token) {
    return { ok: false, error: "Please complete the verification check." };
  }

  const body = new URLSearchParams();
  body.set("secret", opts.secret);
  body.set("response", token);
  if (opts.remoteIp) body.set("remoteip", opts.remoteIp);

  const fetcher = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await fetcher(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });
  } catch {
    return {
      ok: false,
      error: "Verification service could not be reached. Please try again.",
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      error: "Verification check failed. Please try again.",
    };
  }

  let data: { success?: boolean; hostname?: string };
  try {
    data = (await res.json()) as { success?: boolean; hostname?: string };
  } catch {
    return { ok: false, error: "Verification response was invalid." };
  }

  if (!data.success) {
    return {
      ok: false,
      error: "Verification did not pass. Please try again.",
    };
  }

  if (opts.allowedHostnames && opts.allowedHostnames.length > 0) {
    const host = (data.hostname ?? "").toLowerCase();
    const allowed = opts.allowedHostnames.map((h) => h.toLowerCase());
    if (!host || !allowed.includes(host)) {
      return {
        ok: false,
        hostname: data.hostname,
        error: "Verification hostname did not match.",
      };
    }
  }

  return { ok: true, hostname: data.hostname };
}

export interface ResendSinkOptions {
  apiKey: string;
  from: string;
  to: string | string[];
  /** Optional prefix added before `[Topic]`. Example: `[AppName] `. */
  subjectPrefix?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Delivers support messages directly to your inbox via the Resend HTTP API,
 * setting `reply_to` to the sender's email so hitting Reply emails them back.
 */
export function resendSink(opts: ResendSinkOptions): SupportSink {
  const fetcher = opts.fetchImpl ?? fetch;
  const prefix = opts.subjectPrefix ?? "";

  return {
    async send(msg: SupportMessage): Promise<void> {
      if (!opts.apiKey) {
        throw new Error("quiet-help resendSink: apiKey is missing.");
      }

      const firstLine =
        msg.message.split(/\r?\n/)[0]?.trim().slice(0, 72) || "New message";
      const subject = `${prefix}[${msg.topic}] ${firstLine}`;
      const to = Array.isArray(opts.to) ? opts.to : [opts.to];

      const res = await fetcher("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${opts.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          from: opts.from,
          to,
          reply_to: msg.email,
          subject,
          text: formatSupportEmailText(msg),
          html: formatSupportEmailHtml(msg),
        }),
      });

      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new Error(
          `quiet-help resendSink failed with HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ""}`,
        );
      }
    },
  };
}

export interface WebhookSinkOptions {
  url: string;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

/** Posts the structured SupportMessage JSON to a webhook URL. */
export function webhookSink(opts: WebhookSinkOptions): SupportSink {
  const fetcher = opts.fetchImpl ?? fetch;
  return {
    async send(msg: SupportMessage): Promise<void> {
      const res = await fetcher(opts.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(opts.headers ?? {}),
        },
        body: JSON.stringify(msg),
      });
      if (!res.ok) {
        throw new Error(`quiet-help webhookSink failed with HTTP ${res.status}`);
      }
    },
  };
}

/** Logs incoming messages to stdout. Useful for local development without email keys. */
export function consoleSink(): SupportSink {
  return {
    async send(msg: SupportMessage): Promise<void> {
      console.log("[quiet-help]\n" + formatSupportEmailText(msg));
    },
  };
}

export interface SupportTurnstileConfig {
  secret: string;
  allowedHostnames?: readonly string[];
  /**
   * Optional predicate that skips Turnstile verification for trusted callers,
   * such as authenticated users already signed in to your app.
   */
  skipWhen?: (
    req: Request,
    serverContext: Record<string, string>,
  ) => boolean | Promise<boolean>;
  fetchImpl?: typeof fetch;
}

export interface CreateSupportHandlerOptions {
  sink: SupportSink;
  /**
   * Origins permitted to post cross-origin (for example a marketing site
   * posting to an app API route). Omit for same-origin only.
   */
  allowedOrigins?: readonly string[];
  /**
   * Per-IP rate limit config, a custom RateLimiter instance, or `false` to disable.
   * Defaults to 5 messages per 10 minutes per IP.
   */
  rateLimit?: MemoryRateLimiterOptions | RateLimiter | false;
  /** Optional Cloudflare Turnstile verification config. */
  turnstile?: SupportTurnstileConfig;
  /**
   * Server-side context hook (for example signed-in user email, plan, workspace id).
   * Server keys override client-supplied keys with the same name.
   */
  resolveContext?: (
    req: Request,
  ) => SupportContextMap | undefined | Promise<SupportContextMap | undefined>;
  maxMessageLength?: number;
  defaultTopic?: string;
  onError?: (err: unknown, req: Request) => void;
}

function extractClientIp(req: Request): string {
  const cf = req.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip");
  if (realIp) return realIp.trim();
  return "unknown";
}

function buildCorsHeaders(
  req: Request,
  allowedOrigins?: readonly string[],
): Record<string, string> {
  if (!allowedOrigins || allowedOrigins.length === 0) return {};
  const origin = req.headers.get("origin");
  if (!origin) return {};
  const normalised = origin.replace(/\/$/, "");
  const allowed = allowedOrigins.some(
    (o) => o === "*" || o.replace(/\/$/, "") === normalised,
  );
  if (!allowed) return {};
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
}

function jsonResponse(
  data: unknown,
  status: number,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

function isRateLimiter(value: unknown): value is RateLimiter {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as RateLimiter).check === "function"
  );
}

const MAX_BODY_BYTES = 32_768;

/**
 * Builds Next.js App Router `POST` and `OPTIONS` route handlers (also compatible
 * with any Fetch-standard runtime).
 */
export function createSupportHandler(opts: CreateSupportHandlerOptions): {
  POST: (req: Request) => Promise<Response>;
  OPTIONS: (req: Request) => Promise<Response>;
} {
  const limiter: RateLimiter | null =
    opts.rateLimit === false
      ? null
      : isRateLimiter(opts.rateLimit)
        ? opts.rateLimit
        : createMemoryRateLimiter(opts.rateLimit);

  async function OPTIONS(req: Request): Promise<Response> {
    const cors = buildCorsHeaders(req, opts.allowedOrigins);
    return new Response(null, { status: 204, headers: cors });
  }

  async function POST(req: Request): Promise<Response> {
    const cors = buildCorsHeaders(req, opts.allowedOrigins);

    if (opts.allowedOrigins && opts.allowedOrigins.length > 0) {
      const origin = req.headers.get("origin");
      if (origin && !cors["access-control-allow-origin"]) {
        return jsonResponse({ ok: false, error: "Origin not permitted." }, 403);
      }
    }

    const contentLength = Number(req.headers.get("content-length") ?? "0");
    if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
      return jsonResponse(
        { ok: false, error: "Request body is too large." },
        413,
        cors,
      );
    }

    let rawText: string;
    try {
      rawText = await req.text();
    } catch {
      return jsonResponse({ ok: false, error: "Could not read request body." }, 400, cors);
    }

    if (rawText.length > MAX_BODY_BYTES) {
      return jsonResponse(
        { ok: false, error: "Request body is too large." },
        413,
        cors,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return jsonResponse({ ok: false, error: "Request body must be valid JSON." }, 400, cors);
    }

    // Silent honeypot: accept without delivering when filled by automated bots.
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof (parsed as Record<string, unknown>).website === "string" &&
      ((parsed as Record<string, unknown>).website as string).trim().length > 0
    ) {
      return jsonResponse({ ok: true, id: "accepted" }, 200, cors);
    }

    const ip = extractClientIp(req);
    if (limiter) {
      const decision = limiter.check(ip);
      if (!decision.allowed) {
        return jsonResponse(
          {
            ok: false,
            error: "Too many messages sent recently. Please wait a few minutes.",
          },
          429,
          {
            ...cors,
            "retry-after": String(decision.retryAfterSec),
          },
        );
      }
    }

    const validated = validateSupportInput(parsed, {
      maxMessageLength: opts.maxMessageLength,
      defaultTopic: opts.defaultTopic,
    });
    if (!validated.ok || !validated.value) {
      return jsonResponse(
        { ok: false, error: validated.error ?? "Invalid message." },
        400,
        cors,
      );
    }

    let serverContext: Record<string, string> = {};
    if (opts.resolveContext) {
      try {
        const extra = await opts.resolveContext(req);
        serverContext = sanitiseContext(extra);
      } catch (err) {
        opts.onError?.(err, req);
      }
    }

    if (opts.turnstile && opts.turnstile.secret) {
      let skip = false;
      if (opts.turnstile.skipWhen) {
        try {
          skip = Boolean(await opts.turnstile.skipWhen(req, serverContext));
        } catch (err) {
          opts.onError?.(err, req);
          skip = false;
        }
      }

      if (!skip) {
        const token =
          typeof (parsed as Record<string, unknown>).turnstileToken === "string"
            ? ((parsed as Record<string, unknown>).turnstileToken as string)
            : "";
        const verify = await verifyTurnstileToken({
          secret: opts.turnstile.secret,
          token,
          remoteIp: ip === "unknown" ? undefined : ip,
          allowedHostnames: opts.turnstile.allowedHostnames,
          fetchImpl: opts.turnstile.fetchImpl,
        });
        if (!verify.ok) {
          return jsonResponse(
            {
              ok: false,
              error: verify.error ?? "Verification check failed.",
            },
            403,
            cors,
          );
        }
      }
    }

    const mergedContext: Record<string, string> = {
      ...validated.value.context,
      ...serverContext,
    };

    const msg: SupportMessage = {
      email: validated.value.email,
      message: validated.value.message,
      topic: validated.value.topic,
      pageUrl: validated.value.pageUrl,
      context: mergedContext,
      receivedAt: new Date().toISOString(),
      ip: ip === "unknown" ? undefined : ip,
      userAgent: req.headers.get("user-agent")?.slice(0, 240) ?? undefined,
    };

    try {
      await opts.sink.send(msg);
    } catch (err) {
      opts.onError?.(err, req);
      return jsonResponse(
        {
          ok: false,
          error: "Could not send your message right now. Please try again shortly.",
        },
        502,
        cors,
      );
    }

    return jsonResponse({ ok: true }, 200, cors);
  }

  return { POST, OPTIONS };
}
