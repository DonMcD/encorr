import { expect, test } from 'vitest';
import { MOST_SONGS, readCsv, songsFromSpotify } from './playlist.ts';

test('commas, quotes and line breaks inside quotes stay in their column', () => {
  expect(readCsv('\uFEFFa,b,c\r\n"x, y","say ""hi""","two\nlines"\r\n\r\n1,,3')).toEqual([['a', 'b', 'c'], ['x, y', 'say "hi"', 'two\nlines'], ['1', '', '3']]);
  expect(readCsv('')).toEqual([]);
});

test('reads an exported playlist, whatever the order of its columns', () => {
  const text = `"Track URI","Track Name","Artist URI(s)","Artist Name(s)","Album URI","Album Name","Album Artist Name(s)"
"spotify:track:1","IGOR'S THEME","x","Tyler, The Creator","y","IGOR","Tyler, The Creator"
"spotify:track:2","","x","Nobody","y","",""`;
  expect(songsFromSpotify(text)).toEqual({ cut: false, songs: [{ title: "IGOR'S THEME", artist: 'Tyler, The Creator', album: 'IGOR', albumArtist: 'Tyler, The Creator' }] });
  expect(songsFromSpotify('Artist,Title\nBlur,Song 2')!.songs).toEqual([{ title: 'Song 2', artist: 'Blur', album: undefined, albumArtist: undefined }]);
});

test('says when a file is not a playlist, or is too long', () => {
  for (const bad of ['', 'hello', '{"a":1}', 'PK\u0003\u0004']) expect(songsFromSpotify(bad)).toBeNull();
  const long = songsFromSpotify(`Track Name,Artist Name(s)\n${'a,b\n'.repeat(MOST_SONGS + 1)}`)!;
  expect([long.songs.length, long.cut]).toEqual([MOST_SONGS, true]);
});
