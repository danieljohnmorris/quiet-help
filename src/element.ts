import { filterFaqItems, type FaqItem } from "./index.js";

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

let turnstilePromise: Promise<void> | null = null;

function loadTurnstile(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  if ((window as TurnstileWindow).turnstile) return Promise.resolve();
  if (turnstilePromise) return turnstilePromise;
  turnstilePromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-quiet-help-turnstile="1"]',
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Turnstile failed")), {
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
    script.onerror = () => reject(new Error("Turnstile failed"));
    document.head.appendChild(script);
  });
  return turnstilePromise;
}

const SHADOW_CSS = `
:host {
  display: inline-block;
  font-family: var(--qh-font, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
}
.trigger {
  appearance: none;
  background: var(--qh-trigger-bg, transparent);
  color: var(--qh-trigger-ink, inherit);
  border: 1px solid var(--qh-trigger-border, transparent);
  border-radius: var(--qh-trigger-radius, 6px);
  padding: 5px 9px;
  font: inherit;
  font-size: 13.5px;
  cursor: pointer;
}
.trigger:hover {
  background: var(--qh-trigger-hover-bg, rgba(0, 0, 0, 0.05));
}
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--qh-backdrop, rgba(20, 24, 30, 0.42));
  color: var(--qh-ink, #1c2024);
}
.backdrop[hidden] {
  display: none;
}
.dialog {
  width: 100%;
  max-width: 520px;
  max-height: min(86vh, 680px);
  display: flex;
  flex-direction: column;
  background: var(--qh-bg, #ffffff);
  border: 1px solid var(--qh-border, #e2e1da);
  border-radius: var(--qh-radius, 12px);
  box-shadow: 0 20px 56px rgba(15, 20, 28, 0.18);
  overflow: hidden;
  text-align: left;
}
.header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 20px 14px;
  border-bottom: 1px solid var(--qh-border, #ecebe5);
}
.title {
  margin: 0;
  font-size: 17px;
  font-weight: 600;
  line-height: 1.3;
}
.sub {
  margin: 4px 0 0;
  font-size: 13.5px;
  line-height: 1.45;
  color: var(--qh-muted, #5d6670);
}
.close {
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
}
.close:hover {
  background: var(--qh-surface, #f5f4ef);
  color: var(--qh-ink, #1c2024);
}
.tabs {
  display: flex;
  gap: 16px;
  padding: 10px 20px 0;
  border-bottom: 1px solid var(--qh-border, #ecebe5);
}
.tab {
  appearance: none;
  background: transparent;
  border: none;
  border-bottom: 2px solid transparent;
  padding: 8px 2px 10px;
  font: inherit;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--qh-muted, #5d6670);
  cursor: pointer;
}
.tab[aria-selected="true"] {
  color: var(--qh-ink, #1c2024);
  border-bottom-color: var(--qh-accent, #1f5fa8);
}
.body {
  padding: 16px 20px 20px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.input,
.textarea {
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
.input:focus,
.textarea:focus {
  outline: none;
  border-color: var(--qh-accent, #1f5fa8);
  background: var(--qh-bg, #ffffff);
}
.textarea {
  resize: vertical;
  min-height: 96px;
}
.faq-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.faq-item {
  border: 1px solid var(--qh-border, #e8e7e0);
  border-radius: 8px;
  overflow: hidden;
}
.faq-btn {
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
.faq-btn:hover {
  background: var(--qh-surface, #f7f6f2);
}
.faq-answer {
  padding: 0 13px 12px;
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--qh-muted, #4f5862);
}
.faq-link {
  display: inline-block;
  margin-top: 6px;
  color: var(--qh-accent, #1f5fa8);
  text-decoration: none;
  font-weight: 500;
}
.faq-link:hover {
  text-decoration: underline;
}
.faq-footer,
.actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.faq-footer {
  padding-top: 8px;
  border-top: 1px solid var(--qh-border, #ecebe5);
  font-size: 13.5px;
  color: var(--qh-muted, #5d6670);
}
.field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.label {
  font-size: 13px;
  font-weight: 500;
}
.topics {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.topic {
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
.topic[aria-pressed="true"] {
  background: var(--qh-accent, #1f5fa8);
  border-color: var(--qh-accent, #1f5fa8);
  color: var(--qh-accent-ink, #ffffff);
}
.btn {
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
.btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}
.btn-secondary {
  background: transparent;
  color: var(--qh-ink, #1c2024);
  border-color: var(--qh-border, #d8d6ce);
}
.btn-secondary:hover {
  background: var(--qh-surface, #f5f4ef);
}
.note {
  margin: 0;
  font-size: 12.5px;
  color: var(--qh-muted, #5d6670);
}
.error {
  margin: 0;
  padding: 9px 11px;
  border-radius: 8px;
  background: #fdf2f2;
  border: 1px solid #f5c2c2;
  color: #9b1c1c;
  font-size: 13px;
}
.sent h3 {
  margin: 0 0 8px;
  font-size: 16px;
  font-weight: 600;
}
.sent p {
  margin: 0 0 14px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--qh-muted, #4f5862);
}
.hp {
  position: absolute;
  left: -9999px;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
`;

