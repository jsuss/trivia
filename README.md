# Quiz Board

Game-night trivia board in classic quiz-show blue and gold. The board shows on the TV and the host runs the game
from a phone or iPad. The two screens sync over Wi-Fi, so it doesn't matter how
the TV is connected (AirPlay mirroring from an iPad, or a laptop over HDMI).

- **Setup** `/`: import a Google Slides deck, use the sample, or build a board, then add teams and timer settings.
- **TV** `/tv`: type the 4-letter room code. Tap once to turn on sound and keep the screen awake.
- **Host** `/host?room=CODE`: pick clues, see the answer privately, show it on the TV, score teams, run the timer. The top bar shows whether a TV is connected.

Scoring: each team gets one ✓ or ✗ per clue. Tap it again to take it back, or tap the other one to switch. Only one team can be marked correct on a clue.

## Making a game in Google Slides

Keep the usual layout: one board slide (categories with $200–$1000), then a clue
slide and an answer slide for each clue, in category order. In Slides, choose
**File → Download → Plain text (.txt)** and pick that file on the setup page. The
importer:

- ignores "MAIN BOARD" link text and dollar amounts on the clue slides
- turns a trailing `(…)` in an answer into a note only the host sees
- flags missing clues, duplicate answers, and clues that look out of order

You can fix anything on the setup page before starting, save the game on the
device, or download it as a `.json` file to reuse later.

## Ways to run it

| Setup | TV device | Host device |
| --- | --- | --- |
| iPad AirPlay | iPad: open `/tv`, enter code, start Screen Mirroring | Phone |
| Laptop HDMI | Laptop: open `/tv` full-screen | Phone or iPad |
| No Wi-Fi | Laptop window on the TV: `/tv?room=LOCAL` | Second window on the same laptop ("Play on this laptop only") |

For an iPad TV: save `/tv` to the Home Screen (Share → Add to Home Screen) so it
opens full-screen, and turn on Do Not Disturb so notifications don't show on the TV.

## Develop

```sh
npm install
npm run dev     # http://localhost:8787
npm test        # importer and game-rule tests
```

## Deploy (Cloudflare Workers)

Uses a SQLite-backed Durable Object, which is on the Workers free plan.

```sh
npx wrangler deploy
```

Or connect the GitHub repo in the Cloudflare dashboard (Workers & Pages →
Create → Import a repository) so every push deploys. Keep the Worker named
`trivia` to match `wrangler.jsonc`. Builds need no build command, and the deploy
command is `npx wrangler deploy`. To use your own domain, add a custom domain
for the Worker, such as `trivia.example.com`.

Rooms clean themselves up after a week without activity.

## How it works

- `public/js/core.js` holds the game rules (one reducer) and the Slides importer. The browser and the Worker share it.
- `src/worker.js` creates rooms (`POST /api/rooms`) and runs one `GameRoom` Durable Object per room. It keeps state in storage, broadcasts over hibernating WebSockets, and accepts changes only from a socket with the room's host key.
- The TV gets a filtered view: answers and host notes stay off it until revealed.
- The timer is a server timestamp (`endsAt`), so every screen counts down together. Each client corrects for its own clock offset.
- `LOCAL` rooms skip the server: the host window keeps state in `localStorage` and pushes it to the TV window over `BroadcastChannel`.
