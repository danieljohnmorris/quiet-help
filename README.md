# quiet-help

Calm, zero-dependency help drawer and route handler for Next.js, React, and static sites.

Most solo founders and small teams do not need a floating blue chat bubble, an AI bot pretending to be human, or four self-hosted helpdesk containers. `quiet-help` puts a plain **Help** trigger in your header or footer, opens a keyboard-accessible modal with instant FAQ search, and delivers messages straight to your inbox via Resend with `reply_to` set to the user.

## What you get

- **Zero runtime dependencies.** Built on standard Web APIs and optional React 18/19.
- **No floating chat bubble.** Renders an inline trigger button or binds to any element with `data-quiet-help-open`.
- **Three entry points:**
  - `quiet-help/next`: Next.js App Router `POST` and `OPTIONS` handlers, Resend sink, webhook sink, console sink, per-IP rate limiting, honeypot, CORS allowlist, and optional Cloudflare Turnstile verification.
  - `quiet-help/react`: `"use client"` `<QuietHelp />` modal with instant FAQ search, topic chips, transparent opt-out page context, and optional Turnstile widget.
  - `quiet-help/element`: Framework-free `<quiet-help>` Web Component for Astro, static HTML, or separate marketing sites posting cross-origin to your Next.js API route.

## Install

```bash
npm install quiet-help
```

## 1. Add the Next.js route handler

Create `app/api/support/route.ts`:

```ts
import { createSupportHandler, resendSink, consoleSink } from "quiet-help/next";

const apiKey = process.env.RESEND_API_KEY;

export const { POST, OPTIONS } = createSupportHandler({
  sink: apiKey
    ? resendSink({
        apiKey,
        from: "Support <hello@yourdomain.com>",
        to: "you@yourdomain.com",
        subjectPrefix: "[MyApp] ",
      })
    : consoleSink(),
  allowedOrigins: [
    "https://yourdomain.com",
    "https://app.yourdomain.com",
  ],
  rateLimit: { maxRequests: 5, windowMs: 10 * 60 * 1000 },
});
```

### Add server-side user context and Cloudflare Turnstile

You can enrich every message with authenticated server fields (such as the signed-in user ID or plan) and skip Turnstile for signed-in users while keeping Turnstile active for anonymous visitors:

```ts
import { createSupportHandler, resendSink } from "quiet-help/next";
import { getCurrentUser } from "@/lib/auth";

export const { POST, OPTIONS } = createSupportHandler({
  sink: resendSink({
    apiKey: process.env.RESEND_API_KEY!,
    from: "Support <hello@yourdomain.com>",
    to: "you@yourdomain.com",
  }),
  resolveContext: async () => {
    const user = await getCurrentUser();
    if (!user) return undefined;
    return { signedInUser: user.email, plan: user.plan };
  },
  turnstile: process.env.TURNSTILE_SECRET
    ? {
        secret: process.env.TURNSTILE_SECRET,
        allowedHostnames: ["yourdomain.com", "app.yourdomain.com"],
        skipWhen: (_req, serverContext) => Boolean(serverContext.signedInUser),
      }
    : undefined,
});
```

Server context keys always take precedence over client-supplied context keys with the same name.

## 2. Drop `<QuietHelp />` into your header or footer

```tsx
"use client";

import { usePathname } from "next/navigation";
import { QuietHelp } from "quiet-help/react";

const FAQS = [
  {
    question: "How do refunds work?",
    answer: "Write within 14 days if you have not exported yet and we refund in full.",
    keywords: ["billing", "stripe", "cancel"],
  },
  {
    question: "Is my data used to train AI models?",
    answer: "No. Your documents stay private and are never used to train models.",
    keywords: ["privacy", "gdpr"],
  },
];

export function AppHelp({ email }: { email?: string }) {
  const pathname = usePathname();

  return (
    <QuietHelp
      endpoint="/api/support"
      founderName="Dan"
      defaultEmail={email}
      faqs={FAQS}
      topics={["Bug", "Question", "Billing"]}
      getContext={() => ({ page: pathname })}
      turnstileSiteKey={!email ? process.env.NEXT_PUBLIC_TURNSTILE_KEY : undefined}
    />
  );
}
```

Users can click **View** next to `Include page details` to see every field attached to their note, or uncheck the box to send only their email and message.

## 3. Use on Astro or static HTML sites

Install `quiet-help` in your marketing site and import the Web Component in a client script:

```astro
<button type="button" data-quiet-help-open>Help</button>

<quiet-help
  hide-trigger
  endpoint="https://app.yourdomain.com/api/support"
  founder-name="Dan"
  topics="Question,Early access,Billing"
  turnstile-site-key={import.meta.env.PUBLIC_TURNSTILE_KEY}
  faqs={JSON.stringify(FAQS)}
></quiet-help>

<script>
  import "quiet-help/element";
</script>
```

Any button or link with `data-quiet-help-open` opens the modal. Because the Web Component uses Shadow DOM for styles and a slotted Light DOM host for Cloudflare Turnstile, host CSS never leaks into the modal and Turnstile mounts cleanly.

## Styling with CSS custom properties

Override any token on `:root` or a wrapper element:

| Property | Default | Purpose |
| --- | --- | --- |
| `--qh-bg` | `#ffffff` | Modal background |
| `--qh-surface` | `#faf9f6` | Input and pill surface |
| `--qh-ink` | `#1c2024` | Primary text |
| `--qh-muted` | `#5d6670` | Secondary text |
| `--qh-border` | `#e2e1da` | Hairline borders |
| `--qh-accent` | `#1f5fa8` | Focus ring, active tab, primary button |
| `--qh-accent-ink` | `#ffffff` | Primary button text |
| `--qh-radius` | `12px` | Modal corner radius |
| `--qh-font` | system sans | Font stack |

## Licence

MIT
