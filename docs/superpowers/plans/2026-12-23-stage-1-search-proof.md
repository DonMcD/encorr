# Stage 1: Search Proof Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Superseded on 2026-12-23:** the local index was dropped in favour of live Deezer and MusicBrainz search. See the design document. Kept for history only.

**Goal:** Prove that a local index built from MusicBrainz data finds the right music, fast, even when the search is misspelled.

**Architecture:** The indexer streams each dump into a compact intermediate file, adds ListenBrainz popularity, and writes one read-only SQLite file. The query engine finds candidates with FTS5 and re-ranks them in TypeScript. A small server and page let a person try it.

**Tech Stack:** Node 24 (runs TypeScript directly), `node:sqlite`, npm workspaces, Vitest, Fastify, Zod.

**Spec:** `docs/superpowers/specs/2026-12-23-encorr-design.md`

## Global Constraints

- Right answer in top 3: at least 95%. Right answer first: at least 85%.
- 95th percentile response: under 150 ms.
- Compressed download under 1 GB; on disk under 3 GB.
- At least 100 test searches.
- Only CC0 MusicBrainz fields: no tags, genres, ratings or annotations.
- Search never calls an outside service while someone types.
- Identify as `Encorr/<version>` to outside services, with no personal details.
- Dumps and built indexes live in `data/`, which is ignored by git.

## Review Focus

- Empty, one-letter or punctuation-only searches return quickly with no error, though "!!!" must still find the band.
- FTS syntax typed by a user (`"`, `*`, `AND`, `-`) is treated as text.
- Non-Latin searches (Japanese, Korean, Cyrillic) find names and aliases.
- Very long input is cut to 200 characters rather than slowing the server.
- Common words ("the", "love") stay within the response target.

## Tasks

### Task 1: Project setup and text folding

**Files:** Create `package.json`, `tsconfig.json`, `.gitignore`, `packages/shared/src/fold.ts`; test `packages/shared/src/fold.test.ts`

**Produces:** `fold(text: string): string` and `trigrams(folded: string): string[]`

- [ ] Test: `fold('Björk')==='bjork'`, `fold('Sigur Rós')==='sigur ros'`, `fold('AC/DC')==='ac dc'`, `fold('Beyoncé')==='beyonce'`, `fold("Guns N' Roses")==='guns n roses'`, `fold('MØ')==='mo'`, `fold('!!!')==='!!!'`, `fold('椎名林檎')==='椎名林檎'`
- [ ] Run and see it fail, implement, run and see it pass.

### Task 2: Extract compact records from the dumps

**Files:** Create `packages/indexer/src/extract.ts`, `packages/indexer/src/records.ts`; test `records.test.ts`

**Produces:**
- `toArtist(json): ArtistRecord` with `{mbid, name, sortName, aliases, disambiguation, type, country}`
- `toAlbum(json): AlbumRecord` with `{mbid, title, aliases, artistCredit, artistMbids, primaryType, secondaryTypes, firstReleaseDate, disambiguation}`

- [ ] Test both with a trimmed real record. Assert that tags, genres and ratings are absent and that a multi-artist credit joins correctly, as in "Queen & David Bowie".
- [ ] Implement. Decompress in a child process and read line by line, never holding a dump in memory. Artists and albums run as separate parallel processes.
- [ ] Run on the real dumps and check the record counts are plausible.

### Task 3: Popularity

**Files:** Create `packages/indexer/src/popularity.ts`; test `popularity.test.ts`

**Produces:** `fetchPopularity(kind, mbids, opts): AsyncIterable<{mbid, listeners}>`

- [ ] Test against a fake server: batches correctly, obeys rate-limit headers, retries 429 and 5xx, and resumes from its checkpoint after a restart.
- [ ] Implement, then run it in the background.

### Task 4: Build the index

**Files:** Create `packages/indexer/src/build.ts`; test `build.test.ts`

**Produces:** `search.db` with `item(id, kind, mbid, title, artist, artist_mbid, type, secondary, year, disambiguation, popularity)`, FTS tables for words and trigrams, and `meta(schema_version, built_at, source_dump)`

- [ ] Test with about 20 records: each is findable by name, alias and artist+title, and `meta` is filled in.
- [ ] Implement. Songs come from the canonical dump, limited to popular ones and linked to their album.
- [ ] Build from the real data and record size, compressed size and build time.

### Task 5: Query engine

**Files:** Create `apps/server/src/search/engine.ts`, `apps/server/src/search/rank.ts`; tests beside each

**Produces:** `createSearch(dbPath): { search(q: string, limit?: number): SearchResult; close(): void }`, where `SearchResult` is `{top, artists, albums, songs, tookMs}`

- [ ] Test ranking: exact beats fuzzy, popular beats obscure at equal similarity, studio album beats live album, and "radiohed in rainbow" finds In Rainbows.
- [ ] Test every Review Focus line.
- [ ] Implement: exact and prefix candidates first, trigram candidates only when those are weak, then re-rank.

### Task 6: Test searches and measurement

**Files:** Create `packages/eval/queries.json`, `packages/eval/src/run.ts`

- [ ] Write at least 100 searches **before tuning**, with expected MBIDs taken from the data. Cover typos, partial words, artist+album, accents, non-English names, "The" prefixes and ambiguous titles.
- [ ] Hold back a third of them. Tune only on the rest and report both scores, so the result isn't just tuned to the test.
- [ ] Report top-1, top-3 and 95th percentile time per category. Run accuracy checks in parallel, but measure timing alone on an otherwise idle engine.

### Task 7: Page to try it

**Files:** Create `apps/server/src/index.ts`, `apps/server/public/index.html`

**Produces:** `GET /api/search?q=` on `127.0.0.1` only, since there is no sign-in yet

- [ ] Test that results return as JSON, over-long input is handled, and names are shown as text rather than HTML.
- [ ] Check it in a browser at desktop and phone sizes.
- [ ] Report results against the targets and **stop for review**.
