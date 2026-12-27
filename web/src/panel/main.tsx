// The page shown in the XREAL glasses: opened as /panel from the hub, or as panel.html#pc by the app on the same
// computer. It only displays the game: the app decides.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Panel } from "./Panel";
import "./panel.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Panel />
  </StrictMode>
);
