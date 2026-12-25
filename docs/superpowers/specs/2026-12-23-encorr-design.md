# Encorr: a Seer-style music request app for Lidarr

## Context

Seer lets people request movies and TV without touching Radarr or Sonarr. Encorr does the same for music and Lidarr. The main reason to build it is that Lidarr's search is poor, so **search quality is the feature that decides whether this succeeds**. It must also be safe to expose to the internet, support many users, work very well on phones, feel familiar to Seer users, and be distributable using free metadata.

The project folder is empty, so this is a new build.

**Decided by you:** new app rather than a Seerr fork; local, Plex and OIDC sign-in; live search through Deezer and MusicBrainz (changed on 2026-12-23 from a downloaded local index).
**Everything else below is my call** and open to change.

## Approaches considered for search

| Approach | Trade-off | Outcome |
|---|---|---|
| Live Deezer search, matched to MusicBrainz | Nothing to download, handles typos well. Rate limits, and Deezer's terms are a risk (below) | **Picked** |
| Prebuilt local index from MusicBrainz data | No rate limits, but a large download on every install | Rejected by the owner |
| Central search service | Hosting cost and a single point of failure | Rejected |

## Scope of version 1

- Search artists, albums/EPs/singles and popular songs. Lidarr has no song-level requests, so a song result requests its album and says so.
- Discover page, artist page, album page, request flow, request list, admin approval, user management, settings, setup wizard.
- In-app status, plus Discord and generic webhook notifications.

**Not in v1:** Jellyfin sign-in, email or push notifications, multiple Lidarr servers, playlist import, music playback, native apps.

**Would count as failure:** a non-technical user can't find a well-known album; requesting one album downloads an artist's whole discography; the Lidarr API key reaches a browser.

## Architecture

One Docker container (amd64 and arm64), with one `/config` volume.

- **Language:** TypeScript on Node 24, npm workspaces.
- **Server:** Fastify, with Zod validation on every route and an in-process job scheduler.
- **Web:** React + Vite, Tailwind, native dialogs, TanStack Query; can be added to a home screen (no offline mode).
- **App data:** Node's built-in SQLite with numbered migrations (`/config/encorr.db`).

```
apps/server/src/   auth/  search/  lidarr/  requests/  metadata/  jobs/  notifications/  settings/
apps/web/src/      pages/  components/  features/
packages/shared/   API schemas and types used by both sides
packages/eval/     test searches
.github/workflows/ ci.yml, release.yml
docker/            Dockerfile, example compose file
```

## Search (built first)

**As you type:** Encorr's server asks Deezer for artists, albums and songs, then re-ranks them by text match and popularity and merges duplicate editions. The browser never calls the search API directly.

**Getting the Lidarr ID:** when an album is picked, Encorr looks it up in MusicBrainz by barcode, then by title and artist. The result is `matched`, `not_found` or `busy`. A weak match counts as `not_found`, because the wrong download is worse than asking.

**When MusicBrainz is busy:** the request is still accepted. It is saved as "Finding album" and retried in the background, so nobody has to wait. If no match is found, the admin can pick the album by hand or paste a MusicBrainz link.

**Rate limits**
- Deezer: 45 calls per 5 seconds for the whole server (its reported limit is 50). A search uses 3, so about 3 new searches a second.
- MusicBrainz: one call at a time, just over a second apart, with retries.
- Repeated searches come from a 10-minute memory cache, and identical searches made together share one call.
- If one kind of result fails, the others still show.

**Deezer's terms:** API use is for approved developers and non-commercial purposes. The terms forbid local copies of metadata and any association with unauthorized downloading. Encorr stores no Deezer catalogue data beyond the short memory cache, and requests keep only MusicBrainz data once matched. This needs a decision before public release.

**Targets:** right answer first at least 85%, in the top 3 at least 95%, 95th percentile under 700 ms. `node packages/eval/src/run.ts --misses` runs the 128 test searches. CI uses recorded fakes, not the live service.

## Requests and Lidarr

**Status:** `pending → approved → sent → downloading → available`, plus `partially available`, `declined` and `failed`.

