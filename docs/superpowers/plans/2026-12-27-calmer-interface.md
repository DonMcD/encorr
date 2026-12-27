# Calmer interface: plan for step 1

**Goal:** the new look and one-tap requests on Discover and the album page, ready to be judged.

**Spec:** [design](../specs/2026-12-27-calmer-interface-design.md)

## Review focus

- Undo pressed as the request is being sent: refused with a clear message, never half cancelled.
- An admin undoing a request that someone else has joined: the other person keeps it.
- Undo gives back a request that counted towards the limit.
- A restart during the wait: the request and the message to admins still go out.
- The keyboard and screen readers: focus is not lost when the button is replaced.

## Tasks

- [x] **Server** (`requests/store.ts`, `requests/routes.ts`, `notifications/notify.ts`, `app.ts`): `NewRequest.holdMs`, `requests.undo(id, userId): boolean`, `POST /api/requests/:id/undo`, `undo: boolean` in the answer to `POST /api/requests`, `notifier.add(event, request, waitMs)` and `notifier.forget(requestId)`, `AppOptions.undoMs` (10 seconds). Tests in `requests.test.ts` for each line above.
- [x] **Shared look** (`index.css`, `ui.tsx`, `components.tsx`): colours, buttons, sheets, pictures that fade in.
- [x] **Menu** (`App.tsx`, `AccountPage.tsx`): three items, with People and Settings linked from Account.
- [x] **Discover** (`SearchPage.tsx`, `Discover.tsx`): title, rows, shorter labels.
- [x] **Album page** (`MusicPages.tsx`, `RequestButton.tsx`, `RequestDialog.tsx`, `preview.tsx`): glow, song rows, one-tap request, placeholder.
- [x] **Check:** all tests, types, build, and a browser run at 1280 and 390 px with real Deezer data.
