import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // Electron apre l'interfaccia tramite file://: gli asset devono essere relativi all'HTML.
  base: "./",
  plugins: [react()],
  build: {
    outDir: "dist-renderer",
    emptyOutDir: true,
  },
  test: {
    environment: "node",
    include: ["electron/**/*.test.ts"],
  },
});
