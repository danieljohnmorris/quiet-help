"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  filterFaqItems,
  sanitiseContext,
  type FaqItem,
  type SupportContextMap,
} from "./index.js";

export interface QuietHelpProps {
  /** Endpoint URL accepting POST JSON payloads. Default: `/api/support`. */
  endpoint?: string;
  /** Short FAQ items shown with instant search before the message form. */
  faqs?: readonly FaqItem[];
  /** Optional topic chips shown in the message form. */
  topics?: readonly string[];
  /** Trigger button label. Default: `Help`. */
  triggerLabel?: string;
  /** Optional extra CSS class applied to the default trigger button. */
  triggerClassName?: string;
  /** Hide the built-in trigger when controlling the dialog externally. */
  hideTrigger?: boolean;
  /** Custom trigger renderer. */
  renderTrigger?: (props: { open: () => void; isOpen: boolean }) => ReactNode;
  /** Controlled open state. */
  open?: boolean;
  /** Controlled open state callback. */
  onOpenChange?: (open: boolean) => void;
  /** Dialog heading. Default: `Help`. */
  heading?: string;
  /** Optional subtitle beneath the heading. */
  subheading?: string;
  /** Founder or team name used in prompts and confirmation text. */
  founderName?: string;
  /** Plain response-time note. Default: `Replies go straight to your email.` */
  responseTime?: string;
  /** Pre-filled email address for signed-in users. */
  defaultEmail?: string;
  /**
   * Optional function returning key/value context (for example current path or
   * item ID). Shown transparently to the user with an opt-out checkbox.
   */
  getContext?: () => SupportContextMap;
  /** Optional Cloudflare Turnstile site key for anonymous visitors. */
  turnstileSiteKey?: string;
  /** Optional callback fired after a message is sent successfully. */
  onSent?: () => void;
}

interface TurnstileWindow extends Window {
  turnstile?: {
    render(
      el: HTMLElement,
      opts: {
        sitekey: string;
        theme?: "light" | "dark" | "auto";
        callback?: (token: string) => void;
        "expired-callback"?: () => void;
        "error-callback"?: () => void;
      },
    ): string;
    reset(widgetId?: string): void;
    remove(widgetId?: string): void;
  };
}

const STYLE_ID = "quiet-help-styles-v1";