- **Requesting an album:** `POST /api/v1/album` with `foreignAlbumId` and the artist's `foreignArtistId`, `qualityProfileId`, `metadataProfileId` and `rootFolderPath`. New artists are added with none of their other albums monitored.
- **Requesting an artist:** the user picks studio albums, everything, or future releases, and sees the album count before confirming.
- **Duplicates:** a second request for the same album attaches to the first. Notifications go to the admin's Discord or webhook and name everyone who asked. Each person sees their own status in Encorr.
- **Lidarr down, or album not known to it yet:** the request stays queued with "Waiting for Lidarr" and retries with increasing delays. After 7 days it's marked failed and the admin is told.
- **Restarts:** sending is safe to repeat. Encorr checks whether the album is already in Lidarr before adding it.
- **Sync:** poll the queue every minute while requests are active, and scan the full library every 15 minutes.
- **Metadata profiles:** no warning is needed for single albums. Testing showed that Lidarr keeps a requested single even when the profile excludes singles. The profile does decide what a whole-artist request adds.

Confirmed against Lidarr 3.1.6: see `docs/superpowers/plans/2026-12-24-stage-3-core-loop.md`.

### Lidarr settings and defaults

The admin enters Lidarr's address and API key and presses **Test connection**. Encorr then reads Lidarr's options and shows them by name in dropdowns, so nobody types IDs or paths. This appears in the setup wizard and in Settings → Lidarr.

| Pulled from Lidarr | Default the admin sets in Encorr |
|---|---|
| Quality profiles | Quality profile for new requests |
| Metadata profiles | Metadata profile, with the release types it allows shown beside it |
| Root folders, with free space and their own Lidarr defaults | Root folder; choosing one offers to fill in that folder's Lidarr defaults |
| Tags | Tags added to requested artists, plus an optional tag naming the requester |

These choices are fixed options in Lidarr rather than lists to pull, so Encorr offers them directly:
- **Which albums to monitor** for an artist request: all albums or new releases only. Album requests always monitor only the requested album.
- **Whether to monitor new releases** by that artist later.
- **Whether to search immediately** after adding (on by default).

**How defaults apply**
- Order: a choice made on the request (if that user is allowed), then the person's default, then their group's, then the global default.
- Admins and managers can change the options on a request before approving it.
- If the artist is already in Lidarr, its existing profiles and folder are kept, and the request pop-up says so.

**Staying in sync**
- Options refresh when the settings page opens, hourly in the background, and through a **Refresh from Lidarr** button.
- If a default is deleted in Lidarr, Encorr warns the admin and holds affected requests. It never silently picks another profile.
- Encorr only reads these settings. Creating or editing profiles stays in Lidarr. The one exception is creating the requester tag, if that option is turned on.
- Ordinary users never see folder paths or Lidarr's address.

Reads use `/api/v1/qualityprofile`, `/metadataprofile`, `/rootfolder` and `/tag`. Confirmed against Lidarr 3.1.6.

## Accounts and security

**Groups and permissions:** each person is in one group, which sets their permissions, request limit and Lidarr defaults. Any permission can be allowed or refused for one person, and that wins over the group. Admins, Managers and Members exist from the start. The Admins group can do everything and cannot be changed. Nobody can give, or act on someone with, more access than they have.

- **Local:** Argon2id passwords, invite links that expire and work once, admin-issued reset links.
- **Plex:** PIN sign-in. Encorr confirms the account can access the configured Plex server before letting anyone in.
- **OIDC:** authorization code flow with PKCE, state and nonce checks. The service's groups can decide the Encorr group.
- **Linking accounts:** only while already signed in. Never automatic by matching email address, which could allow account takeover.
- **Admin safety:** at least one local admin must always exist.

**Protections for internet exposure**
- First-run setup requires a one-time code printed in the container log, so a stranger can't claim a new install.
- Random session tokens, stored hashed, in `HttpOnly`, `Secure`, `SameSite=Lax` cookies. Sessions can be viewed and revoked.
- Password attempts are limited by account, not by IP address, so nothing has to be set up behind a proxy. Browsers that have signed in before get their own allowance, so a stranger cannot lock someone out of them. A short server-wide limit covers new devices. Search is limited by account. Identical error messages for unknown user and wrong password.
- Every route requires sign-in unless explicitly listed as public, and a test enforces this. Permissions are checked on the server.
- Origin checks on all changes, a strict content security policy, and no third-party scripts.
- Lidarr, Plex and OIDC secrets are encrypted at rest and never returned by the API, even to admins.
- The image proxy only accepts artwork IDs, never URLs. Only admins can set service addresses.
- Forwarded IP headers are read only from private addresses, and the visitor's address is only shown in the activity log and device list. No limit or permission depends on it.
- The container runs as a non-root user. CI scans dependencies and images. Admin actions go to an audit log.

