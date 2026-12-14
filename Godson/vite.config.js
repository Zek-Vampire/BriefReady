import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "BRIEFREADY_");
  return {
    resolve: { dedupe: ["react", "react-dom"] },
    server: {
      fs: { allow: [".."] },
      proxy: { "/api/": env.BRIEFREADY_WORKER_URL || "http://127.0.0.1:8787" },
    },
  };
});