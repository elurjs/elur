import { defineConfig } from "vitest/config";

const nodeMajor = Number(process.versions.node.split(".")[0]);

export default defineConfig({
    // History API SPA fallback:
    // - En desarrollo (`vite`):       Vite lo activa automáticamente.
    // - En producción (`vite preview`): Este bloque lo activa explícitamente.
    //
    // Si despliegas en nginx/Apache/etc., configura el servidor para que
    // responda con index.html a cualquier ruta no-archivo (ver README).
    appType: "spa",
    test: {
        environment: "happy-dom",
        // `vmThreads` throws ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING on Node 20.x.
        pool: nodeMajor >= 22 ? "vmThreads" : "threads",
        exclude: ["e2e/**", "node_modules/**", "dist/**"],
    },
});
