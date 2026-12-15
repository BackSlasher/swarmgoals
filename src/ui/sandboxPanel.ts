// Sandbox mode's list panel: premade worlds and the player's own sandboxes
// (save as new, rename, duplicate, delete). Inline forms instead of
// prompt()/confirm(). Plain DOM; main.ts owns loading and routing.

import type { Premade } from "../sandbox/premades";
import type { SandboxStore, UserSandbox } from "../sandbox/store";

export type SandboxSelection = { kind: "premade"; id: string } | { kind: "mine"; id: string };

export interface SandboxPanelHooks {
  onSelect(sel: SandboxSelection): void;
  /** Save the current world and code under `name`; returns the new entry. */
  onSaveAs(name: string): UserSandbox | null;
  /** The active user sandbox was deleted. */
  onDeleted(id: string): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}

export class SandboxPanel {
  private active: SandboxSelection | null = null;
  /** Inline form open: "save", or "rename"/"delete" for a user sandbox id. */
  private form: { kind: "save" } | { kind: "rename" | "delete"; id: string } | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly premades: readonly Premade[],
    private readonly store: SandboxStore,
    private readonly hooks: SandboxPanelHooks,
  ) {
    root.classList.add("lp");
    this.render();
  }

  setActive(sel: SandboxSelection | null): void {
    this.active = sel;
    this.form = null;
    this.render();
  }

  private isActive(kind: SandboxSelection["kind"], id: string): boolean {
    return this.active?.kind === kind && this.active.id === id;
  }

  render(): void {
    const premade = this.premades.map((p) => {
      const b = el("button", { className: `lp-item${this.isActive("premade", p.id) ? " active" : ""}`, title: p.description }, el("span", { textContent: p.label }), el("span", { className: "lp-unsolved", textContent: "premade" }));
      b.dataset.sandbox = p.id;
      b.onclick = () => this.hooks.onSelect({ kind: "premade", id: p.id });
      return b;
    });
    const mine: HTMLElement[] = [];
    for (const s of this.store.list()) {
      const base = this.premades.find((p) => p.id === s.baseWorld);
      const active = this.isActive("mine", s.id);
      const b = el("button", { className: `lp-item${active ? " active" : ""}` }, el("span", { textContent: s.name }), el("span", { className: "lp-unsolved", textContent: base?.label ?? s.baseWorld }));
      b.dataset.mySandbox = s.id;
      b.onclick = () => this.hooks.onSelect({ kind: "mine", id: s.id });
      mine.push(b);
      if (!active) continue;
      const f = this.form;
      if (f && f.kind === "rename" && f.id === s.id) mine.push(this.nameForm(s.name, "Rename", (name) => {
        this.store.rename(s.id, name);
        this.form = null;
        this.render();
      }));
      else if (f && f.kind === "delete" && f.id === s.id) {
        const yes = el("button", { textContent: "Delete" });
        yes.dataset.role = "confirm-delete";
        yes.onclick = () => {
          this.store.remove(s.id);
          this.form = null;
          this.active = null;
          this.render();
          this.hooks.onDeleted(s.id);
        };
        const no = el("button", { textContent: "Cancel", onclick: () => this.closeForm() });
        mine.push(el("div", { className: "sb-form" }, el("span", { className: "warn", textContent: `Delete "${s.name}"?` }), yes, no));
      } else {
        const rename = el("button", { className: "small", textContent: "Rename", onclick: () => this.openForm({ kind: "rename", id: s.id }) });
        const dup = el("button", {
          className: "small",
          textContent: "Duplicate",
          onclick: () => {
            const c = this.store.duplicate(s.id);
            if (c) this.hooks.onSelect({ kind: "mine", id: c.id });
          },
        });
        const del = el("button", { className: "small", textContent: "Delete", onclick: () => this.openForm({ kind: "delete", id: s.id }) });
        del.dataset.role = "delete";
        mine.push(el("div", { className: "sb-actions" }, rename, dup, del));
      }
    }
    if (mine.length === 0) mine.push(el("div", { className: "muted", textContent: "None yet. Save the current world and code with Save as new." }));

    const saveBtn = el("button", { textContent: "Save as new…", title: "Save the current world and code as a sandbox of your own" });
    saveBtn.dataset.role = "save-as";
    saveBtn.onclick = () => this.openForm({ kind: "save" });
    const saveRow: Node = this.form?.kind === "save"
      ? this.nameForm("", "Save", (name) => {
          this.form = null;
          const s = this.hooks.onSaveAs(name);
          if (s) this.hooks.onSelect({ kind: "mine", id: s.id });
          else this.render();
        })
      : saveBtn;

    this.root.replaceChildren(
      el("div", { className: "lp-section", textContent: "Premade" }),
      el("div", { className: "lp-list" }, ...premade),
      el("div", { className: "lp-section", textContent: "My sandboxes" }),
      el("div", { className: "lp-list" }, ...mine),
      el("div", { className: "lp-actions sb-save" }, saveRow),
    );
  }

  private openForm(f: NonNullable<SandboxPanel["form"]>): void {
    this.form = f;
    this.render();
    (this.root.querySelector(".sb-form input") as HTMLInputElement | null)?.focus();
  }

  private closeForm(): void {
    this.form = null;
    this.render();
  }

  private nameForm(initial: string, verb: string, done: (name: string) => void): HTMLElement {
    const input = el("input", { type: "text", value: initial, placeholder: "Name", maxLength: 60 });
    input.dataset.role = "sandbox-name";
    const ok = el("button", { textContent: verb });
    ok.dataset.role = "confirm-name";
    const submit = () => {
      if (input.value.trim()) done(input.value.trim());
      else input.focus();
    };
    ok.onclick = submit;
    input.onkeydown = (e) => {
      if (e.key === "Enter") submit();
      else if (e.key === "Escape") this.closeForm();
    };
    return el("div", { className: "sb-form" }, input, ok, el("button", { textContent: "Cancel", onclick: () => this.closeForm() }));
  }
}