const QUIET_HELP_CSS = `
.qh-trigger {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--qh-trigger-bg, transparent);
  color: var(--qh-trigger-ink, inherit);
  border: 1px solid var(--qh-trigger-border, transparent);
  border-radius: var(--qh-trigger-radius, 6px);
  padding: 5px 9px;
  font: inherit;
  font-size: 13.5px;
  line-height: 1.2;
  cursor: pointer;
  transition: background-color 120ms ease, border-color 120ms ease, color 120ms ease;
}
.qh-trigger:hover {
  background: var(--qh-trigger-hover-bg, rgba(0, 0, 0, 0.05));
}
.qh-trigger:focus-visible {
  outline: 2px solid var(--qh-accent, #1f5fa8);
  outline-offset: 2px;
}

.qh-backdrop {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--qh-backdrop, rgba(20, 24, 30, 0.42));
  font-family: var(--qh-font, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  color: var(--qh-ink, #1c2024);
}

.qh-dialog {
  width: 100%;
  max-width: 520px;
  max-height: min(86vh, 680px);
  display: flex;
  flex-direction: column;
  background: var(--qh-bg, #ffffff);
  color: var(--qh-ink, #1c2024);
  border: 1px solid var(--qh-border, #e2e1da);
  border-radius: var(--qh-radius, 12px);
  box-shadow: 0 20px 56px rgba(15, 20, 28, 0.18);
  overflow: hidden;
  text-align: left;
}

.qh-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 20px 14px;
  border-bottom: 1px solid var(--qh-border, #ecebe5);
}

.qh-title {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: -0.01em;
}

.qh-sub {
  margin: 4px 0 0;
  font-size: 13.5px;
  line-height: 1.45;
  color: var(--qh-muted, #5d6670);
}

.qh-close {
  appearance: none;
  background: transparent;
  border: 1px solid transparent;
  color: var(--qh-muted, #5d6670);
  width: 30px;
  height: 30px;
  border-radius: 7px;
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.qh-close:hover {
  background: var(--qh-surface, #f5f4ef);
  color: var(--qh-ink, #1c2024);
}
.qh-close:focus-visible {
  outline: 2px solid var(--qh-accent, #1f5fa8);
  outline-offset: 1px;
}

.qh-tabs {
  display: flex;
  gap: 4px;
  padding: 10px 20px 0;
  border-bottom: 1px solid var(--qh-border, #ecebe5);
}

.qh-tab {
  appearance: none;
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  padding: 8px 2px 10px;
  margin-right: 16px;
  font: inherit;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--qh-muted, #5d6670);
  cursor: pointer;
}
.qh-tab[aria-selected="true"] {
  color: var(--qh-ink, #1c2024);
  border-bottom-color: var(--qh-accent, #1f5fa8);
}

.qh-body {
  padding: 16px 20px 20px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.qh-input,
.qh-textarea {
  width: 100%;
  box-sizing: border-box;
  font: inherit;
  font-size: 14px;
  line-height: 1.45;
  color: var(--qh-ink, #1c2024);
  background: var(--qh-surface, #faf9f6);
  border: 1px solid var(--qh-border, #dcdad2);
  border-radius: 8px;
  padding: 9px 11px;
}
.qh-input:focus,
.qh-textarea:focus {
  outline: none;
  border-color: var(--qh-accent, #1f5fa8);
  background: var(--qh-bg, #ffffff);
}
.qh-textarea {
  resize: vertical;
  min-height: 96px;
}

.qh-faq-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.qh-faq-item {
  border: 1px solid var(--qh-border, #e8e7e0);
  border-radius: 8px;
  background: var(--qh-bg, #ffffff);
  overflow: hidden;
}

.qh-faq-btn {
  appearance: none;
  width: 100%;
  text-align: left;
  background: transparent;
  border: none;
  padding: 11px 13px;
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  color: var(--qh-ink, #1c2024);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  cursor: pointer;
}
.qh-faq-btn:hover {
  background: var(--qh-surface, #f7f6f2);
}

.qh-faq-answer {
  padding: 0 13px 12px;
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--qh-muted, #4f5862);
}
.qh-faq-link {
  display: inline-block;
  margin-top: 6px;
  color: var(--qh-accent, #1f5fa8);
  text-decoration: none;
  font-weight: 500;
}
.qh-faq-link:hover {
  text-decoration: underline;
}

.qh-faq-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-top: 8px;
  border-top: 1px solid var(--qh-border, #ecebe5);
  font-size: 13.5px;
  color: var(--qh-muted, #5d6670);
}

.qh-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.qh-label {
  font-size: 13px;
  font-weight: 500;
  color: var(--qh-ink, #1c2024);
}

.qh-topics {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.qh-topic {
  appearance: none;
  border: 1px solid var(--qh-border, #dcdad2);
  background: var(--qh-surface, #faf9f6);
  color: var(--qh-ink, #1c2024);
  border-radius: 999px;
  padding: 5px 11px;
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}
.qh-topic[aria-pressed="true"] {
  background: var(--qh-accent, #1f5fa8);
  border-color: var(--qh-accent, #1f5fa8);
  color: var(--qh-accent-ink, #ffffff);
}

.qh-context-box {
  border: 1px solid var(--qh-border, #e8e7e0);
  border-radius: 8px;
  padding: 9px 11px;
  background: var(--qh-surface, #faf9f6);
  font-size: 12.5px;
  color: var(--qh-muted, #5d6670);
}
.qh-context-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.qh-context-label {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  cursor: pointer;
  color: var(--qh-ink, #1c2024);
}
.qh-context-toggle {
  appearance: none;
  background: none;
  border: none;
  padding: 0;
  color: var(--qh-accent, #1f5fa8);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}
.qh-context-list {
  margin: 8px 0 0;
  padding: 8px 0 0;
  border-top: 1px solid var(--qh-border, #e8e7e0);
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 10px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
}
.qh-context-list dt {
  color: var(--qh-muted, #5d6670);
}
.qh-context-list dd {
  margin: 0;
  color: var(--qh-ink, #1c2024);
  word-break: break-all;
}

.qh-error {
  margin: 0;
  padding: 9px 11px;
  border-radius: 8px;
  background: #fdf2f2;
  border: 1px solid #f5c2c2;
  color: #9b1c1c;
  font-size: 13px;
}

.qh-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 2px;
}

.qh-note {
  margin: 0;
  font-size: 12.5px;
  color: var(--qh-muted, #5d6670);
}

.qh-btn {
  appearance: none;
  border: 1px solid var(--qh-accent, #1f5fa8);
  background: var(--qh-accent, #1f5fa8);
  color: var(--qh-accent-ink, #ffffff);
  border-radius: 8px;
  padding: 9px 15px;
  font: inherit;
  font-size: 13.5px;
  font-weight: 500;
  cursor: pointer;
}
.qh-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.qh-btn-secondary {
  background: transparent;
  color: var(--qh-ink, #1c2024);
  border-color: var(--qh-border, #d8d6ce);
}
.qh-btn-secondary:hover {
  background: var(--qh-surface, #f5f4ef);
}

.qh-sent {
  padding: 10px 0 4px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.qh-sent h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
}
.qh-sent p {
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--qh-muted, #4f5862);
}

.qh-hp {
  position: absolute;
  left: -9999px;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
`;

