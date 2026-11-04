import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { TreemapPopoutRoot } from "./pages/TreemapPopout";
import "./styles.css";

// The pop-out Treemap window loads the same bundle with ?pop=treemap.
const pop = new URLSearchParams(window.location.search).get("pop");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {pop === "treemap" ? <TreemapPopoutRoot /> : <App />}
  </React.StrictMode>,
);
