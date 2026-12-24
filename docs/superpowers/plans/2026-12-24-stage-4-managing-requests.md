# Stage 4: Managing Requests Implementation Plan

**Goal:** Invite people, decide what they may do, approve or decline their requests, and hear about it in Discord or another service.

**Spec:** `docs/superpowers/specs/2026-12-23-encorr-design.md`

## Rules
- Invite links last 7 days and reset links 24 hours. Each works once. Only a hash is stored, and the secret sits after `#` in the address, so it never reaches a server log.
- A reset signs the person out everywhere. Disabled accounts cannot use one. Links stop working when the admin who made them is disabled or loses that role.
- Limits count albums and artists requested in the last N days. Declined, failed and cancelled requests do not count. Admins and managers have no limit.
- Auto-approve is off, albums only, or everything.
- Lidarr options apply in this order: the request, then the person's own defaults, then the global defaults.
- Approving or declining only works on a waiting request, so two managers cannot undo each other.
- Admins cannot disable, demote or delete themselves, and one admin with a password always remains.
- Notifications are saved first and retried, so a Discord outage loses nothing. Names and titles cannot mention anyone or add formatting.
- Notification addresses are secrets: stored encrypted and never shown again.
- Activity entries are kept for 180 days.

## Tasks
- [x] 1. Database changes, people, links and limits.
- [x] 2. Approve and decline, per-person defaults.
- [x] 3. Notifications with a retry queue.
- [x] 4. Pages: people, invites, join, approvals, notifications, new-member defaults, activity.
- [x] 5. Tests, and a browser check at both sizes.
