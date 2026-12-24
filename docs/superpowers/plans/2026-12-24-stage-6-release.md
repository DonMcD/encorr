# Stage 6: release

**Goal:** Encorr is safe to open to the internet, documented, and ready to publish.

## Security review (2026-12-24)

All server code was read again, and a running copy was attacked: path climbing, cross-site changes, forged addresses, broken and huge input, floods and half-sent requests.

| Found | Fixed by |
|---|---|
| One member could use up the server's whole Deezer allowance and stop search for everyone | Each person gets 24 of the 45 calls in 5 seconds |
| Half-sent requests were never closed | Cut off after 15 s (headers) or 30 s (whole request), checked every 5 s |
| Pictures and Lidarr answers of any size were read into memory | Reading stops at 2 MB and 250 MB |
| One unreadable notification address blocked all notifications | It is dropped with a message in the log |
| Nobody was told when a waiting request was removed from Lidarr | It counts as a problem and is sent |
| Search engines could list the site | `X-Robots-Tag: noindex` |
| Known weakness in the base image's busybox | System packages are updated during the build |

Accepted, and explained in `docs/internet.md`:
- 50 wrong passwords in 15 minutes pause password sign-in for that account, even when a stranger does it.
- People who may change settings choose addresses the server connects to.

## Done

- [x] Security review, fixes and tests
- [x] Recent searches (on the device, gone after signing out), arrow keys, page titles, skip link, home-screen icons
- [x] Accessibility check (axe, WCAG 2.2 AA) of every page at 1280 and 360 px
- [x] Caddy, Nginx and Traefik examples, each run with Encorr
- [x] Copy of the database before each upgrade
- [x] Backup, restore, upgrade from stage 4 and going back, all in containers
- [x] Images for amd64 and arm64 start
- [x] Release workflow

## Needs a decision

- [ ] Deezer's terms
- [x] Licence: MIT
- [ ] GitHub repository, then the first run of both workflows and the first public image
