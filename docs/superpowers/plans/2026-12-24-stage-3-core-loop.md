# Stage 3: Core Loop Implementation Plan

**Goal:** Connect Lidarr, choose defaults from its real settings, open an album or artist, request it, and see its status change.

**Spec:** `docs/superpowers/specs/2026-12-23-encorr-design.md`

**What testing a real Lidarr (3.1.6) showed**
- Adding an album with `monitor: none` leaves nothing monitored, including that album. Adding it with `albumsToMonitor: [id]` monitors only that album.
- An album Lidarr already lists cannot be added again. It has to be switched on with `PUT /album/monitor`.
- A single excluded by the metadata profile stays after later refreshes, so no warning is needed.
- Lidarr's own lookup works as a backup when MusicBrainz is busy.

## Rules
- Requesting one album never monitors or downloads anything else, even when the artist was switched off in Lidarr.
- The Lidarr key never leaves the server. Changing the address means entering the key again.
- Members see only their own requests, and never see folder paths or Lidarr's address.
- A request is saved at once. Matching and sending happen in the background and survive restarts.
- Existing artists keep their Lidarr profile and folder.
- If a chosen default disappears from Lidarr, requests wait and the admin sees why.

## Tasks
- [x] 1. `lidarr/client.ts`, `lidarr/settings.ts`: connection, options, saved defaults.
- [x] 2. `requests/store.ts`, `requests/worker.ts`: saved requests, matching, sending, retries, status sync.
- [x] 3. Routes for settings, album and artist details, and requests.
- [x] 4. Pages: album, artist, request pop-up, requests, Lidarr settings, status badges.
- [x] 5. Check against the throwaway Lidarr and in a browser at both sizes.

Approving and declining, limits, per-user defaults and notifications are stage 4. Until then, requests from members wait as pending.