The docs will require HTTPS through a reverse proxy, with examples for Caddy, Nginx and Traefik.

## Interface

Follows Seer's layout and habits without copying its code, logo or name.

```
Desktop                                     Phone
┌────────┬───────────────────────────┐      ┌───────────────────┐
│ Encorr │ [ Search music...       ] │      │ [ Search music... ]│
│        ├───────────────────────────┤      ├───────────────────┤
│Discover│ Recent requests           │      │ Popular albums    │
│Requests│ [■] [■] [■] [■]           │      │ [■] [■] [■]→      │
│Users   │ Popular albums            │      │ New releases      │
│Settings│ [■✓] [■] [■⏳] [■]        │      │ [■] [■] [■]→      │
│        │ New releases              │      ├───────────────────┤
│ (user) │ [■] [■] [■] [■]           │      │ Home Search Reqs Me│
└────────┴───────────────────────────┘      └───────────────────┘
```

- **Dark theme first**, square album covers, round artist images, and Seer-like status badges that use an icon as well as colour.
- **Genres:** the search box also finds about 2,200 genres (names and artists from MusicBrainz, live). A genre's page ranks artists by how strongly people connect them with it and by ListenBrainz listeners, then shows their best-known albums from Deezer. MusicBrainz genre data is for non-commercial use, with credit.
- **Search:** results update as you type, `/` focuses the box, arrow keys work, and recent searches are saved.
- **Request pop-up:** a dialog on desktop, a bottom sheet on phones. Quality and folder choices appear only for users allowed to change them.
- **Discover:** recent requests, popular albums, new releases and genres. Popular music and genres come from Deezer. New releases come from ListenBrainz, ranked by how many people listen to the artist, because Deezer's list is empty. They load separately, so the page never waits for them.
- **For you:** each person gets their own albums and artists on Discover, worked out only from their own requests. Newer requests count more (halving every 90 days), and an artist request counts more than an album. Similar artists come from Deezer, and each suggestion says which request it came from. Nobody else sees the list. It is kept in memory for an hour, never saved.
- **Mobile:** 44px touch targets, safe-area support, no hover-only actions, no sideways page scrolling from 360px up.
- **Accessibility:** WCAG AA contrast, full keyboard use, reduced-motion support.
- Every page has designed loading, empty and error states.

## Build order

Each stage ends in something you can try. After approval, I first save this design to `docs/superpowers/specs/2026-12-23-encorr-design.md`, then write a detailed test-first plan for each stage as we reach it.

1. **Search proof:** live search, ID matching, test searches, and a bare search page. **Stop here for your review against the targets.**
2. **Foundation:** repo tooling, CI, Docker image, database, setup wizard, local accounts, roles, security defaults.
3. **Core loop:** app layout, search, artist and album pages, request pop-up, Lidarr connection with pulled profiles and defaults, status sync.
4. **Managing requests:** approvals, limits, auto-approve, users, invites, notifications, audit log.
5. **Discover, Plex and OIDC.**
6. **Release:** mobile and accessibility polish, security review, Deezer terms decision, docs, backup and upgrade testing, first public image.

The security review was done in stage 6 (2026-12-24). See the stage 6 plan for what it found.

## Verification

- **Search:** unit tests with fake services run in CI; the live test searches are run by hand before releases.
- **Unit and API tests (Vitest):** ranking, status changes, limits, permissions for each role on each route, encryption.
- **Lidarr:** tests against a fake server for errors and timeouts, plus a real Lidarr container to confirm that requesting one album monitors only that album. Also check that every profile, folder and tag appears in Encorr, that chosen defaults reach Lidarr on the added artist, that the override order holds, and that deleting a default in Lidarr triggers the warning.
- **End to end (Playwright):** setup → invite → sign in → misspelled search → request → approve → available. Runs at desktop, iPhone and Android sizes, with accessibility checks.
- **Sign-in:** OIDC against a test identity provider container; Plex against a fake, plus one manual check with your real account.
- **Security:** tests for access without sign-in, using another user's request IDs, cross-site requests, brute-force limits, and secrets in responses. Then `/security-review`.
- **Distribution:** fresh install from the example compose file on amd64 and arm64, an upgrade with existing data.

## Needed from you along the way

- Stage 1: review of the search results, and any searches Lidarr gets wrong that you want in the test set.
- Stage 3: a Lidarr test server, or approval to use a throwaway container.
- Stage 6: a GitHub repository for images, and a licence choice (I suggest MIT).
