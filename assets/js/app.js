// SPDX-FileCopyrightText: 2020 Zach Daniel
// SPDX-FileCopyrightText: 2020 ash_admin contributors <https://github.com/ash-project/ash_admin/graphs.contributors>
//
// SPDX-License-Identifier: MIT

import topbar from "../vendor/topbar";
// vendored Sortable.js for drag-and-drop reordering of primitive array fields
import Sortable from "../vendor/sortable";
// Cinder's colocated hooks, such as the filters' Cinder.FilterManager.PartialInputs.
// `mix compile` extracts them into _build, which esbuild's NODE_PATH includes.
import { hooks as cinderHooks } from "phoenix-colocated/cinder";
import {
  EditorView, keymap, lineNumbers, highlightActiveLineGutter,
  highlightSpecialChars, drawSelection, dropCursor, rectangularSelection,
  crosshairCursor, highlightActiveLine
} from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import {
  syntaxHighlighting, defaultHighlightStyle, indentOnInput,
  bracketMatching, foldGutter, foldKeymap
} from "@codemirror/language";
import { history, defaultKeymap, historyKeymap } from "@codemirror/commands";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { autocompletion, completionKeymap } from "@codemirror/autocomplete";
import { json, jsonParseLinter } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { linter, lintKeymap } from "@codemirror/lint";
import { oneDark } from "@codemirror/theme-one-dark";
import { marked } from "marked";
import DOMPurify from "dompurify";

// basicSetup minus closeBrackets (which causes cursor jumps in JSON editing)
const editorSetup = [
  lineNumbers(),
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  history(),
  foldGutter(),
  drawSelection(),
  dropCursor(),
  EditorState.allowMultipleSelections.of(true),
  indentOnInput(),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  bracketMatching(),
  autocompletion(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  highlightSelectionMatches(),
  keymap.of([
    ...defaultKeymap,
    ...searchKeymap,
    ...historyKeymap,
    ...foldKeymap,
    ...completionKeymap,
    ...lintKeymap,
  ]),
];

let socketPath =
  document.querySelector("html").getAttribute("phx-socket") || "/live";
let csrfToken = document
  .querySelector("meta[name='csrf-token']")
  .getAttribute("content");
let Hooks = { ...cinderHooks };
const editors = {};

function isDarkMode() {
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function darkThemeExtension() {
  return isDarkMode() ? oneDark : [];
}

function getCspNonce() {
  const meta = document.querySelector('meta[name="csp-nonce-style"]');
  return meta ? meta.getAttribute("content") : undefined;
}

function cspNonceExtension() {
  const nonce = getCspNonce();
  return nonce ? EditorView.cspNonce.of(nonce) : [];
}

Hooks.JsonEditor = {
  mounted() {
    const inputId = this.el.getAttribute("data-input-id");
    const target = document.getElementById(inputId);
    const initialValue = target.value || "{}";

    this.view = new EditorView({
      doc: initialValue,
      extensions: [
        editorSetup,
        json(),
        linter(jsonParseLinter()),
        darkThemeExtension(),
        cspNonceExtension(),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const text = update.state.doc.toString();
            try {
              JSON.parse(text);
              // Mark that this change came from the user, so JsonEditorSource
              // skips the server echo and avoids a double-encoding feedback loop.
              editors[this.el.id].skipNextUpdate = true;
              target.value = text;
              target.dispatchEvent(new Event("change", { bubbles: true }));
            } catch (_e) { }
          }
        }),
      ],
      parent: this.el,
    });

    editors[this.el.id] = { view: this.view, skipNextUpdate: false };
  },
  destroyed() {
    if (this.view) {
      this.view.destroy();
      delete editors[this.el.id];
    }
  },
};

Hooks.JsonEditorSource = {
  updated() {
    try {
      const entry = editors[this.el.getAttribute("data-editor-id")];
      if (!entry) return;
      // If the update was triggered by the user editing in CM6, skip pushing
      // the server's re-encoded value back (it may be double-encoded).
      if (entry.skipNextUpdate) {
        entry.skipNextUpdate = false;
        return;
      }
      const newValue = this.el.value;
      const currentValue = entry.view.state.doc.toString();
      if (currentValue !== newValue) {
        entry.view.dispatch({
          changes: { from: 0, to: entry.view.state.doc.length, insert: newValue },
        });
      }
    } catch (_e) { }
  },
};

