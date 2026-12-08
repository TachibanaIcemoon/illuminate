import {
  moduleDefinition as terminalModuleDefinition,
  TerminalConsoleModuleWorkspace,
  getActiveTerminalSessionID,
  type ActiveTerminalSessionDetail,
  type TerminalConsoleModuleWorkspaceProps,
} from "./console";

export const terminalModuleDefinitions = [terminalModuleDefinition] as const;

export {
  terminalModuleDefinition,
  TerminalConsoleModuleWorkspace,
  TerminalConsoleModuleWorkspace as TerminalModuleWorkspace,
  getActiveTerminalSessionID,
  type ActiveTerminalSessionDetail,
  type TerminalConsoleModuleWorkspaceProps,
  type TerminalConsoleModuleWorkspaceProps as TerminalModuleWorkspaceProps,
};
