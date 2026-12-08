import { getCurrentWindow } from "@tauri-apps/api/window";

export type Theme = "dark" | "light";

export function savedTheme(): Theme {
  return localStorage.getItem("theme") === "light" ? "light" : "dark";
}

export function applyTheme(theme: Theme): void {
  localStorage.setItem("theme", theme);
  document.documentElement.classList.toggle("dark", theme === "dark");
  getCurrentWindow().setTheme(theme).catch(console.error); // title bar
}
