import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./ui/App.js";
import { AuthGate } from "./ui/AuthGate.js";
import "./ui/styles.css";
import "./ui/status.css";
import "./ui/studios.css";

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthGate>
      <App />
    </AuthGate>
  </React.StrictMode>,
);