function ensureStyles(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = QUIET_HELP_CSS;
  document.head.appendChild(style);
}

let turnstileScriptPromise: Promise<void> | null = null;

function loadTurnstileScript(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if ((window as TurnstileWindow).turnstile) return Promise.resolve();
  if (turnstileScriptPromise) return turnstileScriptPromise;

  turnstileScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-quiet-help-turnstile="1"]',
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Turnstile script failed")), {
        once: true,
      });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.dataset.quietHelpTurnstile = "1";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Turnstile script failed"));
    document.head.appendChild(script);
  });

  return turnstileScriptPromise;
}

export function QuietHelp({
  endpoint = "/api/support",
  faqs = [],
  topics = [],
  triggerLabel = "Help",
  triggerClassName,
  hideTrigger = false,
  renderTrigger,
  open: controlledOpen,
  onOpenChange,
  heading = "Help",
  subheading,
  founderName,
  responseTime = "Replies go straight to your email.",
  defaultEmail = "",
  getContext,
  turnstileSiteKey,
  onSent,
}: QuietHelpProps) {
  const titleId = useId();
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isOpen = controlledOpen ?? uncontrolledOpen;

  const hasFaqs = faqs.length > 0;
  const [view, setView] = useState<"faq" | "contact">(hasFaqs ? "faq" : "contact");
  const [query, setQuery] = useState("");
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  const [topic, setTopic] = useState(topics[0] ?? "Support");
  const [email, setEmail] = useState(defaultEmail);
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState("");
  const [includeContext, setIncludeContext] = useState(true);
  const [showContextDetails, setShowContextDetails] = useState(false);
  const [contextSnapshot, setContextSnapshot] = useState<Record<string, string>>({});

  const [turnstileToken, setTurnstileToken] = useState("");
  const turnstileHostRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setOpen = useCallback(
    (next: boolean) => {
      if (controlledOpen === undefined) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange],
  );

  useEffect(() => {
    ensureStyles();
  }, []);

  useEffect(() => {
    if (defaultEmail && !email) setEmail(defaultEmail);
  }, [defaultEmail, email]);

  useEffect(() => {
    if (!isOpen) return;
    setSent(false);
    setError(null);
    setView(hasFaqs ? "faq" : "contact");
    if (getContext) {
      try {
        setContextSnapshot(sanitiseContext(getContext()));
      } catch {
        setContextSnapshot({});
      }
    } else {
      setContextSnapshot({});
    }
  }, [isOpen, hasFaqs, getContext]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, setOpen]);

  useEffect(() => {
    if (!isOpen || view !== "contact" || !turnstileSiteKey || sent) return;
    let cancelled = false;

    void loadTurnstileScript()
      .then(() => {
        if (cancelled) return;
        const host = turnstileHostRef.current;
        const api = (window as TurnstileWindow).turnstile;
        if (!host || !api) return;
        host.innerHTML = "";
        turnstileWidgetIdRef.current = api.render(host, {
          sitekey: turnstileSiteKey,
          theme: "light",
          callback: (token) => setTurnstileToken(token),
          "expired-callback": () => setTurnstileToken(""),
          "error-callback": () => setTurnstileToken(""),
        });
      })
      .catch(() => {
        if (!cancelled) setTurnstileToken("");
      });

    return () => {
      cancelled = true;
      const api = (window as TurnstileWindow).turnstile;
      if (api && turnstileWidgetIdRef.current) {
        try {
          api.remove(turnstileWidgetIdRef.current);
        } catch {
          // Ignore teardown errors when widget has already been detached.
        }
      }
      turnstileWidgetIdRef.current = null;
      setTurnstileToken("");
    };
  }, [isOpen, view, turnstileSiteKey, sent]);

  const filteredFaqs = useMemo(() => filterFaqItems(faqs, query), [faqs, query]);
  const contextEntries = useMemo(() => Object.entries(contextSnapshot), [contextSnapshot]);

  const contactLabel = founderName ? `Write to ${founderName}` : "Send a message";
  const resolvedSubheading =
    subheading ??
    (hasFaqs
      ? founderName
        ? `Search quick answers or write to ${founderName} directly.`
        : "Search quick answers or send us a message."
      : responseTime);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    if (turnstileSiteKey && !turnstileToken) {
      setError("Please complete the verification check first.");
      return;
    }

    setSending(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email,
          message,
          topic: topics.length > 0 ? topic : undefined,
          pageUrl: typeof window !== "undefined" ? window.location.href : undefined,
          context: includeContext ? contextSnapshot : undefined,
          website,
          turnstileToken: turnstileSiteKey ? turnstileToken : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setError(data.error ?? "Could not send your message. Please try again.");
        const api = (window as TurnstileWindow).turnstile;
        if (api && turnstileWidgetIdRef.current) {
          api.reset(turnstileWidgetIdRef.current);
          setTurnstileToken("");
        }
        return;
      }

      setSent(true);
      setMessage("");
      onSent?.();
    } catch {
      setError("Network error while sending your message. Please try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      {!hideTrigger &&
        (renderTrigger ? (
          renderTrigger({ open: () => setOpen(true), isOpen })
        ) : (
          <button
            type="button"
            className={triggerClassName ? `qh-trigger ${triggerClassName}` : "qh-trigger"}
            onClick={() => setOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={isOpen}
          >
            {triggerLabel}
          </button>
        ))}

      {isOpen && (
        <div
          className="qh-backdrop"
          role="presentation"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setOpen(false);
          }}
        >
          <div
            className="qh-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
          >
            <div className="qh-header">
              <div>
                <h2 id={titleId} className="qh-title">
                  {heading}
                </h2>
                <p className="qh-sub">{resolvedSubheading}</p>
              </div>
              <button
                type="button"
                className="qh-close"
                aria-label="Close help"
                onClick={() => setOpen(false)}
              >
                &times;
              </button>
            </div>

            {hasFaqs && !sent && (
              <div className="qh-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  className="qh-tab"
                  aria-selected={view === "faq"}
                  onClick={() => setView("faq")}
                >
                  Quick answers
                </button>
                <button
                  type="button"
                  role="tab"
                  className="qh-tab"
                  aria-selected={view === "contact"}
                  onClick={() => setView("contact")}
                >
                  {contactLabel}
                </button>
              </div>
            )}

            <div className="qh-body">
              {sent ? (
                <div className="qh-sent">
                  <h3>Message sent</h3>
                  <p>
                    {founderName
                      ? `Your note has been sent to ${founderName}.`
                      : "Your note has been received."}{" "}
                    {responseTime}
                  </p>
                  <div className="qh-actions">
                    <span />
                    <button
                      type="button"
                      className="qh-btn"
                      onClick={() => setOpen(false)}
                    >
                      Done
                    </button>
                  </div>
                </div>
              ) : view === "faq" && hasFaqs ? (
                <>
                  <input
                    type="search"
                    className="qh-input"
                    placeholder="Search common questions..."
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setOpenFaqIdx(0);
                    }}
                    autoFocus
                  />

                  {filteredFaqs.length > 0 ? (
                    <div className="qh-faq-list">
                      {filteredFaqs.map((item, idx) => {
                        const expanded = openFaqIdx === idx;
                        return (
                          <div key={item.id ?? item.question} className="qh-faq-item">
                            <button
                              type="button"
                              className="qh-faq-btn"
                              aria-expanded={expanded}
                              onClick={() => setOpenFaqIdx(expanded ? null : idx)}
                            >
                              <span>{item.question}</span>
                              <span aria-hidden="true">{expanded ? "−" : "+"}</span>
                            </button>
                            {expanded && (
                              <div className="qh-faq-answer">
                                <div>{item.answer}</div>
                                {item.href && (
                                  <a
                                    href={item.href}
                                    className="qh-faq-link"
                                    onClick={() => setOpen(false)}
                                  >
                                    {item.linkLabel ?? "Learn more"}
                                  </a>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="qh-note">No matching answer for &ldquo;{query}&rdquo;.</p>
                  )}

                  <div className="qh-faq-footer">
                    <span>Still need help?</span>
                    <button
                      type="button"
                      className="qh-btn qh-btn-secondary"
                      onClick={() => setView("contact")}
                    >
                      {contactLabel}
                    </button>
                  </div>
                </>
              ) : (
                <form
                  onSubmit={(e) => void handleSubmit(e)}
                  style={{ display: "flex", flexDirection: "column", gap: "12px" }}
                >
                  {topics.length > 0 && (
                    <div className="qh-field">
                      <span className="qh-label">Topic</span>
                      <div className="qh-topics">
                        {topics.map((item) => (
                          <button
                            key={item}
                            type="button"
                            className="qh-topic"
                            aria-pressed={topic === item}
                            onClick={() => setTopic(item)}
                          >
                            {item}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="qh-field">
                    <label className="qh-label" htmlFor={`${titleId}-email`}>
                      Your email
                    </label>
                    <input
                      id={`${titleId}-email`}
                      type="email"
                      required
                      className="qh-input"
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      autoFocus={!defaultEmail}
                    />
                  </div>

                  <div className="qh-field">
                    <label className="qh-label" htmlFor={`${titleId}-msg`}>
                      Message
                    </label>
                    <textarea
                      id={`${titleId}-msg`}
                      required
                      minLength={5}
                      maxLength={4000}
                      className="qh-textarea"
                      placeholder="Tell us what you are trying to do or what went wrong."
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      autoFocus={Boolean(defaultEmail)}
                    />
                  </div>

                  <input
                    type="text"
                    name="website"
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden="true"
                    className="qh-hp"
                    value={website}
                    onChange={(e) => setWebsite(e.target.value)}
                  />

                  {contextEntries.length > 0 && (
                    <div className="qh-context-box">
                      <div className="qh-context-row">
                        <label className="qh-context-label">
                          <input
                            type="checkbox"
                            checked={includeContext}
                            onChange={(e) => setIncludeContext(e.target.checked)}
                          />
                          <span>
                            Include page details ({contextEntries.length}{" "}
                            {contextEntries.length === 1 ? "field" : "fields"})
                          </span>
                        </label>
                        <button
                          type="button"
                          className="qh-context-toggle"
                          onClick={() => setShowContextDetails((v) => !v)}
                        >
                          {showContextDetails ? "Hide" : "View"}
                        </button>
                      </div>
                      {showContextDetails && (
                        <dl className="qh-context-list">
                          {contextEntries.map(([k, v]) => (
                            <div key={k} style={{ display: "contents" }}>
                              <dt>{k}</dt>
                              <dd>{v}</dd>
                            </div>
                          ))}
                        </dl>
                      )}
                    </div>
                  )}

                  {turnstileSiteKey && <div ref={turnstileHostRef} />}

                  {error && (
                    <p className="qh-error" role="alert">
                      {error}
                    </p>
                  )}

                  <div className="qh-actions">
                    <p className="qh-note">{responseTime}</p>
                    <button type="submit" className="qh-btn" disabled={sending}>
                      {sending ? "Sending..." : "Send message"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
