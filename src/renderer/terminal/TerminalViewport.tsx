import { shortcutMatches } from "../app/shortcuts";
import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { TerminalAPI } from "../../shared/terminal";
import { terminalError, type TerminalPort } from "./terminal-ui";

export function TerminalViewport({
  api, id, port, active, ready, reportError,
}: {
  api: TerminalAPI; id: string; port: TerminalPort; active: boolean; ready: boolean; reportError(message: string): void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<Terminal>(undefined);
  const wasActive = useRef(false);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const fit = new FitAddon();
    const terminal = new Terminal({
      fontFamily: 'Cascadia Mono, Consolas, "Microsoft YaHei UI", monospace',
      fontSize: 14, lineHeight: 1.14, scrollback: 3500,
      cursorBlink: true, cursorInactiveStyle: "outline", disableStdin: true,
      theme: { background: "#101d30", foreground: "#d7e8fb", cursor: "#9dc8ff",
        selectionBackground: "#345879", brightBlack: "#8093ac", black: "#111d2d",
        blue: "#85b8ff", cyan: "#6fdbdf", green: "#8dd8b6", red: "#f19291", yellow: "#edc580" },
    });
    view.current = terminal;
    terminal.loadAddon(fit);
    terminal.open(element);
    let frame = 0;
    const report = (error: unknown) => reportError(terminalError(error));
    const size = (columns: number, rows: number) => {
      port.size = { columns, rows };
      void api.resize(id, columns, rows).catch(report);
    };
    const resize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (element.clientWidth < 48 || element.clientHeight < 24) return;
        const dimensions = fit.proposeDimensions();
        if (!dimensions || dimensions.cols < 2 || dimensions.rows < 2) return;
        const columns = Math.min(1000, dimensions.cols), rows = Math.min(500, dimensions.rows);
        if (terminal.cols !== columns || terminal.rows !== rows) terminal.resize(columns, rows);
        else if (port.size?.columns !== columns || port.size.rows !== rows) size(columns, rows);
      });
    };
    port.write = (text) => terminal.write(text);
    if (port.pending) terminal.write(port.pending);
    port.pending = "";
    port.copy = () => {
      const selected = terminal.getSelection();
      if (selected) void api.copy(selected).catch(report);
    };
    port.paste = () => {
      if (terminal.options.disableStdin) return;
      void api.paste().then((text) => { if (text && view.current === terminal) terminal.paste(text); }).catch(report);
    };
    terminal.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown") return true;
      const copy=shortcutMatches("terminalCopy",event,true);
      if (!copy && !shortcutMatches("terminalPaste",event,true))return true;
      event.preventDefault();
      if (copy) port.copy?.();
      else port.paste?.();
      return false;
    });
    const enter = () => { void api.focus(true).catch(() => undefined); };
    const leave = (event: FocusEvent) => {
      if (!(event.relatedTarget instanceof Node) || !element.contains(event.relatedTarget)) void api.focus(false).catch(() => undefined);
    };
    element.addEventListener("focusin", enter);
    element.addEventListener("focusout", leave);
    const terminalInput = terminal.onData((text) => { void api.input(id, text).catch(report); });
    const terminalResize = terminal.onResize(({ cols, rows }) => size(cols, rows));
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    resize();
    return () => {
      view.current = undefined;
      port.write = port.copy = port.paste = undefined;
      cancelAnimationFrame(frame);
      observer.disconnect();
      element.removeEventListener("focusin", enter);
      element.removeEventListener("focusout", leave);
      if (element.contains(document.activeElement)) void api.focus(false).catch(() => undefined);
      terminalInput.dispose();
      terminalResize.dispose();
      terminal.dispose();
    };
  }, [api, id, port, reportError]);

  useEffect(() => {
    if (!view.current) return;
    view.current.options.disableStdin = !ready;
    if (active) wasActive.current = true;
    else if (wasActive.current) {
      // Hiding the host may not fire focusout; never leave menu shortcuts suppressed.
      wasActive.current = false;
      void api.focus(false).catch(() => undefined);
    }
    if (active && ready) view.current.focus();
    else if (host.current?.contains(document.activeElement) && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }, [active, ready, api]);

  return <div className="terminal-viewport" aria-label="终端输出" ref={host} />;
}
