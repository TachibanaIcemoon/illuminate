import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import App from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import "./styles/tokens.css";
import "./styles/app.css";
import "./styles/workbench.css";
import "./styles/illuminate.css";
import "./styles/motion.css";
import "./styles/focus.css";
import "./styles/agent.css";
import "./styles/desktop.css";
import "./styles/material.css";

const root = document.getElementById("root");

if (!root) {
  throw new Error("illuminate renderer root element is missing.");
}

createRoot(root).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
