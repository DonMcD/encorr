/** `other` is a second way to read the same entry, for video titles that may be written either way round. */
export interface Song { title: string; artist: string; album?: string | undefined; albumArtist?: string | undefined; other?: { title: string; artist: string } | undefined }
export const MOST_SONGS = 500;

/** Reads comma-separated values. Quoted parts may hold commas, line breaks and doubled quotes. */
export function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const t = text.replace(/^\uFEFF/, '');
  const endRow = () => { row.push(cell); if (row.some((c) => c !== '')) rows.push(row); row = []; cell = ''; };
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (t[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  endRow();
  return rows;
}

const SHORT = 300;

/** The songs in an exported Spotify playlist. Null when the file is something else. */
export function songsFromSpotify(text: string): { songs: Song[]; cut: boolean } | null {
  const [head, ...rows] = readCsv(text);
  const names = head?.map((h) => h.trim().toLowerCase()) ?? [];
  const column = (...wanted: string[]) => names.findIndex((n) => wanted.includes(n));
  const [title, artist] = [column('track name', 'title', 'song', 'name'), column('artist name(s)', 'artist name', 'artist', 'artists')];
  if (title < 0 || artist < 0) return null;
  const [album, albumArtist] = [column('album name', 'album'), column('album artist name(s)', 'album artist name', 'album artist')];
  const read = (row: string[], at: number) => (at < 0 ? '' : (row[at] ?? '').trim().slice(0, SHORT));
  const songs = rows.map((r) => ({ title: read(r, title), artist: read(r, artist), album: read(r, album) || undefined, albumArtist: read(r, albumArtist) || undefined })).filter((s) => s.title && s.artist);
  return { songs: songs.slice(0, MOST_SONGS), cut: songs.length > MOST_SONGS };
}
