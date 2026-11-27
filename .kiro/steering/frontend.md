---
inclusion: fileMatch
fileMatchPattern: "frontend/**"
---
# Frontend rules (Next.js App Router, TypeScript, Tailwind)

- Route pages in `src/app/` are Server Components that only read params; interactive code is in `src/components/` with `'use client'`.
- The browser calls only its own origin (`/api/*`, `/health`). Backend access goes through `src/server/backend-proxy.ts`. Never add `NEXT_PUBLIC_` backend URLs or secrets.
- Show only data returned by the API. No placeholder scores, runs or evidence. Empty, loading and error states are required for every panel.
- Label claims honestly in the UI: model-estimated confidence, AI-inferred links, unverified evaluations, correlation is not causation, protocol-stub runs.
- New UI needs Vitest coverage; user workflows need a Playwright test in `e2e/`. Run `npm run typecheck`, `npm test` and `npm run build`.
