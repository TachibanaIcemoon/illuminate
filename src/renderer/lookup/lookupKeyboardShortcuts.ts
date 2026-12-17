import type { PaperLookupTabID } from "./PaperLookupWorkspace";

/**
 * Minimal structural representation of an event target so keyboard shortcut
 * resolution remains 100% pure and testable without requiring a full DOM.
 */
export interface PaperLookupEventTargetLike {
  readonly tagName?: string | null;
  readonly nodeName?: string | null;
  readonly type?: string | null;
  readonly readOnly?: boolean | null;
  readonly disabled?: boolean | null;
  readonly isContentEditable?: boolean | null;
  readonly contentEditable?: string | null;
  readonly role?: string | null;
  readonly getAttribute?: ((name: string) => string | null) | null;
  readonly closest?: ((selector: string) => unknown) | null;
  readonly parentElement?: PaperLookupEventTargetLike | null;
}

/**
 * Optional workspace UI state needed to decide contextual keys such as `Escape`.
 */
export interface PaperLookupKeyContext {
  /** Whether a drawer, modal, or overlay panel (e.g. citation snowball drawer) is open. */
  readonly hasOpenDrawer?: boolean;
  /** Alias for `hasOpenDrawer`. */
  readonly isDrawerOpen?: boolean;
  /** Alias indicating an active modal dialog is open. */
  readonly hasOpenModal?: boolean;
  /** Alias indicating an active modal dialog is open. */
  readonly isModalOpen?: boolean;
}

/**
 * Pure structural keyboard event input compatible with native `KeyboardEvent`,
 * React's `React.KeyboardEvent`, and lightweight synthetic test objects.
 */
export interface PaperLookupKeyEventLike extends PaperLookupKeyContext {
  readonly key: string;
  readonly code?: string;
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
  readonly repeat?: boolean;
  readonly isComposing?: boolean;
  readonly keyCode?: number;
  readonly defaultPrevented?: boolean;
  readonly target?: PaperLookupEventTargetLike | EventTarget | null;
  readonly nativeEvent?: {
    readonly isComposing?: boolean;
    readonly keyCode?: number;
  } | null;
}

/**
 * Resolved semantic keyboard action for the `/lookup` workspace.
 */
export type PaperLookupKeyAction =
  | { readonly type: "switch-tab"; readonly tab: PaperLookupTabID }
  | { readonly type: "focus-search" }
  | { readonly type: "execute-active-search" }
  | { readonly type: "dismiss-active-drawer" };

export type PaperLookupShortcutActionId =
  | "switch-tab-web-lookup"
  | "switch-tab-lookup"
  | "switch-tab-matrix"
  | "switch-tab-citations"
  | "focus-search"
  | "execute-active-search"
  | "dismiss-active-drawer";

/**
 * UI descriptor pairing concise Chinese labels/tooltips with `<kbd>` badge
 * tokens and WAI-ARIA `aria-keyshortcuts` metadata.
 */
export interface PaperLookupShortcutHint {
  readonly id: PaperLookupShortcutActionId;
  readonly actionType: PaperLookupKeyAction["type"];
  readonly tab?: PaperLookupTabID;
  /** Compact badge text for Windows/Linux UI pills (e.g. `"Alt+1"`, `"/"`, `"Ctrl+Enter"`, `"Esc"`). */
  readonly badge: string;
  /** Split keycap tokens for rendering multi-key `<kbd>` badges. */
  readonly keys: readonly string[];
  /** Compact macOS badge text (e.g. `"⌥1"`, `"⌘Enter"`). */
  readonly macBadge: string;
  /** Standard WAI-ARIA `aria-keyshortcuts` attribute value. */
  readonly ariaKeyShortcuts: string;
  /** Concise Chinese title. */
  readonly label: string;
  /** Concise Chinese description for accessibility help panels. */
  readonly description: string;
  /** Ready-to-use Chinese tooltip string with shortcut badge suffix. */
  readonly tooltip: string;
}

/**
 * Canonical keyboard shortcut & accessibility badge descriptors for `/lookup`.
 */
