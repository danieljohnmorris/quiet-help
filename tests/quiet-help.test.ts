import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  escapeHtml,
  filterFaqItems,
  formatSupportEmailHtml,
  formatSupportEmailText,
  sanitiseContext,
  validateSupportInput,
  type FaqItem,
  type SupportMessage,
} from "../dist/index.js";
import {
  createMemoryRateLimiter,
  createSupportHandler,
  resendSink,
  verifyTurnstileToken,
  webhookSink,
} from "../dist/next.js";

describe("quiet-help core", () => {
  const faqs: FaqItem[] = [
    {
      question: "How do refunds work?",
      answer: "Ask within 14 days before your first export.",
      keywords: ["billing", "money back", "stripe"],
    },
    {
      question: "Is my data used to train AI models?",
      answer: "No. Your records are private and never used for training.",
      keywords: ["privacy", "gdpr", "delete"],
    },
    {
      question: "How do I export a Word file?",
      answer: "Open your application and pick Export DOCX.",
      keywords: ["word", "docx", "pdf"],
    },
  ];

  it("ranks FAQ matches deterministically and returns all items on blank query", () => {
    assert.equal(filterFaqItems(faqs, "").length, 3);
    const byKeyword = filterFaqItems(faqs, "stripe refund");
    assert.equal(byKeyword[0]?.question, "How do refunds work?");
    const byPrivacy = filterFaqItems(faqs, "gdpr");
    assert.equal(byPrivacy[0]?.question, "Is my data used to train AI models?");
    assert.equal(filterFaqItems(faqs, "xylophone").length, 0);
  });

  it("escapes HTML in email output", () => {
    assert.equal(escapeHtml('<script>"x"&\'y\'</script>'), "&lt;script&gt;&quot;x&quot;&amp;&#39;y&#39;&lt;/script&gt;");
    const msg: SupportMessage = {
      email: "user@example.com",
      topic: "Bug <script>",
      message: "Line 1\n<b>bold</b>",
      pageUrl: "https://example.com/a?x=1&y=2",
      context: { "gen<id>": '"abc"' },
      receivedAt: "2026-12-20T00:00:00.000Z",
    };
    const html = formatSupportEmailHtml(msg);
    assert.ok(!html.includes("<script>"));
    assert.ok(!html.includes("<b>bold</b>"));
    assert.ok(html.includes("&lt;b&gt;bold&lt;/b&gt;"));
    const text = formatSupportEmailText(msg);
    assert.ok(text.includes("From: user@example.com"));
    assert.ok(text.includes("gen<id>: \"abc\""));
  });

  it("validates payloads and sanitises context", () => {
    assert.equal(validateSupportInput({ email: "bad", message: "hello world" }).ok, false);
    assert.equal(validateSupportInput({ email: "a@b.co", message: "hi" }).ok, false);
    const ok = validateSupportInput({
      email: "  Jane@Example.com ",
      message: "  Export button gave an error.  ",
      pageUrl: "javascript:alert(1)",
      context: { path: "/app", empty: "", skip: null, num: 42 },
    });
    assert.equal(ok.ok, true);
    assert.equal(ok.value?.email, "jane@example.com");
    assert.equal(ok.value?.pageUrl, undefined);
    assert.deepEqual(ok.value?.context, { path: "/app", num: "42" });

    const bounded = sanitiseContext({ a: "x".repeat(500) }, 1, 20);
    assert.equal(bounded.a?.length, 20);
  });
});

