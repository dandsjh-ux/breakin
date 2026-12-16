# Break In

A 1v1 first-person three.js game. One player is the **intruder** trying to break into a house at night; the other is the **homeowner** fortifying it with bars, barricades, deadbolts and booby traps. Every match generates a new house from a seed.

## The match

1. **Setup** (60–120 s). The homeowner spends $1600 on defences. The intruder cases the house from the street and is held back by a line about 13 m from the house. Binoculars help.
2. **Break-in.** The intruder gets in any way they can and takes the valuables. The police are called the moment the intruder enters (2–4 minutes, set in the lobby). If nobody gets in, a neighbour calls them anyway.
3. **Ending.** The intruder wins by taking the valuables. The homeowner wins if the police arrive or the intruder is knocked out.

## The house

- At least three floors: a **basement**, a ground floor and one or two upper floors, joined by interior **staircases** you walk up and down.
- Ways in: front and back doors, ground-floor windows, small **basement windows**, a **cellar door** at the bottom of an outside stairwell, and upstairs windows reached by outside **deck stairs** or **vines**.
- Prep time before the break-in is adjustable from 1 to 5 minutes (3 minutes by default).
- The homeowner gets a **★ arrow** pointing to the treasure, with its floor and which way to take the stairs.
- A fuse box outside: cutting it kills the lights.
- Every room above the basement has a patch of rotten floorboards. The intruder can smash through with the crowbar (loud) to drop down, or smash up through the ceiling and climb up.

## Balance and information

- The intruder has 150 health and the crowbar hits for 30; the homeowner has 100 and the bat hits for 18, so camping the valuables is risky.
- No name tags: players can't spot each other through walls.
- Traps show a red ring to the intruder. Hold E with the crowbar to disarm one quietly, or click to smash it.
- Every noise the intruder makes (smashing, prying, decoys, traps) pins a sound tag on the homeowner's screen and map. Loud ones are red.

## Disconnects

If a player's connection drops or they close the page, the server holds their place for 60 seconds (20 in the lobby). Reopening the game or reconnecting picks the match up where they left off. The opponent is told when they drop and when they're back.

## Controls

| Keyboard / mouse | Tablet |
| --- | --- |
| WASD move, mouse look, Shift run, C crouch | Left stick move, drag right side to look |
| E use / hold (climb, open, pick, pry, cut) | USE button |
| Click attack / place, right click binoculars | Attack button, zoom button |
| 1–9 or wheel: tools, F flashlight | Tool and flashlight buttons |
| R lock door / rotate tripwire, X sell back, T mark | Rotate, sell and mark buttons |
| C on the outside stairs or vines: climb down | Crouch button |

Add `?touch=1` to the URL to force the touch controls.

## Run it

```bash
npm install
npm start          # http://localhost:8790
```

Solo practice against a bot runs entirely in the browser. Online play uses the Node server (WebSocket on `/ws`): Quick Match, or create a room and share the 4-letter code.

## Deploy on Render

The repo includes `render.yaml`. Create a **Blueprint** (or a Node web service) from this repo: build `npm install`, start `npm start`, health check `/health`. Render provides `PORT`.

## Narration

The narrator plays recorded clips from `public/audio/` when they exist, and falls back to the browser's speech voice otherwise. To record the clips with the free HeyGen voice on OpenRouter:

```bash
OPENROUTER_API_KEY=... python tools/record_narration.py --sample   # try the voice
OPENROUTER_API_KEY=... python tools/record_narration.py            # record all lines
```

The key is read from the environment and never written to disk. Lines live in `public/js/narration.js`. Sound effects and other audio duck while the narrator speaks.
