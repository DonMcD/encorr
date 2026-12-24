# Stage 5: Discover, Plex and Single Sign-On Implementation Plan

**Goal:** A home page worth browsing, and sign-in with Plex or an OpenID Connect service.

**Spec:** `docs/superpowers/specs/2026-12-23-encorr-design.md`

## Findings
- Deezer's charts and genres work. Its new-release lists are empty for every genre tried.
- ListenBrainz lists fresh releases without a key, but with no popularity. Its bulk artist popularity call fills that gap. Ranked this way, nearly all of the top 40 were found on Deezer.

## Rules: Discover
- ListenBrainz's list is kept in memory for 6 hours. If a refresh fails, the old list stays.
- Only albums and EPs, one per artist, matched on Deezer by title and artist. Weak matches are left out.
- Deezer data keeps its 10-minute memory limit. New releases load separately, so the page never waits for them.
- Members see their own recent requests only.

## Rules: signing in
- An outside account is known by its provider and permanent ID, never by email. A matching email never joins two accounts: the person signs in and connects the other account themselves, confirming their password.
- Each attempt is tied to the browser that started it by a short-lived cookie, lasts 10 minutes, and works once.
- Plex: every sign-in checks that the account can reach the chosen server. The person's Plex token is used for that check and thrown away.
- OpenID Connect: authorization code with PKCE, state, nonce and signature checks. The issuer must use HTTPS, except on the same computer.
- New people can be allowed in, or need an invite. An invite can be used with either service.
- Groups can decide the role of accounts created through single sign-on, at each sign-in. Accounts that existed before keep their role. The last admin with a password is never demoted.
- A person cannot disconnect their only way in.

## Tasks
- [x] 1. Discover: server and page.
- [x] 2. Accounts from outside services: storage, attempts, connecting.
- [x] 3. Plex.
- [x] 4. OpenID Connect.
- [x] 5. Pages: sign-in buttons, settings, account connections.
- [x] 6. Tests, a real identity service in a container, and a browser check at both sizes.

## Added on request: groups and permissions
- Each person is in one group. The group sets permissions, a request limit and Lidarr defaults. Any permission can be allowed or refused for one person, and that wins over the group.
- Roles are replaced. Admins, Managers and Members become groups, and everyone keeps exactly what they could do before.
- The Admins group can do everything and cannot be changed or deleted. Only admins edit groups and sign-in settings.
- People with "Manage people" or "Invite people" cannot give more than they have, or act on someone who has more. Links they made stop working when they lose that power.
- Limits: the person's own, or none, or the group's.
- Lidarr options: the request, then the person, then the group, then everyone's defaults.
- Single sign-on groups map to Encorr groups, first match wins, and others get the default group.
- [x] 7. Groups and permissions on the server, with an upgrade from roles.
- [x] 8. Pages for groups and per-person permissions.
