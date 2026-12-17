export type UpdateChannel = "alpha" | "beta" | "stable";
export type UpdateAction = "check" | "download" | "cancel" | "install";
export type UpdateStatus = {
  phase: "disabled" | "idle" | "checking" | "latest" | "available" | "downloading" | "ready" | "installing" | "error";
  channel: UpdateChannel;
  autoCheck: boolean;
  kind?: "installer" | "portable";
  checkedAt?: number;
  version?: string;
  bytes?: number;
  progress?: number;
  notes?: string;
  error?: string;
};

export function channelFor(version:string):UpdateChannel {
  return version.includes("-alpha") ? "alpha" : version.includes("-beta") ? "beta" : "stable";
}

export function hasUpdate(status?:UpdateStatus) {
  return !!status?.version && ["available","downloading","ready","installing","error"].includes(status.phase);
}
