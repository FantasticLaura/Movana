import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "maplibre-gl/dist/maplibre-gl.css";
import "./styles.css";
import App from "./App";

// Fit the 844px-tall phone frame into short desktop windows
function fitPhone() {
  const s = window.innerWidth >= 600 ? Math.min(1, (window.innerHeight - 32) / 844) : 1;
  document.documentElement.style.setProperty("--phone-scale", String(Math.max(0.5, s)));
}
fitPhone();
window.addEventListener("resize", fitPhone);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