export const PAPER_LOOKUP_SHORTCUT_HINTS: readonly PaperLookupShortcutHint[] = [
  {
    id: "switch-tab-web-lookup",
    actionType: "switch-tab",
    tab: "web-lookup",
    badge: "Alt+1",
    keys: ["Alt", "1"],
    macBadge: "⌥1",
    ariaKeyShortcuts: "Alt+1",
    label: "全网公开接口查阅",
    description: "切换至「全网公开接口查阅」分区",
    tooltip: "全网公开接口查阅 (Alt+1)",
  },
  {
    id: "switch-tab-lookup",
    actionType: "switch-tab",
    tab: "lookup",
    badge: "Alt+2",
    keys: ["Alt", "2"],
    macBadge: "⌥2",
    ariaKeyShortcuts: "Alt+2",
    label: "本地 PDF 跨篇原文检索",
    description: "切换至「本地 PDF 跨篇原文检索」分区",
    tooltip: "本地 PDF 跨篇原文检索 (Alt+2)",
  },
  {
    id: "switch-tab-matrix",
    actionType: "switch-tab",
    tab: "matrix",
    badge: "Alt+3",
    keys: ["Alt", "3"],
    macBadge: "⌥3",
    ariaKeyShortcuts: "Alt+3",
    label: "多篇横向对比矩阵",
    description: "切换至「多篇横向对比矩阵」分区",
    tooltip: "多篇横向对比矩阵 (Alt+3)",
  },
  {
    id: "switch-tab-citations",
    actionType: "switch-tab",
    tab: "citations",
    badge: "Alt+4",
    keys: ["Alt", "4"],
    macBadge: "⌥4",
    ariaKeyShortcuts: "Alt+4",
    label: "标准引文与题录导出",
    description: "切换至「标准引文与题录导出」分区",
    tooltip: "标准引文与题录导出 (Alt+4)",
  },
  {
    id: "focus-search",
    actionType: "focus-search",
    badge: "/",
    keys: ["/"],
    macBadge: "/",
    ariaKeyShortcuts: "/",
    label: "聚焦检索框",
    description: "非输入状态下快速聚焦当前检索框",
    tooltip: "聚焦当前检索框 (/)",
  },
  {
    id: "execute-active-search",
    actionType: "execute-active-search",
    badge: "Ctrl+Enter",
    keys: ["Ctrl", "Enter"],
    macBadge: "⌘Enter",
    ariaKeyShortcuts: "Control+Enter Meta+Enter",
    label: "立即执行检索",
    description: "立即执行当前分区的文献检索或批量核验",
    tooltip: "立即执行检索 (Ctrl+Enter / ⌘Enter)",
  },
  {
    id: "dismiss-active-drawer",
    actionType: "dismiss-active-drawer",
    badge: "Esc",
    keys: ["Esc"],
    macBadge: "Esc",
    ariaKeyShortcuts: "Escape",
    label: "关闭抽屉或弹窗",
    description: "关闭当前打开的滚雪球抽屉或详情弹窗",
    tooltip: "关闭当前抽屉或弹窗 (Esc)",
  },
] as const;

const ALT_DIGIT_TO_TAB: Readonly<Record<string, PaperLookupTabID>> = {
  "1": "web-lookup",
  "2": "lookup",
  "3": "matrix",
  "4": "citations",
};

const ALT_CODE_TO_TAB: Readonly<Record<string, PaperLookupTabID>> = {
  Digit1: "web-lookup",
  Digit2: "lookup",
  Digit3: "matrix",
  Digit4: "citations",
};