Hooks.JsonView = {
  mounted() {
    this._createView();
  },
  updated() {
    if (this.view) {
      this.view.destroy();
    }
    this._createView();
  },
  _createView() {
    const jsonStr = this.el.getAttribute("data-json");
    let formatted;
    try {
      formatted = JSON.stringify(JSON.parse(jsonStr), null, 2);
    } catch (_e) {
      formatted = jsonStr;
    }

    this.view = new EditorView({
      doc: formatted,
      extensions: [
        editorSetup,
        json(),
        EditorView.editable.of(false),
        EditorState.readOnly.of(true),
        darkThemeExtension(),
        cspNonceExtension(),
      ],
      parent: this.el,
    });
  },
  destroyed() {
    if (this.view) {
      this.view.destroy();
    }
  },
};

// The value comes from the record, so anyone who can write the attribute
// controls it. marked passes raw HTML through, so sanitize before it reaches
// the page.
const renderMarkdown = (text) => DOMPurify.sanitize(marked.parse(text));

Hooks.MarkdownEditor = {
  mounted() {
    const id = this.el.getAttribute("data-target-id");
    const el = document.getElementById(id);
    const initialValue = el.value || el.textContent || "";

    // Hide the textarea — CM6 replaces it visually, textarea stays as hidden form field
    el.style.display = "none";

    // Build side-by-side layout: toolbar + editor | preview
    const container = document.createElement("div");
    container.className = "md-editor-container";

    const toolbar = document.createElement("div");
    toolbar.className = "md-editor-toolbar";

    const maximizeBtn = document.createElement("button");
    maximizeBtn.type = "button";
    maximizeBtn.className = "md-editor-maximize-btn";
    maximizeBtn.title = "Fullscreen";
    maximizeBtn.innerHTML = "&#x26F6;";
    toolbar.appendChild(maximizeBtn);

    const wrapper = document.createElement("div");
    wrapper.className = "md-editor-wrapper";

    const editorPane = document.createElement("div");
    editorPane.className = "md-editor-pane";

    const preview = document.createElement("div");
    preview.className = "md-preview-pane prose dark:prose-invert max-w-none";
    preview.innerHTML = renderMarkdown(initialValue);

    wrapper.appendChild(editorPane);
    wrapper.appendChild(preview);
    container.appendChild(toolbar);
    container.appendChild(wrapper);
    this.el.appendChild(container);

    // Fullscreen toggle
    const closeFullscreen = () => {
      container.classList.remove("md-fullscreen");
      document.body.style.overflow = "";
    };

    maximizeBtn.addEventListener("click", (e) => {
      e.preventDefault();
      if (container.classList.contains("md-fullscreen")) {
        closeFullscreen();
      } else {
        container.classList.add("md-fullscreen");
        document.body.style.overflow = "hidden";
        this.view.focus();
      }
    });

    // Close on Escape
    container.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && container.classList.contains("md-fullscreen")) {
        e.preventDefault();
        closeFullscreen();
      }
    });

    this._container = container;
    this._closeFullscreen = closeFullscreen;

    this.view = new EditorView({
      doc: initialValue,
      extensions: [
        editorSetup,
        markdown(),
        EditorView.lineWrapping,
        darkThemeExtension(),
        cspNonceExtension(),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const text = update.state.doc.toString();
            el.value = text;
            el.dispatchEvent(new Event("change", { bubbles: true }));
            preview.innerHTML = renderMarkdown(text);
          }
        }),
      ],
      parent: editorPane,
    });
  },
  destroyed() {
    if (this._closeFullscreen) this._closeFullscreen();
    if (this.view) {
      this.view.destroy();
    }
  },
};

function setCookie(name, value) {
  // Avoid storing the string "null"/"undefined" from encodeURIComponent(null)
  document.cookie = name + "=" + (value != null ? encodeURIComponent(value) : "") + ";path=/";
}

