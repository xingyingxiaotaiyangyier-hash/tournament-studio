import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Editor/agent atomic-write temp folders can be locked briefly; watching them
  // crashed the dev server on Windows (EBUSY), so they are not source files.
  server: { watch: { ignored: ['**/artifacts/**', '**/.*.tmpdir/**', '**/*.tmp'] } },
});
