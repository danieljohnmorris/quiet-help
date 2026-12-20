/**
 * Core types, deterministic FAQ search, input validation, and email formatting
 * for `quiet-help`. Zero runtime dependencies.
 */

export interface FaqItem {
  id?: string;
  question: string;
  answer: string;
  /** Optional extra search terms that help match plain-language queries. */
  keywords?: string[];
  /** Optional link rendered beneath the answer. */
  href?: string;
  linkLabel?: string;
}

export type SupportContextMap = Record<string, string | number | boolean | null | undefined>;

export interface SupportPayload {
  email: string;
  message: string;
  topic?: string;
  pageUrl?: string;
  context?: SupportContextMap;
  /** Hidden honeypot field: stays empty for humans. */
  website?: string;
  /** Optional Cloudflare Turnstile response token. */
  turnstileToken?: string;
}

export interface SupportMessage {
  email: string;
  message: string;
  topic: string;
  pageUrl?: string;
  context: Record<string, string>;
  receivedAt: string;
  ip?: string;
  userAgent?: string;
}

export interface SupportSink {
  send(msg: SupportMessage): Promise<void>;
}

export interface ValidationResult {
  ok: boolean;
  error?: string;
  value?: {
    email: string;
    message: string;
    topic: string;
    pageUrl?: string;
    context: Record<string, string>;
  };
}

const EMAIL_RE = /^[^@\s]+@[^@\s.]+\.[^@\s]+$/;

/** Escapes HTML special characters so untrusted user input is safe in emails. */
export function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normaliseTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

/**
 * Ranks and filters FAQ entries deterministically against a search query.
 * Returns all entries unchanged when the query is blank.
 */
export function filterFaqItems(items: readonly FaqItem[], query: string): FaqItem[] {
  const clean = query.trim().toLowerCase();
  if (!clean) return [...items];

  const tokens = normaliseTokens(clean);
  if (tokens.length === 0) return [...items];

  const scored: Array<{ item: FaqItem; score: number }> = [];
  for (const item of items) {
    const qLower = item.question.toLowerCase();
    const aLower = item.answer.toLowerCase();
    const kLower = (item.keywords ?? []).join(" ").toLowerCase();

    let score = 0;
    if (qLower.includes(clean)) score += 10;
    if (aLower.includes(clean)) score += 5;
    if (kLower.includes(clean)) score += 8;

    for (const token of tokens) {
      if (qLower.includes(token)) score += 4;
      if (kLower.includes(token)) score += 3;
      if (aLower.includes(token)) score += 1;
    }

    if (score > 0) scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.item);
}

/** Sanitises arbitrary key/value context into bounded plain strings. */
export function sanitiseContext(
  raw: SupportContextMap | undefined,
  maxEntries = 16,
  maxValueLen = 240,
): Record<string, string> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= maxEntries) break;
    if (v === null || v === undefined) continue;
    const key = k.trim().slice(0, 60);
    if (!key) continue;
    const val = String(v).trim().slice(0, maxValueLen);
    if (!val) continue;
    out[key] = val;
    count += 1;
  }
  return out;
}

export function validateSupportInput(
  raw: unknown,
  opts: { maxMessageLength?: number; defaultTopic?: string } = {},
): ValidationResult {
  const maxLen = opts.maxMessageLength ?? 4000;
  const defaultTopic = opts.defaultTopic ?? "Support";

  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "Invalid request payload." };
  }

  const body = raw as Record<string, unknown>;
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const message = typeof body.message === "string" ? body.message.trim() : "";
  const topicRaw = typeof body.topic === "string" ? body.topic.trim() : "";
  const pageUrlRaw = typeof body.pageUrl === "string" ? body.pageUrl.trim() : "";

  if (!email || !EMAIL_RE.test(email) || email.length > 320) {
    return { ok: false, error: "Enter a valid email address so we can reply." };
  }
  if (message.length < 5) {
    return { ok: false, error: "Write a short message (at least 5 characters)." };
  }
  if (message.length > maxLen) {
    return { ok: false, error: `Message is too long (maximum ${maxLen} characters).` };
  }

  let pageUrl: string | undefined;
  if (pageUrlRaw) {
    try {
      const parsed = new URL(pageUrlRaw);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        pageUrl = parsed.toString().slice(0, 500);
      }
    } catch {
      // Ignore malformed pageUrl rather than blocking a real user.
    }
  }

  const context =
    body.context && typeof body.context === "object" && !Array.isArray(body.context)
      ? sanitiseContext(body.context as SupportContextMap)
      : {};

  return {
    ok: true,
    value: {
      email,
      message,
      topic: (topicRaw || defaultTopic).slice(0, 80),
      pageUrl,
      context,
    },
  };
}

export function formatSupportEmailText(msg: SupportMessage): string {
  const lines = [
    `From: ${msg.email}`,
    `Topic: ${msg.topic}`,
    `Received: ${msg.receivedAt}`,
  ];
  if (msg.pageUrl) lines.push(`Page: ${msg.pageUrl}`);
  const ctxEntries = Object.entries(msg.context);
  if (ctxEntries.length > 0) {
    lines.push("", "Context:");
    for (const [k, v] of ctxEntries) {
      lines.push(`  ${k}: ${v}`);
    }
  }
  lines.push("", "Message:", msg.message);
  return lines.join("\n");
}

export function formatSupportEmailHtml(msg: SupportMessage): string {
  const metaRows: string[] = [
    `<tr><td style="padding:4px 12px 4px 0;color:#56606b;">From</td><td style="padding:4px 0;font-weight:600;">${escapeHtml(msg.email)}</td></tr>`,
    `<tr><td style="padding:4px 12px 4px 0;color:#56606b;">Topic</td><td style="padding:4px 0;">${escapeHtml(msg.topic)}</td></tr>`,
  ];
  if (msg.pageUrl) {
    const safeUrl = escapeHtml(msg.pageUrl);
    metaRows.push(
      `<tr><td style="padding:4px 12px 4px 0;color:#56606b;">Page</td><td style="padding:4px 0;"><a href="${safeUrl}" style="color:#1f5fa8;">${safeUrl}</a></td></tr>`,
    );
  }
  for (const [k, v] of Object.entries(msg.context)) {
    metaRows.push(
      `<tr><td style="padding:4px 12px 4px 0;color:#56606b;">${escapeHtml(k)}</td><td style="padding:4px 0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px;">${escapeHtml(v)}</td></tr>`,
    );
  }
  const safeBody = escapeHtml(msg.message).replace(/\r?\n/g, "<br />");
  return `<!doctype html>
<html>
  <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1c2024;background:#f7f6f3;margin:0;padding:24px;">
    <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e3e3dd;border-radius:10px;padding:22px 24px;">
      <table style="border-collapse:collapse;font-size:14px;margin-bottom:16px;">${metaRows.join("")}</table>
      <div style="border-top:1px solid #efeee9;padding-top:16px;font-size:15px;line-height:1.6;">${safeBody}</div>
    </div>
  </body>
</html>`;
}
