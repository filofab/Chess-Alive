// The page shown in the XREAL glasses (opened as /panel from the hub). It only displays the game: the iPhone decides.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Panel } from "./Panel";
import "./panel.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Panel />
  </StrictMode>
);
