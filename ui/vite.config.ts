import path from "node:path"
import fs from "node:fs"
import { CHANGELOG } from "./src/core/changelog.js"
import { checkChangelog } from "./scripts/check-changelog.mjs"
import { lazyLocales } from "./scripts/lazy-locales.mjs"

checkChangelog(CHANGELOG, JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "../manifest.json"), "utf8")).version)
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"

// Build the extension pages and embedded viewer in ../popup.
export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss(), lazyLocales(), {
    name: "medialatch-classic-script-markup",
    transformIndexHtml: { order: "post", handler: html => html.replaceAll('<script  src="../lib/', '<script src="../lib/') },
  }],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  build: {
    outDir: path.resolve(import.meta.dirname, "../popup"),
    emptyOutDir: true,
    sourcemap: false,
    minify: true,
    target: "chrome120",
    cssCodeSplit: false,
    rollupOptions: {
      preserveEntrySignatures: "exports-only",
      output: {
        entryFileNames: chunk => chunk.name === "telegramAccount" ? "assets/telegram-account.js" : "assets/[name]-[hash].js",
        codeSplitting: { groups: [
          { name: "telegram-writer", test: /[\\/]@mtcute[\\/]core[\\/]tl[\\/]binary[\\/]writer\.js$/ },
          { name: "telegram-readers", test: /[\\/]@mtcute[\\/]core[\\/]tl[\\/](?:(?:binary|compat)[\\/]reader|inner-tl)\.js$/ },
          { name: "telegram-types", test: /[\\/]@mtcute[\\/]core[\\/]highlevel[\\/]types[\\/]/ },
          { name: "telegram-client", test: /[\\/]@mtcute[\\/]core[\\/]highlevel[\\/]/ },
        ] },
      },
      input: {
        telegramAccount: path.resolve(import.meta.dirname, "src/telegram-account.js"),
        preview: path.resolve(import.meta.dirname, "preview.html"),
        quick: path.resolve(import.meta.dirname, "quick.html"),
        popup: path.resolve(import.meta.dirname, "popup.html"),
      },
    },
  },
})
