import { describe, expect, it } from "vitest";
import type { PaperLookupTabID } from "./PaperLookupWorkspace";
import {
  PAPER_LOOKUP_SHORTCUT_HINTS,
  getPaperLookupTabShortcutHint,
  isEditableLookupTarget,
  resolvePaperLookupKeyAction,
  type PaperLookupEventTargetLike,
  type PaperLookupKeyEventLike,
} from "./lookupKeyboardShortcuts";

describe("lookupKeyboardShortcuts", () => {
  describe("Alt+1..4 tab navigation shortcuts", () => {
    const tabCases: ReadonlyArray<{
      readonly key: string;
      readonly code: string;
      readonly macKey: string;
      readonly expectedTab: PaperLookupTabID;
    }> = [
      {
        key: "1",
        code: "Digit1",
        macKey: "¡",
        expectedTab: "web-lookup",
      },
      {
        key: "2",
        code: "Digit2",
        macKey: "™",
        expectedTab: "lookup",
      },
      {
        key: "3",
        code: "Digit3",
        macKey: "£",
        expectedTab: "matrix",
      },
      {
        key: "4",
        code: "Digit4",
        macKey: "¢",
        expectedTab: "citations",
      },
    ];

    it.each(tabCases)(
      "maps Alt+$key to switch-tab ($expectedTab)",
      ({ key, expectedTab }) => {
        expect(
          resolvePaperLookupKeyAction({
            key,
            altKey: true,
          }),
        ).toEqual({
          type: "switch-tab",
          tab: expectedTab,
        });
      },
    );

    it.each(tabCases)(
      "allows Alt+$key tab switching even when focus is inside a search <input> or <textarea>",
      ({ key, expectedTab }) => {
        expect(
          resolvePaperLookupKeyAction({
            key,
            altKey: true,
            target: { tagName: "INPUT", type: "search" },
          }),
        ).toEqual({
          type: "switch-tab",
          tab: expectedTab,
        });

        expect(
          resolvePaperLookupKeyAction({
            key,
            altKey: true,
            target: { tagName: "TEXTAREA" },
          }),
        ).toEqual({
          type: "switch-tab",
          tab: expectedTab,
        });
      },
    );

    it.each(tabCases)(
      "supports macOS Option+$key symbol output ($macKey) via physical $code",
      ({ macKey, code, expectedTab }) => {
        expect(
          resolvePaperLookupKeyAction({
            key: macKey,
            code,
            altKey: true,
          }),
        ).toEqual({
          type: "switch-tab",
          tab: expectedTab,
        });
      },
    );

    it("ignores plain digits without Alt and out-of-range Alt digits", () => {
      expect(resolvePaperLookupKeyAction({ key: "1" })).toBeNull();
      expect(resolvePaperLookupKeyAction({ key: "2" })).toBeNull();
      expect(resolvePaperLookupKeyAction({ key: "3" })).toBeNull();
      expect(resolvePaperLookupKeyAction({ key: "4" })).toBeNull();
      expect(
        resolvePaperLookupKeyAction({ key: "0", altKey: true }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({ key: "5", code: "Digit5", altKey: true }),
      ).toBeNull();
    });

    it("suppresses Alt+1..4 when Ctrl (AltGr), Meta, or Shift modifiers are also pressed", () => {
      expect(
        resolvePaperLookupKeyAction({
          key: "1",
          altKey: true,
          ctrlKey: true,
        }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({
          key: "2",
          altKey: true,
          metaKey: true,
        }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({
          key: "3",
          altKey: true,
          shiftKey: true,
        }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({
          key: "4",
          altKey: true,
          ctrlKey: true,
          shiftKey: true,
        }),
      ).toBeNull();
    });
  });

  describe("`/` quick search focus & editable-target suppression", () => {
    it("resolves `/` to focus-search on non-editable targets", () => {
      expect(resolvePaperLookupKeyAction({ key: "/" })).toEqual({
        type: "focus-search",
      });
      expect(
        resolvePaperLookupKeyAction({
          key: "/",
          target: { tagName: "DIV" },
        }),
      ).toEqual({ type: "focus-search" });
      expect(
        resolvePaperLookupKeyAction({
          key: "/",
          target: { tagName: "BUTTON" },
        }),
      ).toEqual({ type: "focus-search" });
      expect(
        resolvePaperLookupKeyAction({
          key: "/",
          target: { tagName: "BODY" },
        }),
      ).toEqual({ type: "focus-search" });
    });

    it("allows `/` after interacting with non-text inputs (e.g. checkbox/button) or readOnly/disabled controls", () => {
      expect(
        resolvePaperLookupKeyAction({
          key: "/",
          target: { tagName: "INPUT", type: "checkbox" },
        }),
      ).toEqual({ type: "focus-search" });
      expect(
        resolvePaperLookupKeyAction({
          key: "/",
          target: { tagName: "INPUT", type: "button" },
        }),
      ).toEqual({ type: "focus-search" });
      expect(
        resolvePaperLookupKeyAction({
          key: "/",
          target: { tagName: "INPUT", type: "text", readOnly: true },
        }),
      ).toEqual({ type: "focus-search" });
      expect(
        resolvePaperLookupKeyAction({
          key: "/",
          target: { tagName: "INPUT", type: "search", disabled: true },
        }),
      ).toEqual({ type: "focus-search" });
    });

    it("suppresses `/` inside editable <input>, <textarea>, <select>, and contentEditable elements", () => {
      const editableTargets: ReadonlyArray<{
        readonly label: string;
        readonly target: PaperLookupEventTargetLike;
      }> = [
        { label: "default <input>", target: { tagName: "INPUT" } },
        {
          label: "lowercase <input type='search'>",
          target: { tagName: "input", type: "search" },
        },
        {
          label: "<input type='text'>",
          target: { tagName: "INPUT", type: "text" },
        },
        {
          label: "<input type='number'> (year filter)",
          target: { tagName: "INPUT", type: "number" },
        },
        {
          label: "<input type='url'>",
          target: { tagName: "INPUT", type: "url" },
        },
        { label: "<textarea>", target: { tagName: "TEXTAREA" } },
        { label: "<select>", target: { tagName: "SELECT" } },
        {
          label: "isContentEditable=true",
          target: { tagName: "DIV", isContentEditable: true },
        },
        {
          label: "contentEditable='true'",
          target: { tagName: "DIV", contentEditable: "true" },
        },
        {
          label: "contentEditable='plaintext-only'",
          target: { tagName: "DIV", contentEditable: "plaintext-only" },
        },
        {
          label: "nested child <span> inside contentEditable host",
          target: {
            tagName: "SPAN",
            parentElement: {
              tagName: "DIV",
              isContentEditable: true,
            },
          },
        },
        {
          label: "ARIA role='searchbox' custom widget",
          target: { tagName: "DIV", role: "searchbox" },
        },
        {
          label: "ARIA role='textbox' via getAttribute",
          target: {
            tagName: "DIV",
            getAttribute: (name: string) =>
              name === "role" ? "textbox" : null,
          },
        },
      ];

      for (const { label, target } of editableTargets) {
        expect(
          isEditableLookupTarget(target),
          `Expected ${label} to be detected as editable`,
        ).toBe(true);
        expect(
          resolvePaperLookupKeyAction({ key: "/", target }),
          `Expected '/' to be suppressed for ${label}`,
        ).toBeNull();
      }
    });

    it("respects contentEditable='false' island inside an editable ancestor", () => {
      const nonEditableIsland: PaperLookupEventTargetLike = {
        tagName: "BUTTON",
        parentElement: {
          tagName: "DIV",
          contentEditable: "false",
          parentElement: {
            tagName: "DIV",
            contentEditable: "true",
          },
        },
      };
      expect(isEditableLookupTarget(nonEditableIsland)).toBe(false);
      expect(
        resolvePaperLookupKeyAction({ key: "/", target: nonEditableIsland }),
      ).toEqual({ type: "focus-search" });
    });

    it("suppresses `/` when Ctrl, Meta, or Alt modifiers are pressed, while supporting international Shift+7 -> `/`", () => {
      expect(
        resolvePaperLookupKeyAction({ key: "/", ctrlKey: true }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({ key: "/", metaKey: true }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({ key: "/", altKey: true }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({
          key: "/",
          ctrlKey: true,
          shiftKey: true,
        }),
      ).toBeNull();

      // International layouts (e.g. DE/FR/ES/Nordic) require Shift+7 to emit `key: "/"`:
      expect(
        resolvePaperLookupKeyAction({
          key: "/",
          code: "Digit7",
          shiftKey: true,
        }),
      ).toEqual({ type: "focus-search" });

      // US QWERTY Shift+/ emits `key: "?"`, which must not trigger focus-search:
      expect(
        resolvePaperLookupKeyAction({
          key: "?",
          code: "Slash",
          shiftKey: true,
        }),
      ).toBeNull();
    });
  });

  describe("Ctrl+Enter / Meta+Enter active search execution", () => {
    it("resolves Ctrl+Enter and Meta+Enter even inside search <input> and batch <textarea>", () => {
      expect(
        resolvePaperLookupKeyAction({
          key: "Enter",
          ctrlKey: true,
        }),
      ).toEqual({ type: "execute-active-search" });

      expect(
        resolvePaperLookupKeyAction({
          key: "Enter",
          metaKey: true,
        }),
      ).toEqual({ type: "execute-active-search" });

      expect(
        resolvePaperLookupKeyAction({
          key: "Enter",
          ctrlKey: true,
          target: { tagName: "INPUT", type: "search" },
        }),
      ).toEqual({ type: "execute-active-search" });

      expect(
        resolvePaperLookupKeyAction({
          key: "Enter",
          metaKey: true,
          target: { tagName: "TEXTAREA" },
        }),
      ).toEqual({ type: "execute-active-search" });
    });

    it("does not trigger execute-active-search on plain Enter or with Alt/Shift modifiers", () => {
      expect(
        resolvePaperLookupKeyAction({
          key: "Enter",
          target: { tagName: "INPUT", type: "search" },
        }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({
          key: "Enter",
          altKey: true,
        }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({
          key: "Enter",
          ctrlKey: true,
          altKey: true,
        }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({
          key: "Enter",
          ctrlKey: true,
          shiftKey: true,
        }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({
          key: "Enter",
          metaKey: true,
          shiftKey: true,
        }),
      ).toBeNull();
    });
  });

  describe("Escape drawer & modal dismissal", () => {
    it("resolves Escape to dismiss-active-drawer when drawer/modal state is open (via event or context)", () => {
      expect(
        resolvePaperLookupKeyAction({
          key: "Escape",
          hasOpenDrawer: true,
        }),
      ).toEqual({ type: "dismiss-active-drawer" });

      expect(
        resolvePaperLookupKeyAction({
          key: "Escape",
          isDrawerOpen: true,
        }),
      ).toEqual({ type: "dismiss-active-drawer" });

      expect(
        resolvePaperLookupKeyAction({
          key: "Escape",
          hasOpenModal: true,
        }),
      ).toEqual({ type: "dismiss-active-drawer" });

      expect(
        resolvePaperLookupKeyAction(
          {
            key: "Escape",
            target: { tagName: "INPUT", type: "search" },
          },
          { hasOpenDrawer: true },
        ),
      ).toEqual({ type: "dismiss-active-drawer" });
    });

    it("detects open ARIA dialog/modal ancestry when explicit boolean context is omitted", () => {
      expect(
        resolvePaperLookupKeyAction({
          key: "Escape",
          target: {
            tagName: "BUTTON",
            parentElement: {
              tagName: "SECTION",
              role: "dialog",
            },
          },
        }),
      ).toEqual({ type: "dismiss-active-drawer" });

      expect(
        resolvePaperLookupKeyAction({
          key: "Escape",
          target: {
            tagName: "DIV",
            closest: (selector: string) =>
              selector.includes("aria-modal") ? {} : null,
          },
        }),
      ).toEqual({ type: "dismiss-active-drawer" });
    });

    it("returns null for Escape when no modal or drawer is open", () => {
      expect(resolvePaperLookupKeyAction({ key: "Escape" })).toBeNull();
      expect(
        resolvePaperLookupKeyAction({
          key: "Escape",
          hasOpenDrawer: false,
        }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction(
          {
            key: "Escape",
            target: {
              tagName: "BUTTON",
              parentElement: { tagName: "SECTION", role: "dialog" },
            },
          },
          { hasOpenDrawer: false },
        ),
      ).toBeNull();
    });

    it("ignores OS-reserved modified Escape shortcuts (Ctrl+Esc, Alt+Esc, Meta+Esc, Shift+Esc)", () => {
      expect(
        resolvePaperLookupKeyAction({
          key: "Escape",
          hasOpenDrawer: true,
          ctrlKey: true,
        }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({
          key: "Escape",
          hasOpenDrawer: true,
          altKey: true,
        }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({
          key: "Escape",
          hasOpenDrawer: true,
          metaKey: true,
        }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({
          key: "Escape",
          hasOpenDrawer: true,
          shiftKey: true,
        }),
      ).toBeNull();
    });
  });

  describe("IME composition, repeat, and defaultPrevented guards", () => {
    it("suppresses all shortcuts during CJK IME composition", () => {
      const imeVariants: readonly Partial<PaperLookupKeyEventLike>[] = [
        { isComposing: true },
        { nativeEvent: { isComposing: true } },
        { keyCode: 229 },
        { nativeEvent: { keyCode: 229 } },
      ];

      for (const ime of imeVariants) {
        expect(
          resolvePaperLookupKeyAction({
            key: "Enter",
            ctrlKey: true,
            ...ime,
          }),
        ).toBeNull();
        expect(
          resolvePaperLookupKeyAction({
            key: "Escape",
            hasOpenDrawer: true,
            ...ime,
          }),
        ).toBeNull();
        expect(
          resolvePaperLookupKeyAction({
            key: "/",
            ...ime,
          }),
        ).toBeNull();
        expect(
          resolvePaperLookupKeyAction({
            key: "1",
            altKey: true,
            ...ime,
          }),
        ).toBeNull();
      }

      expect(
        resolvePaperLookupKeyAction({
          key: "Process",
          ctrlKey: true,
        }),
      ).toBeNull();
    });

    it("suppresses events that were already handled (defaultPrevented) or auto-repeated", () => {
      expect(
        resolvePaperLookupKeyAction({
          key: "1",
          altKey: true,
          defaultPrevented: true,
        }),
      ).toBeNull();
      expect(
        resolvePaperLookupKeyAction({
          key: "Enter",
          ctrlKey: true,
          repeat: true,
        }),
      ).toBeNull();
    });
  });

  describe("PAPER_LOOKUP_SHORTCUT_HINTS catalog", () => {
    it("exports concise Chinese labels, shortcut badges, and ARIA keyshortcuts for all 7 actions", () => {
      expect(PAPER_LOOKUP_SHORTCUT_HINTS).toHaveLength(7);

      const ids = new Set(PAPER_LOOKUP_SHORTCUT_HINTS.map((h) => h.id));
      expect(ids.size).toBe(7);

      for (const hint of PAPER_LOOKUP_SHORTCUT_HINTS) {
        expect(hint.badge.length).toBeGreaterThan(0);
        expect(hint.keys.length).toBeGreaterThan(0);
        expect(hint.macBadge.length).toBeGreaterThan(0);
        expect(hint.ariaKeyShortcuts.length).toBeGreaterThan(0);
        expect(hint.label).toMatch(/[\u4e00-\u9fff]/);
        expect(hint.description).toMatch(/[\u4e00-\u9fff]/);
        expect(hint.tooltip).toContain(hint.badge);
      }

      const tabs: readonly PaperLookupTabID[] = [
        "web-lookup",
        "lookup",
        "matrix",
        "citations",
      ];
      tabs.forEach((tab, index) => {
        const hint = getPaperLookupTabShortcutHint(tab);
        expect(hint.tab).toBe(tab);
        expect(hint.badge).toBe(`Alt+${index + 1}`);
        expect(hint.ariaKeyShortcuts).toBe(`Alt+${index + 1}`);
      });
    });
  });
});
