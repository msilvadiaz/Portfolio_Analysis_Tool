import { defineConfig } from "@playwright/test";
const baseURL = "http://localhost:4193";
export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.mjs",
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: {
    command: "npm run dev -- --port 4193 --strictPort",
    url: baseURL,
    env: {
      VITE_SUPABASE_URL: baseURL,
      VITE_SUPABASE_PUBLISHABLE_KEY: "fixture",
      VITE_BASE_PATH: "/",
    },
  },
});