Hooks.Actor = {
  mounted() {
    this.handleEvent("set_actor", (payload) => {
      setCookie("actor_resource", payload.resource);
      setCookie("actor_primary_key", payload.primary_key);
      setCookie("actor_action", payload.action);
      setCookie("actor_domain", payload.domain);
      setCookie("actor_tenant", payload.tenant);
    });
    this.handleEvent("clear_actor", () => {
      document.cookie = "actor_resource" + "=" + ";path=/";
      document.cookie = "actor_primary_key" + "=" + ";path=/";
      document.cookie = "actor_action" + "=" + ";path=/";
      document.cookie = "actor_tenant" + "=" + ";path=/";
      document.cookie = "actor_domain" + "=" + ";path=/";
      document.cookie = "actor_authorizing=false;path=/";
      document.cookie = "actor_paused=true;path=/";
    });
    this.handleEvent("toggle_authorizing", (payload) => {
      document.cookie =
        "actor_authorizing" + "=" + payload.authorizing + ";path=/";
    });
    this.handleEvent("toggle_actor_paused", (payload) => {
      document.cookie = "actor_paused" + "=" + payload.actor_paused + ";path=/";
    });
  },
};

Hooks.Tenant = {
  mounted() {
    this.handleEvent("set_tenant", (payload) => {
      setCookie("tenant", payload.tenant);
    });
    this.handleEvent("clear_tenant", () => {
      setCookie("tenant", null);
    });
  },
};

// Display time zone
//
// The server renders each DateTime as <time datetime="…" data-utc-datetime>…</time>, with the
// stored (UTC) value as text. When another zone is picked in the sidebar, the text is rewritten in
// that zone, in the same ISO 8601 format with its offset. The browser has the time zone database,
// so the server needs none. The choice is kept in localStorage; "Off" (the default) leaves the
// text as the server rendered it, which suits apps that don't store datetimes in UTC.

const TZ_STORAGE_KEY = "ash_admin_timezone";
const TZ_OFF = "off";
const TZ_DEFAULT = TZ_OFF;
const TZ_UTC = "UTC";

const BROWSER_TZ = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch (_e) {
    return null;
  }
})();

const tzFormatters = new Map();

function tzFormatter(tz) {
  if (!tzFormatters.has(tz)) {
    tzFormatters.set(
      tz,
      new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23",
      }),
    );
  }
  return tzFormatters.get(tz);
}

function isValidTimeZone(tz) {
  try {
    tzFormatter(tz);
    return true;
  } catch (_e) {
    return false;
  }
}

function getDisplayTimeZone() {
  let tz = null;
  try {
    tz = window.localStorage.getItem(TZ_STORAGE_KEY);
  } catch (_e) {}
  return tz && (tz === TZ_OFF || isValidTimeZone(tz)) ? tz : TZ_DEFAULT;
}

// The wall-clock parts of `date` in `tz`, and that zone's UTC offset at that moment in minutes.
function zonedParts(date, tz) {
  const p = {};
  for (const { type, value } of tzFormatter(tz).formatToParts(date)) p[type] = value;
  const wallClock = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  const wholeSeconds = Math.floor(date.getTime() / 1000) * 1000;
  p.offset = Math.round((wallClock - wholeSeconds) / 60000);
  return p;
}

function formatOffset(minutes) {
  const abs = Math.abs(minutes);
  const pad = (n) => String(n).padStart(2, "0");
  return (minutes < 0 ? "-" : "+") + pad(Math.floor(abs / 60)) + ":" + pad(abs % 60);
}

function formatInTimeZone(iso, tz) {
  const date = new Date(iso);
  if (isNaN(date.getTime())) return null;
  const p = zonedParts(date, tz);
  // Keep the stored precision (Intl only knows milliseconds).
  const fraction = (iso.match(/T\d{2}:\d{2}:\d{2}(\.\d+)/) || [])[1] || "";
  return (
    `${p.year.padStart(4, "0")}-${p.month}-${p.day}` +
    `T${p.hour}:${p.minute}:${p.second}${fraction}${formatOffset(p.offset)}`
  );
}

