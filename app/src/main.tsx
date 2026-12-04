import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { applyTheme, savedTheme } from "./lib/theme.ts";
import "./styles.css";

applyTheme(savedTheme());
createRoot(document.getElementById("root")!).render(<App />);
