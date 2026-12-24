import { expect, test } from 'vitest';
import { fold } from './fold.ts';

test.each([
  ['Björk', 'bjork'], ['Sigur Rós', 'sigur ros'], ['AC/DC', 'ac dc'],
  ['Beyoncé', 'beyonce'], ["Guns N' Roses", 'guns n roses'], ['MØ', 'mo'],
  ['!!!', '!!!'], ['椎名林檎', '椎名林檎'], ['방탄소년단', '방탄소년단'],
  ['ダフト・パンク', 'ダフト パンク'], ['Кино', 'кино'],
  ['A$AP Rocky', 'asap rocky'], ['P!nk', 'pink'], ['R.E.M.', 'rem'],
  ['Simon & Garfunkel', 'simon and garfunkel'], ['Don’t', 'dont'],
  ['  The   Beatles ', 'the beatles'], ['', ''], ['   ', ''],
])('fold(%j) is %j', (input, expected) => expect(fold(input)).toBe(expected));
