# Previews, Similar Artists, Following and Playlist Import: Implementation Plan

**Goal:** Let people hear, discover, follow and import music in Encorr.

**Spec:** `docs/superpowers/specs/2026-12-26-listen-follow-import-design.md`

**Architecture:** Each feature is its own server folder, registered in `app.ts`. Long work shares the existing background allowance for Deezer, so searches stay quick.

## Constraints
- Every route needs a sign-in and counts its Deezer calls against the person.
- Names always come from Deezer, never from the browser.
- No new dependencies. Tests use fakes.

## Review focus
- Safari asks for sound in parts, so the clip route must answer byte ranges.
- An album already listed when someone follows is not news, even if it came out that day.
- Two people following one artist at different times see different news.
- A quoted comma, a line break or a byte-order mark in a playlist file must not shift columns.
- A limit reached part-way through an import keeps what was requested and says so.

## Tasks
- [x] 1. Similar artists: `GET /api/artists/:id/similar` and the row.
- [x] 2. Previews: `previews.ts`, `GET /api/previews/:id`, `Track.preview`, one shared player in the browser.
- [x] 3. Following: migration, `follows/store.ts` (follow, unfollow, news, seen), `follows/check.ts` (daily check), routes, button, row, menu count, account list.
- [x] 4. One path for making requests, `requests/ask.ts`, used by single requests and imports.
- [x] 5. Import: `packages/shared/src/playlist.ts` (file reader), `import/youtube.ts`, `import/match.ts`, `import/jobs.ts`, routes, YouTube setting, page.
- [x] 6. Readme, full tests, and a browser check at both sizes.