const BaseHTMLElement: typeof HTMLElement =
  typeof HTMLElement !== "undefined"
    ? HTMLElement
    : (class {} as unknown as typeof HTMLElement);

/**
 * Framework-free `<quiet-help>` Web Component for Astro, static HTML, and
 * non-React sites. Uses Shadow DOM for styles and a slotted Light DOM host
 * for optional Cloudflare Turnstile rendering.
 */
export class QuietHelpElement extends BaseHTMLElement {
  private root: ShadowRoot | null = null;
  private isOpen = false;
  private view: "faq" | "contact" = "faq";
  private query = "";
  private openFaqIdx: number | null = 0;
  private selectedTopic = "";
  private emailValue = "";
  private messageValue = "";
  private sent = false;
  private sending = false;
  private errorMessage: string | null = null;

  private turnstileSlotEl: HTMLDivElement | null = null;
  private turnstileWidgetId: string | null = null;
  private turnstileToken = "";

  private onDocClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    const opener = target?.closest?.("[data-quiet-help-open]");
    if (!opener) return;
    e.preventDefault();
    this.open();
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && this.isOpen) this.close();
  };

  connectedCallback(): void {
    if (!this.root) {
      this.root = this.attachShadow({ mode: "open" });
    }
    const topics = this.getTopics();
    this.selectedTopic = topics[0] ?? "Support";
    this.emailValue = this.getAttribute("default-email") ?? "";
    this.view = this.getFaqs().length > 0 ? "faq" : "contact";

    document.addEventListener("click", this.onDocClick);
    window.addEventListener("keydown", this.onKeyDown);
    this.render();
  }

  disconnectedCallback(): void {
    document.removeEventListener("click", this.onDocClick);
    window.removeEventListener("keydown", this.onKeyDown);
    this.teardownTurnstile();
  }

  open(): void {
    this.isOpen = true;
    this.sent = false;
    this.errorMessage = null;
    this.view = this.getFaqs().length > 0 ? "faq" : "contact";
    this.render();
    if (this.view === "contact") {
      void this.mountTurnstile();
    }
  }

  close(): void {
    this.isOpen = false;
    this.teardownTurnstile();
    this.render();
  }

  private getFaqs(): FaqItem[] {
    const raw = this.getAttribute("faqs");
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as FaqItem[]) : [];
    } catch {
      return [];
    }
  }

  private getTopics(): string[] {
    const raw = this.getAttribute("topics");
    if (!raw) return [];
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  private ensureTurnstileSlot(): HTMLDivElement {
    if (this.turnstileSlotEl && this.turnstileSlotEl.isConnected) {
      return this.turnstileSlotEl;
    }
    const host = document.createElement("div");
    host.slot = "turnstile";
    this.appendChild(host);
    this.turnstileSlotEl = host;
    return host;
  }

  private teardownTurnstile(): void {
    const api = (window as TurnstileWindow).turnstile;
    if (api && this.turnstileWidgetId) {
      try {
        api.remove(this.turnstileWidgetId);
      } catch {
        // Ignore teardown races.
      }
    }
    this.turnstileWidgetId = null;
    this.turnstileToken = "";
    if (this.turnstileSlotEl) {
      this.turnstileSlotEl.innerHTML = "";
    }
  }

  private async mountTurnstile(): Promise<void> {
    const siteKey = this.getAttribute("turnstile-site-key")?.trim();
    if (!siteKey || !this.isOpen || this.view !== "contact" || this.sent) return;
    this.teardownTurnstile();
    try {
      await loadTurnstile();
    } catch {
      return;
    }
    if (!this.isOpen || this.view !== "contact" || this.sent) return;
    const api = (window as TurnstileWindow).turnstile;
    if (!api) return;
    const slotHost = this.ensureTurnstileSlot();
    this.turnstileWidgetId = api.render(slotHost, {
      sitekey: siteKey,
      theme: "light",
      callback: (token) => {
        this.turnstileToken = token;
      },
      "expired-callback": () => {
        this.turnstileToken = "";
      },
      "error-callback": () => {
        this.turnstileToken = "";
      },
    });
  }

  private async submitForm(hpValue: string): Promise<void> {
    const endpoint = this.getAttribute("endpoint") ?? "/api/support";
    const siteKey = this.getAttribute("turnstile-site-key")?.trim();
    const topics = this.getTopics();

    this.errorMessage = null;
    if (siteKey && !this.turnstileToken) {
      this.errorMessage = "Please complete the verification check first.";
      this.render();
      return;
    }

    this.sending = true;
    this.render();

    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          email: this.emailValue,
          message: this.messageValue,
          topic: topics.length > 0 ? this.selectedTopic : undefined,
          pageUrl: window.location.href,
          website: hpValue,
          turnstileToken: siteKey ? this.turnstileToken : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        this.errorMessage =
          data.error ?? "Could not send your message. Please try again.";
        this.sending = false;
        const api = (window as TurnstileWindow).turnstile;
        if (api && this.turnstileWidgetId) {
          api.reset(this.turnstileWidgetId);
          this.turnstileToken = "";
        }
        this.render();
        return;
      }

      this.sending = false;
      this.sent = true;
      this.messageValue = "";
      this.teardownTurnstile();
      this.dispatchEvent(new CustomEvent("quiet-help:sent", { bubbles: true }));
      this.render();
    } catch {
      this.sending = false;
      this.errorMessage = "Network error while sending your message. Please try again.";
      this.render();
    }
  }

  private render(): void {
    const root = this.root;
    if (!root) return;

    const faqs = this.getFaqs();
    const topics = this.getTopics();
    const hasFaqs = faqs.length > 0;
    const hideTrigger = this.hasAttribute("hide-trigger");
    const triggerLabel = this.getAttribute("trigger-label") ?? "Help";
    const heading = this.getAttribute("heading") ?? "Help";
    const founderName = this.getAttribute("founder-name") ?? "";
    const responseTime =
      this.getAttribute("response-time") ?? "Replies go straight to your email.";
    const subheading =
      this.getAttribute("subheading") ??
      (hasFaqs
        ? founderName
          ? `Search quick answers or write to ${founderName} directly.`
          : "Search quick answers or send a message."
        : responseTime);
    const contactLabel = founderName ? `Write to ${founderName}` : "Send a message";

    root.innerHTML = "";
    const style = document.createElement("style");
    style.textContent = SHADOW_CSS;
    root.appendChild(style);

    if (!hideTrigger) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "trigger";
      btn.textContent = triggerLabel;
      btn.setAttribute("aria-haspopup", "dialog");
      btn.setAttribute("aria-expanded", String(this.isOpen));
      btn.addEventListener("click", () => this.open());
      root.appendChild(btn);
    }

    if (!this.isOpen) return;

    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    backdrop.addEventListener("mousedown", (e) => {
      if (e.target === backdrop) this.close();
    });

    const dialog = document.createElement("div");
    dialog.className = "dialog";
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", heading);

    const header = document.createElement("div");
    header.className = "header";
    const titleWrap = document.createElement("div");
    const h2 = document.createElement("h2");
    h2.className = "title";
    h2.textContent = heading;
    const sub = document.createElement("p");
    sub.className = "sub";
    sub.textContent = subheading;
    titleWrap.append(h2, sub);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "close";
    closeBtn.setAttribute("aria-label", "Close help");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => this.close());
    header.append(titleWrap, closeBtn);
    dialog.appendChild(header);

    if (hasFaqs && !this.sent) {
      const tabs = document.createElement("div");
      tabs.className = "tabs";
      tabs.setAttribute("role", "tablist");

      const faqTab = document.createElement("button");
      faqTab.type = "button";
      faqTab.className = "tab";
      faqTab.setAttribute("role", "tab");
      faqTab.setAttribute("aria-selected", String(this.view === "faq"));
      faqTab.textContent = "Quick answers";
      faqTab.addEventListener("click", () => {
        this.view = "faq";
        this.teardownTurnstile();
        this.render();
      });

      const contactTab = document.createElement("button");
      contactTab.type = "button";
      contactTab.className = "tab";
      contactTab.setAttribute("role", "tab");
      contactTab.setAttribute("aria-selected", String(this.view === "contact"));
      contactTab.textContent = contactLabel;
      contactTab.addEventListener("click", () => {
        this.view = "contact";
        this.render();
        void this.mountTurnstile();
      });

      tabs.append(faqTab, contactTab);
      dialog.appendChild(tabs);
    }

    const body = document.createElement("div");
    body.className = "body";

    if (this.sent) {
      const sentBox = document.createElement("div");
      sentBox.className = "sent";
      const h3 = document.createElement("h3");
      h3.textContent = "Message sent";
      const p = document.createElement("p");
      p.textContent = `${founderName ? `Your note has been sent to ${founderName}.` : "Your note has been received."} ${responseTime}`;
      const actions = document.createElement("div");
      actions.className = "actions";
      const spacer = document.createElement("span");
      const done = document.createElement("button");
      done.type = "button";
      done.className = "btn";
      done.textContent = "Done";
      done.addEventListener("click", () => this.close());
      actions.append(spacer, done);
      sentBox.append(h3, p, actions);
      body.appendChild(sentBox);
    } else if (this.view === "faq" && hasFaqs) {
      const search = document.createElement("input");
      search.type = "search";
      search.className = "input";
      search.placeholder = "Search common questions...";
      search.value = this.query;
      search.addEventListener("input", () => {
        this.query = search.value;
        this.openFaqIdx = 0;
        this.render();
        const nextInput = this.root?.querySelector<HTMLInputElement>('input[type="search"]');
        nextInput?.focus();
        nextInput?.setSelectionRange(this.query.length, this.query.length);
      });
      body.appendChild(search);

      const matches = filterFaqItems(faqs, this.query);
      if (matches.length > 0) {
        const list = document.createElement("div");
        list.className = "faq-list";
        matches.forEach((item, idx) => {
          const card = document.createElement("div");
          card.className = "faq-item";
          const expanded = this.openFaqIdx === idx;
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "faq-btn";
          btn.setAttribute("aria-expanded", String(expanded));
          const qSpan = document.createElement("span");
          qSpan.textContent = item.question;
          const icon = document.createElement("span");
          icon.setAttribute("aria-hidden", "true");
          icon.textContent = expanded ? "−" : "+";
          btn.append(qSpan, icon);
          btn.addEventListener("click", () => {
            this.openFaqIdx = expanded ? null : idx;
            this.render();
          });
          card.appendChild(btn);

          if (expanded) {
            const ans = document.createElement("div");
            ans.className = "faq-answer";
            const text = document.createElement("div");
            text.textContent = item.answer;
            ans.appendChild(text);
            if (item.href) {
              const link = document.createElement("a");
              link.className = "faq-link";
              link.href = item.href;
              link.textContent = item.linkLabel ?? "Learn more";
              ans.appendChild(link);
            }
            card.appendChild(ans);
          }
          list.appendChild(card);
        });
        body.appendChild(list);
      } else {
        const empty = document.createElement("p");
        empty.className = "note";
        empty.textContent = `No matching answer for "${this.query}".`;
        body.appendChild(empty);
      }

      const footer = document.createElement("div");
      footer.className = "faq-footer";
      const label = document.createElement("span");
      label.textContent = "Still need help?";
      const goContact = document.createElement("button");
      goContact.type = "button";
      goContact.className = "btn btn-secondary";
      goContact.textContent = contactLabel;
      goContact.addEventListener("click", () => {
        this.view = "contact";
        this.render();
        void this.mountTurnstile();
      });
      footer.append(label, goContact);
      body.appendChild(footer);
    } else {
      const form = document.createElement("form");
      form.style.display = "flex";
      form.style.flexDirection = "column";
      form.style.gap = "12px";

      if (topics.length > 0) {
        const field = document.createElement("div");
        field.className = "field";
        const lbl = document.createElement("span");
        lbl.className = "label";
        lbl.textContent = "Topic";
        const wrap = document.createElement("div");
        wrap.className = "topics";
        for (const item of topics) {
          const pill = document.createElement("button");
          pill.type = "button";
          pill.className = "topic";
          pill.setAttribute("aria-pressed", String(this.selectedTopic === item));
          pill.textContent = item;
          pill.addEventListener("click", () => {
            this.selectedTopic = item;
            this.render();
          });
          wrap.appendChild(pill);
        }
        field.append(lbl, wrap);
        form.appendChild(field);
      }

      const emailField = document.createElement("div");
      emailField.className = "field";
      const emailLabel = document.createElement("label");
      emailLabel.className = "label";
      emailLabel.textContent = "Your email";
      const emailInput = document.createElement("input");
      emailInput.type = "email";
      emailInput.required = true;
      emailInput.className = "input";
      emailInput.placeholder = "you@example.com";
      emailInput.value = this.emailValue;
      emailInput.addEventListener("input", () => {
        this.emailValue = emailInput.value;
      });
      emailField.append(emailLabel, emailInput);
      form.appendChild(emailField);

      const msgField = document.createElement("div");
      msgField.className = "field";
      const msgLabel = document.createElement("label");
      msgLabel.className = "label";
      msgLabel.textContent = "Message";
      const textarea = document.createElement("textarea");
      textarea.required = true;
      textarea.minLength = 5;
      textarea.maxLength = 4000;
      textarea.className = "textarea";
      textarea.placeholder = "Tell us what you are trying to do or what went wrong.";
      textarea.value = this.messageValue;
      textarea.addEventListener("input", () => {
        this.messageValue = textarea.value;
      });
      msgField.append(msgLabel, textarea);
      form.appendChild(msgField);

      const hp = document.createElement("input");
      hp.type = "text";
      hp.name = "website";
      hp.tabIndex = -1;
      hp.autocomplete = "off";
      hp.setAttribute("aria-hidden", "true");
      hp.className = "hp";
      form.appendChild(hp);

      if (this.getAttribute("turnstile-site-key")) {
        const slot = document.createElement("slot");
        slot.name = "turnstile";
        form.appendChild(slot);
      }

      if (this.errorMessage) {
        const err = document.createElement("p");
        err.className = "error";
        err.setAttribute("role", "alert");
        err.textContent = this.errorMessage;
        form.appendChild(err);
      }

      const actions = document.createElement("div");
      actions.className = "actions";
      const note = document.createElement("p");
      note.className = "note";
      note.textContent = responseTime;
      const submit = document.createElement("button");
      submit.type = "submit";
      submit.className = "btn";
      submit.disabled = this.sending;
      submit.textContent = this.sending ? "Sending..." : "Send message";
      actions.append(note, submit);
      form.appendChild(actions);

      form.addEventListener("submit", (e) => {
        e.preventDefault();
        void this.submitForm(hp.value);
      });

      body.appendChild(form);
    }

    dialog.appendChild(body);
    backdrop.appendChild(dialog);
    root.appendChild(backdrop);
  }
}

export function defineQuietHelp(tagName = "quiet-help"): void {
  if (typeof customElements === "undefined") return;
  if (!customElements.get(tagName)) {
    customElements.define(tagName, QuietHelpElement);
  }
}

if (typeof window !== "undefined" && typeof customElements !== "undefined") {
  defineQuietHelp();
}
