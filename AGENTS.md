# Musō build rules

Process for every feature and fix in this repo. Follow the steps in order — don't skip.

## 1. Analyze
- Restate the ask in one sentence; list the files/components it touches.
- Match existing patterns first (storage shape, API conventions, component structure) before inventing new ones.
- Call out risks up front: OpenRouter credit cost, data migration, security surface, performance at scale.

## 2. Implement
- Smallest clean change consistent with the codebase; no dead code, no speculative flexibility.
- Secrets only via environment (`.env` locally, stack env in Docker) — never baked into the image or repo.

## 3. Test
- `npm run typecheck -w client` and `npm run build -w client`. The server serves `client/dist`, so **client changes require a rebuild**; server changes require a restart.
- Server/API work is tested against a **mock OpenRouter**, never the real key:
  - mock on `localhost:5199`; run a throwaway instance with
    `MUSO_DATA_DIR=<temp dir> PORT=<spare port> OPENROUTER_BASE_URL=http://localhost:5199 OPENROUTER_API_KEY=sk-fake-test`.
  - `server/data/` is the user's live library — never pollute it with tests.
- UI changes: verify in a real browser. Real key presses for editor interactions (synthetic `select` events do not trigger React `onSelect`).
- Tests that touch votes/analytics must end net-zero.

## 4. Review — security & best practices
- **Security**: path parameters for files go through `path.basename` + an extension allowlist; auth attempts are rate-limited and compared timing-safely; request bodies are size-limited and validated; never forward arbitrary client URLs to providers (data-URL allowlists only); no secrets in logs, images, or error messages.
- **Performance at library scale** (hundreds → thousands of images):
  - Small views never load full-size images. Use the `/api/thumb/*` thumbnail endpoint; full-size bytes only for the lightbox, stage hero, zoom viewer, and downloads.
  - Every `<img>` in a list gets `loading="lazy" decoding="async"`; grid cards use `content-visibility: auto`.
  - `/api/history` is paginated (`limit`/`offset`); the client loads more progressively instead of fetching everything.
- **A11y**: new interactive elements get labels, visible focus, and a keyboard path.
- **Errors**: user-facing failures via `notify`/toast; server failures via `ApiError` with a clear message.

## 5. Ship
- One logical commit per feature/fix with a clear message, then `git push` to `origin main`.
- Never commit `.env`, `server/data/`, `node_modules`, or `client/dist`.
- Changes that affect the Docker image are verified with a real `docker build` before shipping.
- Update the README when user-facing behavior changes.
