# Black Sheep

A daily neurology and psychiatry trivia game. Rarer answers send a black sheep deeper into sleep, from Wake to REM.

- `index.html` is the whole game. Questions live in the plain-text block `<script type="text/plain" id="bank">` near the top.
- Each day the game serves 7 prompts: any dated for today first, then a rotation of the rest. Same 7 for everyone on the same date.
- Pushing to `main` updates the website, sleepblacksheep.org (Cloudflare Workers with static assets).
- Live 1v1 rooms: `worker/index.js` (one Durable Object per room, WebSockets). Links look like `/?room=ABC234&d=2026-11-28`. Static files never touch the worker; only `/api/room/<code>` does.
- Link challenges (`/?vs=...`) need no server: the results travel inside the link.

## Question format

    Q: Name a cause of catatonia.
    CASE: Mute, posturing, waxy flexibility on exam.
    PEARL: Teaching point shown after answering.
    DATE: 2026-12-01            (optional; pins to that day, hidden before it)
    - Schizophrenia | 26 | schizoaffective, psychosis
    - Answer | % of players | other accepted spellings, comma separated
    - Obscure answer | 0.5 | aliases | gunner   (only the 1-2 rarest, obscure but technically correct answers)

Fonts: Pixelify Sans, SIL Open Font License 1.1 (`fonts/OFL.txt`).
