import { createRoot } from "react-dom/client";
import "./theme"; // first, so the page is never drawn in the wrong one
import "./index.css";
import App from "./App";

// Shavak was rebuilt while this tab was open: the pop-ups' file has a new name, so load the new page.
addEventListener("vite:preloadError", () => location.reload());

createRoot(document.getElementById("root")!).render(<App />);
