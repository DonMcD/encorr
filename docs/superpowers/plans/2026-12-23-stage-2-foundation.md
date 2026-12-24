# Stage 2: Foundation Implementation Plan

**Goal:** A container you can start, claim with a one-time code, sign in to, and search from, with the security defaults in place.

**Spec:** `docs/superpowers/specs/2026-12-23-encorr-design.md`

**Changes from the spec:** Node's built-in SQLite and Argon2 replace Drizzle and native add-ons. Lidarr's step in the setup wizard arrives with stage 3, and invites and user management with stage 4.

## Global Constraints

- Node 24.7 or newer. No compiled dependencies.
- Every route needs sign-in unless it is marked public. A test checks every registered route.
- Passwords: Argon2id, at least 10 characters. Session tokens are stored hashed.
- Unknown email and wrong password give the same answer and take similar time.
- At least one active local admin always exists.
- The browser loads nothing from other sites. Artwork goes through Encorr by artwork ID only.
- The container runs as a non-root user and keeps all state in `/config`.

## Review Focus

- Someone finds a new install before its owner does: useless without the code from the log.
- Two people submit setup at the same moment: only one admin is created.
- Plain HTTP on a home network must still allow sign-in, while HTTPS always gets `Secure` cookies.
- A faked `X-Forwarded-For` header must not get around the sign-in limit.
- Changing a password signs out every other device.

## Tasks

- [x] 1. `config.ts`, `db.ts`, `secrets.ts`: settings from the environment, numbered migrations, AES-256-GCM encryption for saved secrets.
- [x] 2. `auth/passwords.ts`, `auth/throttle.ts`, `auth/store.ts`: hashing, attempt limits, users, sessions, audit entries.
- [x] 3. `app.ts`, `auth/routes.ts`: default-deny access, roles, origin check, security headers, setup, sign-in, sign-out, password change, session list.
- [x] 4. `artwork.ts`: image route that only accepts artwork IDs.
- [x] 5. `apps/web`: setup, sign-in, search and account pages, for desktop and phone.
- [x] 6. Docker image, example compose file, CI and README.
- [x] 7. Check it for real: tests, browser at both sizes, and a container started from scratch and restarted.