function applyTimeZone(el, tz) {
  const iso = el.getAttribute("datetime");
  const key = tz + "|" + iso;
  if (el._tzKey === key && el.textContent === el._tzText) return;

  // Text other than what was last written here is fresh from the server (the first render, or a
  // LiveView patch that put the stored value back).
  if (el._tzText === undefined || el.textContent !== el._tzText) {
    el._serverText = el.textContent;
  }

  const text = tz === TZ_OFF ? el._serverText : formatInTimeZone(iso, tz) || el._serverText;
  if (el.textContent !== text) el.textContent = text;
  el._tzKey = key;
  el._tzText = text;
}

function applyDisplayTimeZone() {
  const tz = getDisplayTimeZone();
  document.querySelectorAll("time[data-utc-datetime]").forEach((el) => applyTimeZone(el, tz));
  document.querySelectorAll("[data-tz-label]").forEach((el) => {
    const label = tzLabel(tz);
    if (el.textContent !== label) el.textContent = label;
  });
}

function setDisplayTimeZone(tz) {
  try {
    window.localStorage.setItem(TZ_STORAGE_KEY, tz);
  } catch (_e) {}
  applyDisplayTimeZone();
  syncZonedInputs();
}

// Some browsers (Chromium) still name these zones by their old names. Show and search the
// current ones too.
const TZ_CURRENT_NAMES = {
  "Africa/Asmera": "Asmara",
  "America/Buenos_Aires": "Argentina/Buenos Aires",
  "America/Coral_Harbour": "Atikokan",
  "America/Godthab": "Nuuk",
  "America/Indianapolis": "Indiana/Indianapolis",
  "America/Louisville": "Kentucky/Louisville",
  "Asia/Calcutta": "Kolkata",
  "Asia/Katmandu": "Kathmandu",
  "Asia/Rangoon": "Yangon",
  "Asia/Saigon": "Ho Chi Minh",
  "Atlantic/Faeroe": "Faroe",
  "Europe/Kiev": "Kyiv",
  "Pacific/Enderbury": "Kanton",
  "Pacific/Ponape": "Pohnpei",
  "Pacific/Truk": "Chuuk",
};

function tzLabel(tz) {
  if (tz === TZ_OFF) return "Off";
  const label = tz.replace(/_/g, " ");
  return TZ_CURRENT_NAMES[tz] ? `${label} (${TZ_CURRENT_NAMES[tz]})` : label;
}

// Rewrite datetimes in the server-rendered page before it is first painted, then again whenever
// LiveView patches the page. Writes made here cause one more, idle, pass.
applyDisplayTimeZone();
new MutationObserver(applyDisplayTimeZone).observe(document.documentElement, {
  subtree: true,
  childList: true,
  characterData: true,
});
// Keep other tabs in step.
window.addEventListener("storage", (e) => {
  if (e.key === TZ_STORAGE_KEY) {
    applyDisplayTimeZone();
    syncZonedInputs();
  }
});

