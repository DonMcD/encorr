# A calmer, simpler interface

Approved in conversation on 2026-12-27.

**Why:** Encorr works but feels unpolished. It should feel calm and obvious, so people can use it without help.

## Approaches

| Approach | Trade-off | Outcome |
|---|---|---|
| Discover and the album page first, then the rest | The feel is judged before everything changes. The other pages only get the new colours at first | **Picked** |
| Everything at once | One change, but a wrong turn is expensive | Rejected |
| Colours and spacing only | Quick, but keeps the extra steps | Rejected |

One tap to request, or a confirmation: **one tap, with Undo**.

## What people get

- **Look:** the near-black from the brand guide, larger titles, more space, almost no outlines. Violet is for the main button and small highlights.
- **Discover:** a large title above the search box. Each row of suggestions is explained once.
- **Album and artist pages:** the cover's colours glow behind the top. Pressing anywhere on a song plays its clip.
- **Requesting:** one tap on an album, then the button becomes its status with a short Undo. Lidarr choices are behind "…". Whole artists still ask what to add.
- **Requests:** a simple list. Approve and Decline stay visible, the rest is behind "…".
- **Menu:** Discover, Requests, Account, and Server for those who may use it. Server holds People, Groups and all settings as tabs. (First built inside Account; changed at the user's request.)
- **Movement:** soft fades, sheets that slide, placeholder shapes while loading. None for people who ask for reduced motion.

**Not included:** a light theme, new features. Nothing is removed.

## My calls

- Undo has to be real. An approved request used to reach Lidarr within a second, so new requests now wait 10 seconds on the server, and Undo is offered for 8. The message to admins waits as well.
- Undo takes only yourself off a request, even for admins, so it never cancels someone else's.
- Joining a request that someone else made has no Undo.
- The number of requests left is shown under the button, because there is no confirmation to show it.

## Order

1. Shared look, menu, Discover, album page, one-tap requests. Then stop for the user's opinion.
2. Artist details, search results, Requests, Account, Settings, People, import and sign-in pages.
