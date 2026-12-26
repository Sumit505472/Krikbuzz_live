import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [react(), tailwindcss(), VitePWA({
    registerType: "prompt",
    injectRegister: false,
    devOptions: { enabled: false },
    manifest: {
      name: "Krikbuzz Live", short_name: "Krikbuzz", display: "standalone",
      background_color: "#070D17", theme_color: "#16D96B", start_url: "/", scope: "/",
      icons: [
        { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
        { src: "/maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
    workbox: {
      cacheId: "krikbuzz-shell-v1",
      globPatterns: ["**/*.{html,js,css,woff2,webp}", "krikbuzz.svg", "icon-180.png"],
      navigateFallback: "/index.html",
      navigateFallbackAllowlist: [/^\/(?:index\.html)?(?:\?.*)?$/],
      cleanupOutdatedCaches: true,
      clientsClaim: true,
      skipWaiting: false,
    },
  })],
});