describe("quiet-help/next handler and sinks", () => {
  it("delivers validated messages and merges server context with precedence", async () => {
    const received: SupportMessage[] = [];
    const { POST } = createSupportHandler({
      sink: {
        async send(msg) {
          received.push(msg);
        },
      },
      rateLimit: false,
      resolveContext: () => ({ plan: "active-pass", spoof: "server-wins" }),
    });

    const req = new Request("https://app.example.com/api/support", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "1.2.3.4" },
      body: JSON.stringify({
        email: "alex@example.com",
        topic: "Bug",
        message: "The PDF margins clipped on page two.",
        pageUrl: "https://app.example.com/workspace",
        context: { spoof: "client-attempt", generationId: "gen_123" },
      }),
    });

    const res = await POST(req);
    assert.equal(res.status, 200);
    assert.equal(received.length, 1);
    assert.equal(received[0]?.email, "alex@example.com");
    assert.equal(received[0]?.context.generationId, "gen_123");
    assert.equal(received[0]?.context.plan, "active-pass");
    assert.equal(received[0]?.context.spoof, "server-wins");
  });

  it("silently accepts honeypot submissions without calling the sink", async () => {
    let called = 0;
    const { POST } = createSupportHandler({
      sink: {
        async send() {
          called += 1;
        },
      },
      rateLimit: false,
    });

    const res = await POST(
      new Request("https://app.example.com/api/support", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "bot@spam.test",
          message: "Buy cheap links now!",
          website: "https://spam.test",
        }),
      }),
    );

    assert.equal(res.status, 200);
    assert.equal(called, 0);
  });

  it("enforces per-IP rate limiting with Retry-After", async () => {
    const limiter = createMemoryRateLimiter({ maxRequests: 2, windowMs: 60_000 });
    const { POST } = createSupportHandler({
      sink: { async send() {} },
      rateLimit: limiter,
    });

    const makeReq = () =>
      new Request("https://app.example.com/api/support", {
        method: "POST",
        headers: { "content-type": "application/json", "cf-connecting-ip": "9.9.9.9" },
        body: JSON.stringify({
          email: "dan@example.com",
          message: "Testing rate limit behaviour.",
        }),
      });

    assert.equal((await POST(makeReq())).status, 200);
    assert.equal((await POST(makeReq())).status, 200);
    const third = await POST(makeReq());
    assert.equal(third.status, 429);
    assert.ok(Number(third.headers.get("retry-after")) >= 1);
  });

  it("enforces CORS allowlist on OPTIONS and POST", async () => {
    const { POST, OPTIONS } = createSupportHandler({
      sink: { async send() {} },
      allowedOrigins: ["https://site.example.com"],
      rateLimit: false,
    });

    const preflight = await OPTIONS(
      new Request("https://app.example.com/api/support", {
        method: "OPTIONS",
        headers: { origin: "https://site.example.com" },
      }),
    );
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "https://site.example.com");

    const blocked = await POST(
      new Request("https://app.example.com/api/support", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example.net",
        },
        body: JSON.stringify({ email: "a@b.co", message: "Hello there friend" }),
      }),
    );
    assert.equal(blocked.status, 403);
  });

  it("verifies Cloudflare Turnstile and supports skipWhen for signed-in users", async () => {
    const failClosed = await verifyTurnstileToken({
      secret: "sec",
      token: "tok",
      fetchImpl: async () => new Response("error", { status: 500 }),
    });
    assert.equal(failClosed.ok, false);

    const wrongHost = await verifyTurnstileToken({
      secret: "sec",
      token: "tok",
      allowedHostnames: ["lightningcv.io"],
      fetchImpl: async () =>
        new Response(JSON.stringify({ success: true, hostname: "other.io" }), { status: 200 }),
    });
    assert.equal(wrongHost.ok, false);

    let sent = 0;
    const { POST } = createSupportHandler({
      sink: {
        async send() {
          sent += 1;
        },
      },
      rateLimit: false,
      resolveContext: (req) =>
        req.headers.get("x-user") ? { user: req.headers.get("x-user")! } : undefined,
      turnstile: {
        secret: "sec",
        allowedHostnames: ["lightningcv.io"],
        skipWhen: (_req, serverCtx) => Boolean(serverCtx.user),
        fetchImpl: async () =>
          new Response(JSON.stringify({ success: true, hostname: "lightningcv.io" }), {
            status: 200,
          }),
      },
    });

    // Anonymous without token -> 403
    const anonMissing = await POST(
      new Request("https://app.example.com/api/support", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "a@b.co", message: "Anonymous message" }),
      }),
    );
    assert.equal(anonMissing.status, 403);

    // Anonymous with valid token -> 200
    const anonValid = await POST(
      new Request("https://app.example.com/api/support", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: "a@b.co",
          message: "Anonymous message with token",
          turnstileToken: "good-token",
        }),
      }),
    );
    assert.equal(anonValid.status, 200);

    // Signed-in user skips Turnstile -> 200
    const authed = await POST(
      new Request("https://app.example.com/api/support", {
        method: "POST",
        headers: { "content-type": "application/json", "x-user": "dan@lightningcv.io" },
        body: JSON.stringify({ email: "dan@lightningcv.io", message: "Signed-in note" }),
      }),
    );
    assert.equal(authed.status, 200);
    assert.equal(sent, 2);
  });

  it("formats Resend and webhook payloads properly", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(JSON.stringify({ id: "re_123" }), { status: 200 });
    };

    const sink = resendSink({
      apiKey: "re_test_key",
      from: "Support <hello@example.com>",
      to: "founder@example.com",
      subjectPrefix: "[Acme] ",
      fetchImpl: mockFetch,
    });

    const sample: SupportMessage = {
      email: "buyer@company.com",
      topic: "Billing",
      message: "Need an invoice PDF for Q4.\nThanks!",
      pageUrl: "https://app.example.com/pricing",
      context: { plan: "pass" },
      receivedAt: "2026-12-20T00:00:00.000Z",
    };

    await sink.send(sample);
    assert.equal(capturedUrl, "https://api.resend.com/emails");
    const parsed = JSON.parse(String(capturedInit?.body));
    assert.equal(parsed.reply_to, "buyer@company.com");
    assert.equal(parsed.subject, "[Acme] [Billing] Need an invoice PDF for Q4.");
    assert.deepEqual(parsed.to, ["founder@example.com"]);

    let webhookBody = "";
    const hook = webhookSink({
      url: "https://hooks.example.com/support",
      fetchImpl: async (_url, init) => {
        webhookBody = String(init?.body ?? "");
        return new Response("ok", { status: 200 });
      },
    });
    await hook.send(sample);
    assert.equal(JSON.parse(webhookBody).email, "buyer@company.com");
  });

  it("preserves the Next.js 'use client' directive in built dist/react.js", () => {
    const reactOut = readFileSync(new URL("../dist/react.js", import.meta.url), "utf8");
    assert.ok(
      reactOut.startsWith('"use client";') || reactOut.startsWith("'use client';"),
      "dist/react.js must start with a 'use client' directive for Next.js App Router",
    );
  });

  it("exposes a default export condition on every subpath for CJS/tsx require(esm)", () => {
    const pkg = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { exports: Record<string, Record<string, string>> };
    for (const subpath of [".", "./next", "./react", "./element"]) {
      const entry = pkg.exports[subpath];
      assert.ok(entry?.import, `${subpath} missing import`);
      assert.equal(entry?.default, entry?.import, `${subpath} should mirror import in default`);
    }
  });
});
