# High Water Mark for Hevy

Hevy lists your heaviest weight for each rep count. This draws those records as one shape, with the date you reached each part and how much of it you matched lately.

An independent companion for Hevy. Not made, sponsored or endorsed by Hevy.

## Reading the map

Weight runs across, reps run up. One set of 40 kg × 12 also covers everything lighter and shorter, so each lift has a coastline.

- **The thick line** is the high-water mark. Everything inside it has been matched or beaten at least once.
- **Blue** has been matched lately. "Lately" follows how often you train the lift, from 14 to 28 days.
- **Green** was reached before, but not lately.
- **Blank** has never been done.
- **Dark red** is new ground.

The app also points out new ground that was no new best for weight, set volume or estimated max (Epley formula). In the sample, 65 kg × 15 on Seated Shoulder Press is one such set.

## Pages

- **Session**: what one workout added and, for a lift's latest session, what sits just past the mark.
- **All lifts**: your lifts joined into one coastline, with a timeline you can play. The small maps can be ordered by most trained or by latest new ground.
- **One lift**: the full map. Tap a spot to see when it was first reached.
- **Posters**: a session, a lift or the whole coast, made in the browser.

The sample is one real lifter's log, published with their agreement, without name, notes or body measurements. Workout times and lengths in it are placeholders.

## Privacy

- Asks Hevy for one permission, `read-workout`. It cannot change anything in your account.
- Workouts pass through a small server function and are saved only in your browser. There is no database.
- Hevy tokens are kept in an encrypted cookie that page scripts cannot read.
- No analytics and no advertising.

## Running it

Needs Node 22 or later.

```
npm install
npm run dev
```

The sample works without any settings. To connect Hevy accounts, copy `.env.example` to `.env` and fill it in. The redirect address to register with Hevy is `<your address>/api/callback`.

```
npm test         unit tests
npm run e2e      browser tests
npm run build    type check and production build
npm run share    the preview picture of shared links, from the sample
```

## How it is made

TypeScript and Vite with no interface framework. Maps are drawn on canvas and posters as SVG. Vercel functions in `api` handle sign-in and reading workouts.

| Folder | What it does |
|---|---|
| `src/engine` | Turns workouts into marks, coastlines and new ground |
| `src/insights` | Breaks, tides and the one thing worth saying about a session |
| `src/map` | Draws the maps |
| `src/poster` | Draws the posters |
| `src/app` | Pages, timeline and wording |
| `src/data` | Reading, saving and clearing workouts in the browser |
| `scripts` | Writes the pages for search engines and shared links, the preview picture and the sample |
| `api` | Sign-in and the read-only connection to Hevy |

## Limits

- Lifts measured only by time or distance are not mapped.
- The map shows what was logged. It does not judge form or tell you what to lift.
