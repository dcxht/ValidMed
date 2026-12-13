import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Both / and /test/ must use the same exam markup to match the shared script.
const examPage = new URL('./public/test/index.html', import.meta.url)
export default defineConfig({
  plugins: [react(), {
    name: 'validmed-exam-page',
    transformIndexHtml: {
      order: 'post',
      handler(html, { path }) {
        return path === '/index.html' || path === '/' ? readFileSync(examPage, 'utf8') : html
      },
    },
  }],
})
