import type { IlluminateAPI } from "../shared/ipc";

declare global {
  interface Window {
    illuminate: IlluminateAPI;
  }
}

export {};