Hooks.TimezonePicker = {
  mounted() {
    this.toggle = this.el.querySelector("[data-tz-toggle]");
    this.popover = this.el.querySelector("[data-tz-popover]");
    this.search = this.el.querySelector("[data-tz-search]");
    this.list = this.el.querySelector("[data-tz-options]");
    this.items = [];
    this.active = -1;

    applyDisplayTimeZone();

    this.toggle.addEventListener("click", () => (this.isOpen() ? this.close() : this.open()));
    this.search.addEventListener("input", () => this.render(0));
    this.search.addEventListener("keydown", (e) => this.onKeydown(e));
    // Keep focus in the search box while clicking an option.
    this.list.addEventListener("mousedown", (e) => e.preventDefault());
    this.list.addEventListener("click", (e) => {
      const option = e.target.closest("[data-tz-value]");
      if (option) this.select(option.dataset.tzValue);
    });
    this.onDocumentClick = (e) => {
      if (this.isOpen() && !this.el.contains(e.target)) this.close(false);
    };
    document.addEventListener("click", this.onDocumentClick);
  },

  destroyed() {
    document.removeEventListener("click", this.onDocumentClick);
  },

  isOpen() {
    return !this.popover.classList.contains("hidden");
  },

  open() {
    this.zones = this.zoneEntries();
    this.popover.classList.remove("hidden");
    this.toggle.setAttribute("aria-expanded", "true");
    this.search.value = "";
    this.render(null);
    this.search.focus();
  },

  close(focusToggle = true) {
    this.popover.classList.add("hidden");
    this.toggle.setAttribute("aria-expanded", "false");
    this.search.removeAttribute("aria-activedescendant");
    if (focusToggle) this.toggle.focus();
  },

  select(tz) {
    setDisplayTimeZone(tz);
    this.close();
  },

  // Every zone with its current offset. Off, UTC and the browser's zone lead the list.
  zoneEntries() {
    let all = [];
    try {
      all = Intl.supportedValuesOf("timeZone");
    } catch (_e) {}
    const now = new Date();
    const entry = (tz, note) => {
      let offset = "";
      try {
        offset = tz === TZ_OFF ? "" : formatOffset(zonedParts(now, tz).offset);
      } catch (_e) {
        return null;
      }
      const name = tzLabel(tz);
      return {
        tz,
        name,
        note,
        offset: tz === TZ_OFF ? "" : "UTC" + offset,
        haystack: (tz === TZ_OFF
          ? [name, "stored", note || ""]
          : [tz, name, "utc" + offset, "gmt" + offset, note || ""]
        )
          .join(" ")
          .toLowerCase(),
      };
    };

    const suggested = [entry(TZ_OFF, "Default · as stored"), entry(TZ_UTC, null)];
    if (BROWSER_TZ && BROWSER_TZ !== TZ_UTC) suggested.push(entry(BROWSER_TZ, "Browser"));
    const rest = all
      .filter((tz) => tz !== BROWSER_TZ && tz !== TZ_UTC)
      .map((tz) => entry(tz, null));
    return { suggested: suggested.filter(Boolean), rest: rest.filter(Boolean) };
  },

  // Fills the list for the current search. `active` is the index of the highlighted option, or
  // null for the selected zone.
  render(active) {
    const terms = this.search.value.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = (e) => terms.every((t) => e.haystack.includes(t));
    const current = getDisplayTimeZone();

    // Zones whose name matches come before those that only match by offset ("utc" matches every
    // "UTC+…"), and an exact name first. The sort is stable, so suggestions keep the lead.
    const query = terms.join(" ");
    const rank = (e) => {
      const name = e.name.toLowerCase();
      if (name === query || e.tz.toLowerCase() === query) return 0;
      if (name.startsWith(query) || name.includes("/" + query)) return 1;
      if (terms.every((t) => name.includes(t))) return 2;
      return 3;
    };

    const sections = terms.length
      ? [
          [
            null,
            [...this.zones.suggested, ...this.zones.rest]
              .filter(matches)
              .sort((a, b) => rank(a) - rank(b)),
          ],
        ]
      : [
          ["Suggested", this.zones.suggested],
          ["All timezones", this.zones.rest],
        ];

    this.list.replaceChildren();
    this.items = [];

    for (const [heading, entries] of sections) {
      if (heading && entries.length) {
        const li = document.createElement("li");
        li.setAttribute("role", "presentation");
        li.className =
          "px-3 pt-2 pb-1 text-xs font-semibold text-slate-500 uppercase tracking-wider";
        li.textContent = heading;
        this.list.appendChild(li);
      }
      for (const e of entries) {
        const li = document.createElement("li");
        li.id = `${this.el.id}-option-${this.items.length}`;
        li.setAttribute("role", "option");
        li.setAttribute("aria-selected", String(e.tz === current));
        li.dataset.tzValue = e.tz;
        // Suggestions put their note under the name, as the sidebar is too narrow for both.
        li.className = e.note
          ? "flex flex-col px-3 py-1.5 text-sm cursor-pointer"
          : "flex items-center justify-between gap-2 px-3 py-1.5 text-sm cursor-pointer";

        const name = document.createElement("span");
        name.className = "truncate";
        name.textContent = e.name;
        name.title = e.name;
        if (e.tz === current) name.classList.add("font-semibold", "text-white");

        const meta = document.createElement("span");
        meta.className = "shrink-0 text-xs text-slate-500";
        meta.textContent = e.note && e.offset ? `${e.note} · ${e.offset}` : e.note || e.offset;

        li.append(name, meta);
        this.list.appendChild(li);
        this.items.push(li);
      }
    }

    if (!this.items.length) {
      const li = document.createElement("li");
      li.setAttribute("role", "presentation");
      li.className = "px-3 py-2 text-sm text-slate-500";
      li.textContent = "No matching timezones";
      this.list.appendChild(li);
    }

    const selected = this.items.findIndex((li) => li.dataset.tzValue === current);
    this.highlight(active === null ? Math.max(selected, 0) : active);
  },

  highlight(index) {
    if (this.items[this.active]) {
      this.items[this.active].classList.remove("bg-slate-700", "text-white");
      this.items[this.active].classList.add("text-slate-300");
    }
    this.active = this.items.length ? Math.min(Math.max(index, 0), this.items.length - 1) : -1;
    const li = this.items[this.active];
    if (li) {
      li.classList.remove("text-slate-300");
      li.classList.add("bg-slate-700", "text-white");
      li.scrollIntoView({ block: "nearest" });
      this.search.setAttribute("aria-activedescendant", li.id);
    } else {
      this.search.removeAttribute("aria-activedescendant");
    }
    this.items.forEach((item, i) => {
      if (i !== this.active) item.classList.add("text-slate-300");
    });
  },

  onKeydown(e) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      this.highlight(this.active + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      this.highlight(this.active - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const li = this.items[this.active];
      if (li) this.select(li.dataset.tzValue);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    } else if (e.key === "Tab") {
      this.close(false);
    }
  },
};

