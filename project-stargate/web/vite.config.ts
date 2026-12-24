import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
export default defineConfig({
  // Relative addresses, so the same build works in any folder on any domain.
  base: "./",
  plugins: [react()],
  resolve: { alias: { "@shared": fileURLToPath(new URL("../supabase/functions/_shared", import.meta.url)) } },
  server: { fs: { allow: [".."] } },
});
