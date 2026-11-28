import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = "http://localhost:4100";
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    proxy: {
      "/api": { target: api, rewrite: (p) => p.replace(/^\/api/, "") },
      "/socket.io": { target: api, ws: true },
    },
  },
});