// Datetime inputs in the display time zone
//
// The server renders each datetime input as a hidden input, which holds the value that is
// submitted, and a visible datetime-local input with no name (see `render_zoned_datetime_input`
// in form.ex). The hidden value is an instant: ISO 8601, read as UTC when it has no offset, as
// the server reads it. The visible input shows that instant's wall-clock time in the picked
// zone, and what is typed there is converted back to UTC. On "Off", the typed wall-clock time
// is submitted as it is, so the server reads it as UTC, as it did before the picker existed.

const DATETIME_PATTERN =
  /^(\d{4,})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i;

// {ms, fraction} for an ISO 8601 datetime, or null. `ms` is the instant, reading a value with no
// offset as UTC; `fraction` keeps the digits after the seconds, which a Date can't hold.
function parseDatetime(value) {
  const m = DATETIME_PATTERN.exec((value || "").trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s = "0", fraction = "", zone = "Z"] = m;
  let ms = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s, Math.floor(+("0" + (fraction || ".0")) * 1000));
  if (zone.toUpperCase() !== "Z") {
    const sign = zone[0] === "-" ? -1 : 1;
    const digits = zone.slice(1).replace(":", "");
    ms -= sign * (+digits.slice(0, 2) * 60 + +digits.slice(2)) * 60000;
  }
  return isNaN(ms) ? null : { ms, fraction };
}

// The UTC instant of a wall-clock time in `tz`. When clocks go back, a wall-clock time happens
// twice: this takes the first. When they go forward, one that is skipped moves forward by the
// gap (02:30 becomes 03:30), as JavaScript's Temporal does by default.
function wallClockToUtc(wallClockMs, tz) {
  const offsetAt = (ms) => zonedParts(new Date(ms), tz).offset * 60000;
  const day = 86400000;
  const before = offsetAt(wallClockMs - day);
  const after = offsetAt(wallClockMs + day);
  const candidates = [wallClockMs - before, wallClockMs - after].filter(
    (ms, i) => offsetAt(ms) === (i === 0 ? before : after),
  );
  return candidates.length ? Math.min(...candidates) : wallClockMs - before;
}

