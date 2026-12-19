import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiBaseUrl = env.VITE_API_BASE_URL ?? "";

  return {
    plugins: [react()],
    server: {
      proxy: {
        "/health": {
          target: "http://127.0.0.1:3000",
          changeOrigin: true,
        },
        "/shelters": {
          target: "http://127.0.0.1:3000",
          changeOrigin: true,
        },
        "/stock": {
          target: "http://127.0.0.1:3000",
          changeOrigin: true,
        },
        "/plans": {
          target: "http://127.0.0.1:3000",
          changeOrigin: true,
        },
        "/runs": {
          target: "http://127.0.0.1:3000",
          changeOrigin: true,
        },
      },
    },
    define: {
      "import.meta.env.VITE_API_BASE_URL": JSON.stringify(apiBaseUrl),
      "import.meta.env.VITE_DEMO_MODE": JSON.stringify(
        env.VITE_DEMO_MODE ?? "",
      ),
    },
  };
});
