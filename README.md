# Black Sheep

A daily neurology and psychiatry trivia game. Rarer answers send a black sheep deeper into sleep, from Wake to REM.

- `index.html` is the whole game.
- `bank.txt` is the question bank (format in its header comments). It is not served to players: `worker/index.js` writes only the nights a page may show (today in every time zone, plus a past night the link asks for) into the page's `<script type="text/plain" id="bank">` block.
- Run `node tools/validate.js index.html` before every push: it checks the bank with the game's own parser and answer matcher. Add a date and a day count to list nights, e.g. `node tools/validate.js index.html 2026-12-22 7`.
- Each day the game serves 7 prompts: any dated for today first, then a rotation of the rest. Same 7 for everyone on the same date.
- Themed nights: `THEMED` in `worker/index.js` fixes all 7 prompts for a date. World Sleep Day, 19 March 2027, is all sleep prompts.
- Pushing to `main` updates the website, sleepblacksheep.org (Cloudflare Workers with static assets).
- `/learn` and `/sitemap.xml` (`worker/learn.js`): one page per past prompt, for search engines. They build themselves from `bank.txt` and show a prompt only once its first night is over everywhere.
- `/daily-medical-games` (`worker/learn.js`): daily medical games compared, ours and others, for search engines. Its facts carry a "checked" date.
- `/groups` (`worker/learn.js`): how to play one round with a class or team, using a challenge link.
- Bluesky (`worker/bluesky.js`): two posts a day from the hourly job, Black Sheep at 1 PM New York time and Constellation at 7 PM. A day with a post made by hand is skipped. Off until the secret `BSKY_APP_PASSWORD` (a Bluesky app password) is set in Cloudflare. Each game works through its posts in `QUEUE`, then posts one of last night's prompts or constellations. Deleting the secret stops it.
- Live duel rooms: `worker/index.js` (one Durable Object per room, WebSockets). Links look like `/?room=ABC234&d=2026-11-28`. Static files never touch the worker; the page itself and `/api/...` do. `_headers` sets how long browsers keep fonts and icons.
- Link challenges (`/?c=...`; older ones `/?vs=...`): the results travel inside the link. When a friend finishes one, `worker/duel.js` keeps their result for 60 days, so the sender's own link opens on the comparison. With three or more players, everyone who finished sees one shared ranking.

## Question format

    Q: Name a cause of catatonia.
    ID: The first wording       (only after rewording a prompt that has been played: keeps saved answers and links working)
    TOPIC: Psychotic disorders    (one of the topics in worker/index.js, for accuracy-by-topic stats)
    PEARL: Teaching point shown after answering.
    DATE: 2026-12-01            (optional; pins to that day, hidden before it)
    - Schizophrenia | 26 | schizoaffective, psychosis
    - Answer | % of players | other accepted spellings, comma separated
    - Obscure answer | 0.5 | aliases | gunner   (only the 1-2 rarest, obscure but technically correct answers)

Fonts: Pixelify Sans, SIL Open Font License 1.1 (`fonts/OFL.txt`).
