// Test searches, written before the engine was run on real data.
// kind | category | search | expected title | expected artist (albums and songs)
const text = `
artist|exact|radiohead|Radiohead
artist|exact|taylor swift|Taylor Swift
artist|exact|queen|Queen
artist|exact|prince|Prince
artist|exact|muse|Muse
artist|exact|nirvana|Nirvana
artist|exact|genesis|Genesis
artist|typo|kendrik lamarr|Kendrick Lamar
artist|typo|beyonse|Beyoncé
artist|typo|metalica|Metallica
artist|typo|nirvanna|Nirvana
artist|typo|fleetwod mac|Fleetwood Mac
artist|typo|led zepplin|Led Zeppelin
artist|typo|arianna grande|Ariana Grande
artist|typo|billy eilish|Billie Eilish
artist|typo|the beatels|The Beatles
artist|typo|pinkfloyd|Pink Floyd
artist|typo|deadmouse|deadmau5
artist|typo|eminmen|Eminem
artist|typo|gorilaz|Gorillaz
artist|typo|coldpaly|Coldplay
artist|typo|artic monkeys|Arctic Monkeys
artist|typo|red hot chilli pepers|Red Hot Chili Peppers
artist|typo|linkinpark|Linkin Park
artist|typo|twentyone pilots|twenty one pilots
artist|typo|lynard skynard|Lynyrd Skynyrd
artist|typo|sufjan stephens|Sufjan Stevens
artist|typo|tame impalla|Tame Impala
artist|typo|dua lippa|Dua Lipa
artist|typo|olivia rodriego|Olivia Rodrigo
artist|partial|kendr|Kendrick Lamar
artist|partial|red hot chi|Red Hot Chili Peppers
artist|partial|foo fi|Foo Fighters
artist|partial|arctic mon|Arctic Monkeys
artist|partial|fleetw|Fleetwood Mac
artist|partial|childish g|Childish Gambino
artist|partial|tyler the cr|Tyler, the Creator
artist|partial|sabrina car|Sabrina Carpenter
artist|the|beatles|The Beatles
artist|the|rolling stones|The Rolling Stones
artist|the|the weeknd|The Weeknd
artist|the|cure|The Cure
artist|the|strokes|The Strokes
artist|the|the the|The The
artist|the|the killers|The Killers
artist|the|smiths|The Smiths
artist|symbols|acdc|AC/DC
artist|symbols|ac dc|AC/DC
artist|symbols|!!!|!!!
artist|symbols|asap rocky|A$AP Rocky
artist|symbols|guns and roses|Guns N’ Roses
artist|symbols|rem|R.E.M.
artist|symbols|pink|P!nk
artist|symbols|jay z|JAY‐Z
artist|symbols|simon & garfunkel|Simon & Garfunkel
artist|symbols|florence and the machine|Florence + the Machine
artist|symbols|mgk|mgk
artist|accents|bjork|Björk
artist|accents|sigur ros|Sigur Rós
artist|accents|motorhead|Motörhead
artist|accents|rosalia|ROSALÍA
artist|accents|royksopp|Röyksopp
artist|accents|mo lean on|MØ
artist|accents|celine dion|Céline Dion
artist|foreign|방탄소년단|BTS
artist|foreign|椎名林檎|椎名林檎
artist|foreign|sheena ringo|椎名林檎
artist|foreign|кино|Кино
artist|foreign|ダフト・パンク|Daft Punk
artist|foreign|utada hikaru|宇多田ヒカル
artist|foreign|joe hisaishi|久石譲
album|exact|in rainbows|In Rainbows|Radiohead
album|exact|dark side of the moon|The Dark Side of the Moon|Pink Floyd
album|exact|nevermind|Nevermind|Nirvana
album|exact|brat|BRAT|Charli xcx
album|exact|rumours|Rumours|Fleetwood Mac
album|exact|abbey road|Abbey Road|The Beatles
album|exact|random access memories|Random Access Memories|Daft Punk
album|ambiguous|discovery|Discovery|Daft Punk
album|ambiguous|1989|1989|Taylor Swift
album|ambiguous|blue|Blue|Joni Mitchell
album|ambiguous|thriller|Thriller|Michael Jackson
album|ambiguous|the wall|The Wall|Pink Floyd
album|ambiguous|graduation|Graduation|Kanye West
album|ambiguous|currents|Currents|Tame Impala
album|ambiguous|homework|Homework|Daft Punk
album|ambiguous|back to black|Back to Black|Amy Winehouse
album|ambiguous|purple rain|Purple Rain|Prince and the Revolution
album|typo|rumors|Rumours|Fleetwood Mac
album|typo|to pimp a buterfly|To Pimp a Butterfly|Kendrick Lamar
album|typo|ok computor|OK Computer|Radiohead
album|typo|apetite for destruction|Appetite for Destruction|Guns N’ Roses
album|typo|random acess memorys|Random Access Memories|Daft Punk
album|typo|sargent peppers lonely hearts club band|Sgt. Pepper’s Lonely Hearts Club Band|The Beatles
album|typo|the misseducation of lauryn hill|The Miseducation of Lauryn Hill|Lauryn Hill
album|typo|good kid maad city|good kid, m.A.A.d city|Kendrick Lamar
album|artist+album|radiohed in rainbow|In Rainbows|Radiohead
album|artist+album|daft punk discovery|Discovery|Daft Punk
album|artist+album|taylor swift folklore|folklore|Taylor Swift
album|artist+album|nirvana in utero|In Utero|Nirvana
album|artist+album|kanye graduation|Graduation|Kanye West
album|artist+album|adele 25|25|Adele
album|artist+album|adele 21|21|Adele
album|artist+album|weezer blue album|Weezer|Weezer
album|artist+album|metallica black album|Metallica|Metallica
album|artist+album|beyonce lemonade|Lemonade|Beyoncé
album|artist+album|frank ocean blond|Blonde|Frank Ocean
album|artist+album|bjork homogenic|Homogenic|Björk
album|artist+album|fleetwood mac rumors|Rumours|Fleetwood Mac
album|artist+album|miles davis kind of blue|Kind of Blue|Miles Davis
album|artist+album|gorillaz demon dayz|Demon Days|Gorillaz
album|artist+album|the strokes is this it|Is This It|The Strokes
album|partial|dark side of|The Dark Side of the Moon|Pink Floyd
album|partial|to pimp a|To Pimp a Butterfly|Kendrick Lamar
album|partial|random access|Random Access Memories|Daft Punk
album|partial|kid a radio|Kid A|Radiohead
song|song|bohemian rhapsody|Bohemian Rhapsody|Queen
song|song|smells like teen spirit|Smells Like Teen Spirit|Nirvana
song|song|blinding lights|Blinding Lights|The Weeknd
song|song|mr brightside|Mr. Brightside|The Killers
song|song|creep radiohead|Creep|Radiohead
song|song|billie jean|Billie Jean|Michael Jackson
song|song|stairway to heavan|Stairway to Heaven|Led Zeppelin
song|song|get lucky|Get Lucky|Daft Punk
song|song|wonderwal oasis|Wonderwall|Oasis
song|song|hey jude|Hey Jude|The Beatles
song|song|bad guy|bad guy|Billie Eilish
song|song|not like us|Not Like Us|Kendrick Lamar
`;
export const queries = text.trim().split('\n').map((line, i) => {
  const [kind, category, q, title, artist = ''] = line.split('|');
  // Every third search is held back and never used for tuning.
  return { kind, category, q, title, artist, heldBack: i % 3 === 2 };
});
