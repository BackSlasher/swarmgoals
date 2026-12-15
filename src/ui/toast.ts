// Toasts: short notices stacked over the viewport (crash, Solved!, unknown
// level...). A toast with an `id` replaces any toast with the same id, so a
// caller can update one in place ("Verifying..." -> "Solved!"). Plain DOM.
// Crash and success toasts get a small kicker line above the title in the
// theme's words ("Lights out", "Showtime"); the title keeps the plain words.

import { currentTheme } from "./theme/index";

export interface ToastAction {
  label: string;
  title?: string;
  onClick(): void;
}

export interface ToastOptions {
  /** Same id replaces the existing toast. */
  id?: string;
  kind?: "info" | "success" | "failure" | "crash";
  title: string;
  /** Small line above the title. Default: the theme's kicker for crash and success toasts; null for none. */
  kicker?: string | null;
  body?: string | Node;
  actions?: ToastAction[];
  /** Auto-dismiss after this many ms (default: stays until closed or replaced). */
  timeoutMs?: number;
  /** Show a close button (default true). */
  closable?: boolean;
}

export interface ToastHandle {
  readonly el: HTMLElement;
  close(): void;
}

export class Toasts {
  private readonly byId = new Map<string, ToastHandle>();

  constructor(private readonly root: HTMLElement) {}

  show(o: ToastOptions): ToastHandle {
    if (o.id) this.byId.get(o.id)?.close();
    const el = document.createElement("div");
    el.className = `toast ${o.kind === "crash" ? "crash-toast" : (o.kind ?? "info")}`;
    el.setAttribute("role", o.kind === "crash" || o.kind === "failure" ? "alert" : "status");
    if (o.id) el.dataset.toast = o.id;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handle: ToastHandle = {
      el,
      close: () => {
        if (timer) clearTimeout(timer);
        el.remove();
        if (o.id && this.byId.get(o.id) === handle) this.byId.delete(o.id);
      },
    };
    if (o.closable !== false) {
      const x = Object.assign(document.createElement("button"), { className: "toast-close", textContent: "×", title: "Dismiss" });
      x.setAttribute("aria-label", "Dismiss");
      x.onclick = handle.close;
      el.append(x);
    }
    const words = currentTheme().words;
    const kicker = o.kicker !== undefined ? o.kicker : o.kind === "crash" ? words.crashKicker : o.kind === "success" ? words.solvedKicker : null;
    if (kicker) el.append(Object.assign(document.createElement("div"), { className: "toast-kicker", textContent: kicker }));
    el.append(Object.assign(document.createElement("div"), { className: "toast-title", textContent: o.title }));
    const body = document.createElement("div");
    body.className = "toast-body";
    if (o.body !== undefined) body.append(o.body);
    el.append(body);
    const actions = document.createElement("div");
    actions.className = "toast-actions";
    for (const a of o.actions ?? []) {
      const b = Object.assign(document.createElement("button"), { textContent: a.label, title: a.title ?? "" });
      b.onclick = a.onClick;
      actions.append(b);
    }
    el.append(actions);
    this.root.append(el);
    if (o.id) this.byId.set(o.id, handle);
    if (o.timeoutMs) timer = setTimeout(handle.close, o.timeoutMs);
    return handle;
  }

  close(id: string): void {
    this.byId.get(id)?.close();
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }
}
