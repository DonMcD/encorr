# Previews, similar artists, following and playlist import

Approved in conversation on 2026-12-26.

**Why:** Encorr should be a place to discover music, not only to request it.

## Approaches

Spotify import, the one choice with real alternatives:

| Approach | Trade-off | Outcome |
|---|---|---|
| Upload an exported file | No admin setup, any length. People export first, for example with Exportify | **Picked** |
| Connect Spotify | The admin needs Premium and their own Spotify app, reportedly limited to 5 people. Own playlists only | Rejected |
| Read Spotify's public web player | Paste a link, but unofficial, breakable and may miss songs | Rejected |

## What people get

1. **Similar artists:** a row at the bottom of an artist page, with status labels. If it cannot load, it is left out.
2. **Previews:** a play button beside songs on album pages and in search. One 30-second clip at a time. Songs without a clip have no button. Clips pass through Encorr, so browsers never contact Deezer.
3. **Following:** a Follow button on artist pages, separate from requesting. It never downloads anything. Encorr checks about once a day. New albums and EPs, not singles, appear in a "New from artists you follow" row on Discover, with a count of unseen ones in the menu. Only releases that come out after following count. The list is private and is on the Account page.
4. **Playlist import:** a page that takes a YouTube link or a Spotify file, up to 500 songs. Songs are matched and grouped by album. Albums already available or requested are marked, and unmatched songs are listed. Nothing is ticked at first. The chosen albums are requested together, under the usual permissions, approvals and limits. One-time, not a sync.

**Not included:** syncing playlists, private YouTube playlists, notifications about followed artists outside Encorr, other Spotify file formats.

## My calls

- Following is limited to 500 artists a person, so the daily check stays small.
- News lasts 60 days, then its details are deleted. It needs a title and picture stored for that time, as requests do. This belongs with the open question about Deezer's terms.
- An import runs in the background and is kept in memory for an hour. A restart loses it.
- The Spotify file is read in the browser. Only song, artist and album names are sent.
- An import that needs approval sends the admin one message, not one per album.
- The YouTube key is a setting for admins, encrypted like the others. Without one, the page offers Spotify files only.
- Import opens from the Requests page, because the phone menu is full.
