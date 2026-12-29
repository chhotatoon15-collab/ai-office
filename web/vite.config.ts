import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const webPort = Number(process.env.WEB_PORT ?? 5173);
const apiTarget = process.env.VITE_API_URL ?? "http://127.0.0.1:4100";

export default defineConfig({
  root: "web",
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: webPort,
    strictPort: true,
    proxy: { "/api": apiTarget },
  },
  build: { outDir: "dist", emptyOutDir: true },
});
