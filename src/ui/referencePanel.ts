// "Drone reference" at the end of the Brief: the drone API, the helpers and
// array methods, and what the language (the drone JS subset) accepts. Folded
// by default. The text is apiDocs.ts's, shared with the editor's hover and
// completion. Styles: src/ui/style/app.css (.lp-ref).

import { type ApiDoc, droneApiFor, HELPER_API, LANGUAGE, languageRejected, METHOD_DOCS } from "./apiDocs";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...children);
  return e;
}

/** Text with `code` spans, as DOM nodes. */
function withCode(text: string): (Node | string)[] {
  return text.split("`").map((part, i) => (i % 2 ? el("code", "", part) : part));
}

function entry(d: ApiDoc): HTMLElement {
  const notes = d.notes?.length ? el("ul", "", ...d.notes.map((n) => el("li", "", ...withCode(n)))) : null;
  return el("div", "lp-ref-entry", el("code", "lp-ref-sig", d.signature), el("span", "lp-ref-ret", ` → ${d.returns}`), el("div", "", d.summary), ...(notes ? [notes] : []));
}

/** The reference as a folded <details>; `open` remembers the player's choice in the session.
 *  `api` is the level's LevelConfig.api: drone built-ins it lacks aren't listed. */
export function referencePanel(open = false, onToggle?: (open: boolean) => void, api?: readonly string[]): HTMLDetailsElement {
  const root = el("details", "lp-story lp-ref");
  root.open = open;
  root.dataset.role = "reference";
  root.append(el("summary", "", el("span", "sub-head", "Drone reference")));
  root.addEventListener("toggle", () => onToggle?.(root.open));

  const lang = el("div", "lp-ref-sec");
  lang.append(
    el("div", "sub-head", "The language"),
    el("p", "", ...withCode(LANGUAGE.intro)),
    el("div", "lp-ref-label", "You can use"),
    el("ul", "", ...LANGUAGE.allowed.map((t) => el("li", "", ...withCode(t)))),
    el("div", "lp-ref-label", "Not available"),
    el("ul", "", ...languageRejected(api).map((t) => el("li", "", ...withCode(t)))),
    el("ul", "", ...LANGUAGE.notes.map((t) => el("li", "", ...withCode(t)))),
    el("div", "lp-ref-label", "Missing values"),
    el("ul", "", ...LANGUAGE.missing.map((t) => el("li", "", ...withCode(t)))),
    el("div", "lp-ref-label", "Numbers"),
    el("ul", "", ...LANGUAGE.numbers.map((t) => el("li", "", ...withCode(t)))),
  );
  const methods = el("div", "lp-ref-methods", ...METHOD_DOCS.map((d) => el("div", "", el("code", "", d.signature), ` ${d.summary}`)));
  root.append(
    el("div", "lp-ref-sec", el("div", "sub-head", "Drone API"), ...droneApiFor(api).map(entry)),
    el("div", "lp-ref-sec", el("div", "sub-head", "Math and helpers"), ...HELPER_API.map((d) => el("div", "", el("code", "", d.signature), ` ${d.summary}`))),
    el("div", "lp-ref-sec", el("div", "sub-head", "Arrays"), methods),
    lang,
  );
  return root;
}