// The step attribute decides how much of the time the input shows: minutes, seconds, or
// fractions of a second, as datetime-local inputs do.
function datetimeLocalValue(ms, fraction, tz, step) {
  const p = zonedParts(new Date(ms), tz === TZ_OFF ? TZ_UTC : tz);
  let text = `${p.year.padStart(4, "0")}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  if (step < 60) text += `:${p.second}`;
  if (step < 1 && fraction) text += fraction;
  return text;
}

function utcIsoString(ms, fraction) {
  const iso = new Date(ms).toISOString(); // always milliseconds
  // Keep the typed precision: drop ".000", and keep digits past milliseconds.
  return iso.slice(0, 19) + (fraction.length > 4 ? fraction : fraction ? iso.slice(19, 23) : "") + "Z";
}

function zoneHint(tz, ms) {
  if (tz === TZ_OFF) return "Time zone: UTC (as stored)";
  if (tz === TZ_UTC) return "Time zone: UTC";
  const offset = formatOffset(zonedParts(new Date(ms ?? Date.now()), tz).offset);
  return `Time zone: ${tzLabel(tz)} (UTC${offset})`;
}

function syncZonedInputs() {
  document.querySelectorAll("input[data-zoned-datetime]").forEach((el) => el._zonedSync?.());
}

Hooks.ZonedDatetimeInput = {
  mounted() {
    this.input = document.getElementById(this.el.dataset.zonedInput);
    this.hint = document.getElementById(this.el.dataset.zonedHint);
    this.el._zonedSync = () => this.sync();
    this.serverValue = this.el.dataset.serverValue;

    // The visible input has no name; LiveView hears about a change from the hidden one.
    const onEdit = (e) => {
      e.stopPropagation();
      this.write();
    };
    this.input.addEventListener("input", onEdit);
    this.input.addEventListener("change", onEdit);

    this.sync();
  },

  // The input is phx-update="ignore", so LiveView leaves its value alone and only passes on
  // data-server-value. A change there is the server setting a new value: take it.
  updated() {
    if (this.el.dataset.serverValue === this.serverValue) return;
    this.serverValue = this.el.dataset.serverValue;
    this.el.value = this.serverValue || "";
    this.sync();
  },

  step() {
    const step = parseFloat(this.input.getAttribute("step"));
    return isNaN(step) ? 60 : step;
  },

  // Hidden value -> visible input and hint.
  sync() {
    const tz = getDisplayTimeZone();
    const parsed = parseDatetime(this.el.value);
    if (parsed) {
      const text = datetimeLocalValue(parsed.ms, parsed.fraction, tz, this.step());
      if (this.input.value !== text) this.input.value = text;
    } else if (!this.el.value && this.input.value) {
      this.input.value = "";
    }
    this.hint.textContent = zoneHint(tz, parsed?.ms);
  },

  // Visible input -> hidden value, then tell LiveView.
  write() {
    const tz = getDisplayTimeZone();
    const typed = this.input.value;
    const wallClock = parseDatetime(typed);
    let value = typed;
    let ms = null;

    if (wallClock && tz !== TZ_OFF) {
      ms = wallClockToUtc(wallClock.ms, tz);
      value = utcIsoString(ms, wallClock.fraction);
    } else if (wallClock) {
      ms = wallClock.ms;
    }

    this.hint.textContent = zoneHint(tz, ms);
    if (this.el.value === value) return;
    this.el.value = value;
    this.el.dispatchEvent(new Event("input", { bubbles: true }));
  },
};

Hooks.PositionAbove = {
  mounted() { this.position(); },
  updated() { this.position(); },
  position() {
    const input = this.el.nextElementSibling?.querySelector("input");
    if (!input) return;
    const rect = input.getBoundingClientRect();
    this.el.style.bottom = (window.innerHeight - rect.top + 4) + "px";
    this.el.style.left = rect.left + "px";
    this.el.style.width = rect.width + "px";
  }
};

Hooks.MaintainAttrs = {
  attrs() {
    return this.el.getAttribute("data-attrs").split(", ");
  },
  beforeUpdate() {
    this.prevAttrs = this.attrs().map((name) => [
      name,
      this.el.getAttribute(name),
    ]);
  },
  updated() {
    this.prevAttrs.forEach(([name, val]) => this.el.setAttribute(name, val));
  },
};

// Sortable.js drag-and-drop for array fields
Hooks.Sortable = {
  // initialize Sortable on the array container when the LiveView hook mounts
  mounted() {
    this.sortable = new Sortable(this.el, {
      animation: 150,
      draggable: '[data-sortable="true"]',
      handle: '[data-sort-handle="true"]',
      ghostClass: "sortable-ghost",
      dragClass: "sortable-drag",
      forceFallback: true,
      // after a drop, send the new row order to the server
      onEnd: () => {
        const indices = Array.from(
          this.el.querySelectorAll('[data-sortable="true"]')
        ).map((el) => el.dataset.sortIndex);
        if (indices.length < 2) return;
        this.pushEventTo(this.el, "update_array_sorting", {
          path: this.el.dataset.path,
          field: this.el.dataset.field,
          indices: indices,
        });
      },
    });
  },
  // tear down the Sortable instance when the hook is destroyed
  destroyed() {
    if (this.sortable) {
      this.sortable.destroy();
    }
  },
};

Hooks.Typeahead = {
  mounted() {
    this.aborter = new AbortController();
    const signal = this.aborter.signal;

    const target_id = this.el.getAttribute("data-target-id");
    const target_el = document.getElementById(target_id);

    switch (this.el.tagName) {
      case "INPUT":
        this.el.addEventListener("keydown", e => {
          if (e.key === "Enter") {
            e.preventDefault();
          }
        }, { signal });
        this.el.addEventListener("keyup", e => {
          switch (e.key) {
            case "Enter":
            case "Escape":
              this.el.blur();
              window.setTimeout(function () { target_el.dispatchEvent(new Event("input", { bubbles: true })) }, 750);
              break;
          }
        }, { signal });
        break;

      case "LI":
        this.el.addEventListener("click", e => {
          window.setTimeout(function () { target_el.dispatchEvent(new Event("input", { bubbles: true })) }, 750);
        }, { signal });
        break;
    }
  },
  updated() {
    if (this.el.tagName === "INPUT" && this.el.name.match(/suggest$/) && this.el.value.length === 0) {
      this.el.focus();
    }
  },
  beforeDestroy() {
    if (this.aborter) {
      this.aborter.abort();
    }
  }
};

function getCookie(name) {
  // Match the cookie name by exact equality. An unanchored regex would let a
  // cookie whose name merely ends with `name` (e.g. `xactor_authorizing`,
  // settable from a sibling subdomain) shadow the real one.
  var cookies = document.cookie ? document.cookie.split("; ") : [];
  for (var i = 0; i < cookies.length; i++) {
    var eq = cookies[i].indexOf("=");
    if (eq === -1) continue;
    if (cookies[i].slice(0, eq) === name) {
      var decoded = decodeURIComponent(cookies[i].slice(eq + 1));
      // encodeURIComponent(null) produces the string "null", normalize it back
      return decoded === "null" || decoded === "undefined" ? null : decoded;
    }
  }
  return null;
}

let params = () => {
  return {
    _csrf_token: csrfToken,
    tenant: getCookie("tenant"),
    actor_resource: getCookie("actor_resource"),
    actor_primary_key: getCookie("actor_primary_key"),
    actor_tenant: getCookie("actor_tenant"),
    actor_action: getCookie("actor_action"),
    actor_domain: getCookie("actor_domain"),
    actor_authorizing: getCookie("actor_authorizing"),
    actor_paused: getCookie("actor_paused"),
    sidebar_collapsed: getCookie("sidebar_collapsed"),
  };
};

// Remember whether the desktop sidebar is hidden across navigation and reloads.
window.addEventListener("phx:sidebar_collapsed", (e) => {
  setCookie("sidebar_collapsed", e.detail.collapsed);
});

let liveSocket = new LiveView.LiveSocket(socketPath, Phoenix.Socket, {
  params: params,
  hooks: Hooks,
  dom: {
    onBeforeElUpdated(from, to) {
      if (from._x_dataStack) {
        window.Alpine.clone(from, to);
      }
    },
  },
});

// Show progress bar on live navigation and form submits
topbar.config({ barColors: { 0: "#29d" }, shadowColor: "rgba(0, 0, 0, .3)" });
window.addEventListener("phx:page-loading-start", (_info) => topbar.show(300));
window.addEventListener("phx:page-loading-stop", (_info) => topbar.hide());

// connect if there are any LiveViews on the page
liveSocket.connect();
// expose liveSocket on window for web console debug logs and latency simulation:
liveSocket.enableDebug();
//  liveSocket.enableLatencySim(1000)

window.liveSocket = liveSocket;