const NON_TEXT_INPUT_TYPES = new Set<string>([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

const ARIA_EDITABLE_ROLES = new Set<string>([
  "combobox",
  "searchbox",
  "spinbutton",
  "textbox",
]);

const MAX_ANCESTOR_DEPTH = 32;

function readAttr(
  node: PaperLookupEventTargetLike,
  name: string,
): string | null {
  if (typeof node.getAttribute === "function") {
    try {
      return node.getAttribute(name);
    } catch {
      return null;
    }
  }
  return null;
}

function isTruthyAttr(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === "true";
}

/**
 * Determines whether focus is currently inside an editable `<input>`,
 * `<textarea>`, `<select>`, `isContentEditable` element, or ARIA text input widget.
 */
export function isEditableLookupTarget(
  target: PaperLookupEventTargetLike | EventTarget | null | undefined,
): boolean {
  if (!target || typeof target !== "object") {
    return false;
  }

  let current: PaperLookupEventTargetLike | null | undefined =
    target as PaperLookupEventTargetLike;
  let contentEditableBlocked = false;

  for (
    let depth = 0;
    current && typeof current === "object" && depth < MAX_ANCESTOR_DEPTH;
    depth += 1
  ) {
    const rawTag = current.tagName ?? current.nodeName ?? "";
    const tag = typeof rawTag === "string" ? rawTag.trim().toUpperCase() : "";
    const isDisabled =
      current.disabled === true ||
      readAttr(current, "disabled") !== null ||
      isTruthyAttr(readAttr(current, "aria-disabled"));
    const isReadOnly =
      current.readOnly === true ||
      readAttr(current, "readonly") !== null ||
      isTruthyAttr(readAttr(current, "aria-readonly"));

    if (tag === "INPUT") {
      if (isDisabled || isReadOnly) {
        return false;
      }
      const rawType = current.type ?? readAttr(current, "type") ?? "text";
      const normalizedType =
        typeof rawType === "string" && rawType.trim().length > 0
          ? rawType.trim().toLowerCase()
          : "text";
      return !NON_TEXT_INPUT_TYPES.has(normalizedType);
    }

    if (tag === "TEXTAREA") {
      return !isDisabled && !isReadOnly;
    }

    if (tag === "SELECT") {
      return !isDisabled;
    }

    if (!contentEditableBlocked) {
      if (current.isContentEditable === true) {
        return true;
      }
      const rawCe =
        current.contentEditable ?? readAttr(current, "contenteditable");
      if (typeof rawCe === "string") {
        const normalizedCe = rawCe.trim().toLowerCase();
        if (
          normalizedCe === "" ||
          normalizedCe === "true" ||
          normalizedCe === "plaintext-only"
        ) {
          return true;
        }
        if (normalizedCe === "false") {
          contentEditableBlocked = true;
        }
      } else if (current.isContentEditable === false) {
        // Explicit `isContentEditable: false` without string override stops only if no ancestor check applies in real DOM.
      }
    }

    const rawRole = current.role ?? readAttr(current, "role") ?? "";
    const normalizedRole =
      typeof rawRole === "string" ? rawRole.trim().toLowerCase() : "";
    if (
      ARIA_EDITABLE_ROLES.has(normalizedRole) &&
      !isDisabled &&
      !isReadOnly
    ) {
      return true;
    }

    current = current.parentElement;
  }

  return false;
}

function hasOpenModalOrDrawer(
  event: PaperLookupKeyEventLike,
  context?: PaperLookupKeyContext,
): boolean {
  const explicitFlags: ReadonlyArray<boolean | undefined> = [
    context?.hasOpenDrawer,
    context?.isDrawerOpen,
    context?.hasOpenModal,
    context?.isModalOpen,
    event.hasOpenDrawer,
    event.isDrawerOpen,
    event.hasOpenModal,
    event.isModalOpen,
  ];

  const definedFlags = explicitFlags.filter(
    (flag): flag is boolean => typeof flag === "boolean",
  );
  if (definedFlags.length > 0) {
    return definedFlags.some(Boolean);
  }

  // Fallback: inspect DOM target ancestry for an active ARIA dialog/modal container.
  const target = event.target as PaperLookupEventTargetLike | null | undefined;
  if (!target || typeof target !== "object") {
    return false;
  }

  if (typeof target.closest === "function") {
    try {
      const matched = target.closest(
        '[role="dialog"], [role="alertdialog"], [aria-modal="true"]',
      );
      if (matched) {
        return true;
      }
    } catch {
      // Ignore selector errors in synthetic test targets.
    }
  }

  let current: PaperLookupEventTargetLike | null | undefined = target;
  for (
    let depth = 0;
    current && typeof current === "object" && depth < MAX_ANCESTOR_DEPTH;
    depth += 1
  ) {
    const rawRole = current.role ?? readAttr(current, "role") ?? "";
    const role =
      typeof rawRole === "string" ? rawRole.trim().toLowerCase() : "";
    if (role === "dialog" || role === "alertdialog") {
      return true;
    }
    if (isTruthyAttr(readAttr(current, "aria-modal"))) {
      return true;
    }
    current = current.parentElement;
  }

  return false;
}

function isImeComposing(event: PaperLookupKeyEventLike): boolean {
  return (
    event.isComposing === true ||
    event.nativeEvent?.isComposing === true ||
    event.keyCode === 229 ||
    event.nativeEvent?.keyCode === 229 ||
    event.key === "Process"
  );
}

/**
 * Look up the shortcut hint descriptor for a `/lookup` tab.
 */
export function getPaperLookupTabShortcutHint(
  tab: PaperLookupTabID,
): PaperLookupShortcutHint {
  const found = PAPER_LOOKUP_SHORTCUT_HINTS.find((item) => item.tab === tab);
  if (!found) {
    throw new Error(`Unknown PaperLookupTabID: ${tab}`);
  }
  return found;
}

/**
 * Pure keyboard navigation & accessibility action resolver for `/lookup`.
 *
 * Supported bindings:
 * - `Alt+1` -> `{ type: "switch-tab", tab: "web-lookup" }`
 * - `Alt+2` -> `{ type: "switch-tab", tab: "lookup" }`
 * - `Alt+3` -> `{ type: "switch-tab", tab: "matrix" }`
 * - `Alt+4` -> `{ type: "switch-tab", tab: "citations" }`
 * - `/` (outside editable `<input>`, `<textarea>`, `<select>`, or `isContentEditable`, with no Ctrl/Meta/Alt) -> `{ type: "focus-search" }`
 * - `Ctrl+Enter` / `Meta+Enter` (even inside search inputs/textareas) -> `{ type: "execute-active-search" }`
 * - `Escape` (when a modal/drawer is open) -> `{ type: "dismiss-active-drawer" }`
 */
export function resolvePaperLookupKeyAction(
  event: PaperLookupKeyEventLike,
  context?: PaperLookupKeyContext,
): PaperLookupKeyAction | null {
  if (!event || typeof event.key !== "string" || event.key.length === 0) {
    return null;
  }

  if (event.defaultPrevented === true || event.repeat === true) {
    return null;
  }

  if (isImeComposing(event)) {
    return null;
  }

  const alt = Boolean(event.altKey);
  const ctrl = Boolean(event.ctrlKey);
  const meta = Boolean(event.metaKey);
  const shift = Boolean(event.shiftKey);

  // 1. Alt+1..4 -> Workspace section tab navigation
  if (alt && !ctrl && !meta && !shift) {
    const directTab = ALT_DIGIT_TO_TAB[event.key];
    if (directTab) {
      return { type: "switch-tab", tab: directTab };
    }
    // Support macOS Option+1..4 where `event.key` yields a symbol (e.g. "¡", "™") while `event.code` is "Digit1".."Digit4".
    if (
      typeof event.code === "string" &&
      !/^[0-9a-z]$/i.test(event.key) &&
      ALT_CODE_TO_TAB[event.code]
    ) {
      return { type: "switch-tab", tab: ALT_CODE_TO_TAB[event.code] };
    }
  }

  // 2. Ctrl+Enter / Meta+Enter -> Execute active search (works even inside search <input> / <textarea>)
  if (event.key === "Enter" && (ctrl || meta) && !alt && !shift) {
    return { type: "execute-active-search" };
  }

  // 3. `/` -> Focus active search input when NOT inside an editable control and no Ctrl/Meta/Alt modifier is pressed
  if (event.key === "/" && !ctrl && !meta && !alt) {
    if (isEditableLookupTarget(event.target)) {
      return null;
    }
    return { type: "focus-search" };
  }

  // 4. Escape -> Dismiss active drawer or modal when open
  if (
    (event.key === "Escape" || event.key === "Esc") &&
    !ctrl &&
    !meta &&
    !alt &&
    !shift
  ) {
    if (hasOpenModalOrDrawer(event, context)) {
      return { type: "dismiss-active-drawer" };
    }
    return null;
  }

  return null;
}
