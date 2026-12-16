# LEVEL 0: THE HUM

A first-person horror survival game in the backrooms, in one `index.html` (three.js, no build step).

## Run it

Browsers block ES modules and model loading from `file://`, so serve the folder:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. GitHub Pages works too: enable it for this branch and open the page.

## The story

You were the night auditor at Hallow & Sons. You blinked, and woke up in a yellow room that never ends.

1. Pick up the flashlight that's lying on the floor, still on.
2. Search the old chest in your room for batteries.
3. Find the breaker panel in the Long Hall, then find 3 fuses and restore the power.
4. Survive. Read the 6 notes left by the last survivor to learn what the creature really is.

- **Safe rooms:** the creature cannot enter **your room** or **the stalls**, but it will wait at the door and watch you.
- **Monday, 03:00:** once a week the hum stops. Your room loses its protection and the creature hunts you until 04:00. The stalls stay safe.
- **Every midnight** the fuses blow and the lights die. **Every dawn** the chests refill.
- It gets a little faster every day. How long can you last?

## Difficulty

Pick it on the title screen, or change it in the pause menu.

| | Easy | Normal | Hard | Nightmare |
| --- | --- | --- | --- | --- |
| One battery lasts | 15 min | 9 min | 5.5 min | 4 min |
| Spare batteries at start | 3 | 1 | 0 | 0 |
| Creature speed | slower | normal | faster | fastest |
| Hold light on it to blind it | 0.9 s | 1.5 s | 2.3 s | doesn't work |
| It forgets you | quickly | normal | slowly | very slowly |

## How to get away

- **Break line of sight.** It goes to where it last saw you, then searches. Turn corners, then turn your light off and crouch.
- **Blind it.** Hold your flashlight steady on its face and it will be blinded for a few seconds. **Burst** (right click) stuns it instantly.
- **Lure it.** Throw a spare battery **[T]** down another hall. It runs to the noise, even mid-chase if it can't see you.
- **Safe rooms.** Your room and the stalls. On Monday at 03:00 only the stalls are safe.

## Controls

| Key | Action |
| --- | --- |
| WASD / mouse | move / look |
| Shift | sprint (loud) |
| C / Ctrl | crouch (quiet) |
| F | flashlight |
| R | swap battery |
| Right mouse / Q | light burst: stuns the creature instantly (costs charge, has a cooldown) |
| T | throw a spare battery as a lure (pick it up again afterwards) |
| H | hint + waypoint to your current objective |
| E | interact |
| J | journal |
| Esc | pause |
| F2 | enter creator code |

The pause menu has **Screen effects** (Smooth by default, or Intense with screen warping and shake), a **Head bob** slider, and a **Hints** toggle.

## Creator mode

Click **Creator mode** on the title screen, or press **F2** in game, and enter the passcode.

- You are invisible to the creature. You can fly with no-clip (**V**) and change your speed.
- **TAB** switches between looking and the mouse cursor. Click any object to move, rotate or scale it with a gizmo (**1/2/3**), tint it, or delete it (**Del**). **G** grabs the object you're aiming at.
- Spawn chests, batteries, fuses, lamps, crates and wall blocks. Collision rebuilds automatically.
- Control the creature (freeze, summon, stun, speed, sight), the clock (jump to Monday 02:58), power per room, brightness and fog.
- Your edits are saved in the browser and also appear in normal games. Use **Reset all edits** to clear them.

## Assets

`assets/` holds optimised versions of the supplied models: backrooms map, creeping shadow creature, tactical flashlight, animated chest and first-person arms. Textures are converted to WebP/JPEG and meshes are meshopt-compressed. All sound is generated live with the Web Audio API.

---

# PISTOL PANIC (`fps/`)

A neon arena shooter: you against up to 11 emotional bots, pistols only. Everything is in `fps/index.html` (three.js, no build step).

Open http://localhost:8000/fps/ with the same local server as above.

- **One gun for everyone:** a Beretta 92 held in animated first-person arms, with fire, two reloads (tactical, and empty with slide rack) and an inspect animation, all cut from the supplied model's take.
- **Bullets are the only pickups.** Glowing cartridges around the map give +15 rounds and respawn after 10 s. Now and then a **golden round** spawns: whoever grabs it kills anything with their next hit.
- **Bots with feelings:** the NPC's 4 heads (neutral, shocked, angry, furious) swap live with the bot's mood. They react when they spot you, get hit, take a headshot, run out of ammo, get a kill (they cheer) or hold a grudge against whoever killed them last. Each one also shows emoji and speech bubbles and has a little synthesized voice.
- **Bot AI:** A* navigation on a grid baked from the map, sight and hearing, reaction time, aim that settles over time, strafing, crouching, hopping, retreating when hurt, hunting ammo, and a pistol whip when they're out of bullets. Bodies are animated procedurally (walk/run cycles, two-handed aim, crouch, jump, flinch, cheer, panic, fall).
- **Movement:** sprint, jump, crouch, power slide (sprint + C, and you can jump out of it), air control, coyote time, and **peeking**: lean left or right with Q / E to look and shoot around corners. You can't lean through walls.
- **Four maps:**
  - **Proto Arena:** the original blockout.
  - **Neon Ramps:** lanes, bridges and ramps.
  - **Container Yard:** stacked shipping containers.
  - **Old Town:** a 160 m village with two apartment blocks and about thirty houses you can walk into.

  The neon maps get the game's glowing panel shaders. Old Town keeps its own textures.
- **Old Town Last Stand is a 50-player battle:** you plus 49 bots, one life each.
  - The first 20 seconds are a scatter phase: bots spread out and don't fight each other.
  - About 60% of the bots are campers. They claim hiding spots in house corners and behind cover, crouch, and watch the door. When someone shows up they duck, lean out the side that has a view, shoot, and duck back.
  - When six or fewer remain, or the clock is nearly out, nobody can hide any more and everyone hunts the nearest survivor.
- **Tougher bots:**
  - They do much less damage to each other, so the lobby doesn't wipe itself out before you get there.
  - Only a few bots at a time can engage you from range.
  - Their health rises with your rank (in Casual, with difficulty).
- **Visuals:** synthwave sky with a striped sun, neon horizon mountains, an animated glowing floor grid, emissive trims on the walls, holographic crates, shadows, bloom, chromatic aberration, tracers, sparks, bullet holes, ejected brass, muzzle light.
- **Ranked ladder:** Bronze, Silver, Gold, Platinum, Diamond, Master and Grandmaster (each with divisions III, II and I), then Legend. Your rank sets bot skill: Bronze III bots play like Easy and Legend bots play like Insane. Past Legend the bots get faster and deadlier still: quicker reactions, tighter aim, more headshots and more damage. You earn or lose RP from where you place, your kills and whether you win; matches with more bots pay more. Leaving a ranked match early costs 20 RP. Your rank is saved in the browser. **Casual** lets you pick the difficulty yourself and doesn't touch RP.
- **Last Stand mode:** one life each, no respawns. The last one alive wins. If you go down you can spectate the survivors (Space or click to switch, Enter for results). Your placement is locked in when you're eliminated.
- Deathmatch with kill and time limits, kill feed, multi-kill and spree announcer, radar, hit markers, damage numbers and direction, scoreboard, end-of-match stats, procedural synthwave music.

| Key | Action |
| --- | --- |
| WASD / mouse | move / look |
| Left click | shoot (hold for rapid fire, spread blooms) |
| Right click | aim down sights |
| Space | jump |
| C | crouch, or power slide while sprinting |
| Shift | sprint |
| R | reload |
| Q / E | peek (lean) left / right |
| V | pistol whip (one-hit from behind) |
| F | inspect pistol |
| Tab | scoreboard |
| M | music on/off |
| Esc | pause |

**Credits:** Neon Ramps is "FPS warface map neon pvp pve" by neosearch, licensed CC-BY-4.0, from Sketchfab. Old Town was converted from the supplied USDZ, with its binary USD turned into glTF using Pixar's USD library.

`fps/assets/` holds the converted models: the arena (FBX to meshopt GLB, scaled to metres), the arms and Beretta, and the NPC, plus the textures packed into WebP (colour, normal and AO/roughness/metal).

---

# HOLLOW PINES (`forest/`)

A survival horror in a huge forest, in one `forest/index.html` (three.js, no build step). Open http://localhost:8000/forest/ with the same local server as above.

## The story

Your car left the old logging road last night. You wake at dawn in Blackwood Forest. There is one trail through it, and the old loggers swore nothing that lives between the trees will ever set foot on it.

1. Take your flashlight from the wrecked car.
2. Follow the trail to the Ranger Cabin. Use the radio and take the flare gun.
3. Survive 3 nights (2 on Easy).
4. On the last dawn, reach the Lookout Tower at the end of the trail and fire the flare.

- **Mornings (05:30 to 10:00) are safe everywhere.** Nothing hunts. Forage then.
- **The Grin (the bear):** the trail is safe. Leave it and a threat meter fills (faster at night, faster when you run, slower when you crouch). You hear twigs snap, then breathing, then it comes crashing through the trees. Run back to the trail: it stops at the edge, paces and stares, then leaves.
- **The Mimic (the chameleon):** comes at night, anywhere. It's camouflaged (refractive, see-through, shimmering), not invisible. Look straight at it and it shows itself and freezes; look away and it creeps closer. Hold your flashlight on it to make it scream and flee.
- **Food only grows off the trail:** berries, mushrooms (never the purple glowing ones, they make you hallucinate) and the backpacks of lost hikers (canned food, batteries, bandages). Hunger drains all the time; food respawns every dawn.
- **The last night brings a storm:** rain, thunder, and lightning that lights everything up, including whatever is standing next to you.
- 8 journal pages from the missing ranger tell you what the creatures are. If you die, you can retry from the last dawn.

## Controls

| Key | Action |
| --- | --- |
| WASD / mouse | move / look |
| Shift | run |
| C / Ctrl | crouch (quieter) |
| E | interact / pick up / read |
| F | flashlight |
| R | swap batteries |
| Q | eat canned food |
| H | use bandage |
| M (hold) | map |
| J | re-read journal pages |
| Esc | pause |

## The world

- **The supplied forest map copied 16 times (4 x 4) into a 400 x 400 m forest**, with an outer ring of copies for the horizon. Each copy is rotated, and every tree gets its own random scale and rotation so the copies don't look repeated. The trees stand on a new rolling terrain.
- **One winding trail** runs through the whole forest, from the crash site to the lookout tower, with a side trail to an old campsite. Trees are cleared off it, it's dirt with wheel ruts, and reflective posts mark it. You can walk anywhere there isn't a tree.
- Opening cutscene (aerial flyover, the trail, the Grin in the trees, the Mimic at night, the crash) with a skippable letterbox, an animated 3D title screen, and an ending sequence.
- **Visuals:** a full day/night cycle (sunrise, golden hour, moonlit nights) with sky, clouds, stars, moon, fog and shadows that follow the player. Wind sways the trees and a GPU grass field. Fireflies, mist, pollen, rain, lightning, a volumetric flashlight beam, bloom, film grain, chromatic aberration, fear and damage effects, hallucinations.
- **Audio:** all generated live with Web Audio: wind, birds, crickets, owls, footsteps (different on the trail and in the leaves), heartbeat, 3D creature growls, roars, clicks and shrieks, thunder, rain, and dynamic music that turns into chase music.
- **Settings:** graphics quality (low / medium / high), difficulty (Easy / Normal / Nightmare), mouse sensitivity, volume, invert Y.

`forest/assets/` holds the converted models. The forest is converted from OBJ to meshopt GLB. The bear GLB keeps its 8 animations, with textures shrunk to WebP. The chameleon was a 600k-vertex FBX with no rig: it's converted to GLB, simplified to about 80k vertices and animated in a shader (crawl, tail and tongue).

---

# VEILFALL: Requiem of the Red Moon (`veilfall/`)

An open-world horror fantasy in one `veilfall/index.html` (three.js, no build step). Serve the **repo root** (the game also loads models from `assets/` and `forest/assets/`) and open http://localhost:8000/veilfall/.

## The story

Thirty days ago the moon over the Kingdom of Vael turned red and never set, and the dead stood up. Your ship broke on the rocks of Blackmere; you are the only one the lake gave back. You carry the mark of the Wardens.

Elder Osric of Gullhaven tells you Saint Veyra bound the Red Moon with three seals (the Bell, the Oath and the Tears) and that they are failing. Mend them: ring the bell of Saint Veyra's cathedral, take Knight-Commander Varn's Oathblade to the Nine Sisters, and lay the Drowned Mother to rest in the Bone Marsh. Each time you do, the moon looks a little bigger... The story has 24 main steps, a twist, a final boss in the Ashen Keep and two endings.

**Side quests:** The Fisherman's Ring, The Gloam Light, The Hunter's Trophy (the Hollow Stag), The Miller's Daughter, Bounty: The Gravecaller, Copperdeep, the Wishing Well, light all nine Wardstones, and 14 lore pages.

## The world

- A 2.4 x 2.4 km map with 27 named places: the fishing village of Gullhaven, Blackmere lake, the Whispering Woods, Gallows Crossing, the Crow's Rest inn, ruined Thornwick and its graveyard, the Old Mill, the Crimson Fields battlefield and Varn's camp, the Nine Sisters stone circle, the Bone Marsh and the Shrine of the Drowned, Saint Veyra's cathedral, the Pale Abbey, the Gloam Lighthouse, Copperdeep Mine, Frostfang Peaks, the Ashen Keep, watchtowers, ponds, ruins and roads with cairn lights.
- Day/night cycle. Night brings the Red Hours and more of the dead. Each seal you "mend" makes nights longer and the moon larger.
- **Dread** builds in the dark and near horrors: whispers, shadow figures at the edge of your vision, screen distortion, jump scares. Fire, Wardstones and Saint's Candles calm it.
- Scripted scares: the hanged turning to face you, the inn that laughs, the scarecrow, the stranger in the road, faces in Thornwick's windows, the cathedral candles, the well that talks back, chests that bite.
- Enemies: hollowed villagers, drowned, Hollow Knights, wraiths, the Grin, Crawlers, the Lurker (it only moves while you aren't looking), and bosses: the Hollow Stag, the Gravecaller, Knight-Commander Varn, the Drowned Mother and the Crimson King.
- Souls-style Wardstones: light them to heal, save and fast travel; when you die you drop your crowns where you fell.
- Old Frost's shop, loot chests, a world map with fog of war, compass markers, a journal with a bestiary, and autosave.

## Controls

| Key | Action |
| --- | --- |
| WASD / mouse | move / look |
| Shift | sprint |
| Space | jump |
| C / Ctrl | dodge roll |
| Left click | machete (hold for a heavy blow) |
| Right click | block (just before a hit lands: parry, then riposte) |
| E | talk / interact |
| F | torch on/off |
| R | load a fresh sunstone into the torch |
| Q | drink a Crimson Tonic |
| X | burn a Saint's Candle |
| M | map (fast travel from a lit Wardstone) |
| J | journal |
| T | change the tracked quest |
| Esc | pause |

## Assets

- `veilfall/assets/`: the supplied village house, fishing house, villager and knight (converted from USDZ to glTF with Pixar's USD library), Mr. Frost (FBX to GLB, keeps his Shop_Idle and Crouch animations), the gloved hands (fingers bent into a grip in code), the machete, the stylized ferns, flowers and mushrooms, the realistic grass card and ground texture, the trees from "Low Poly Tree Scene Free", and the plants, rocks and water look from "Realistic Water and Plants". Everything is meshopt-compressed with WebP textures.
- Shared with the other games: `forest/assets/forest.glb` (spruces, pines, bushes, ferns), `bear.glb`, `chameleon.glb`, and `assets/flashlight.glb`, `chest.glb`, `monster.glb`.
- Sound effects are generated live with Web Audio.

**Credits:** "Low Poly Tree Scene Free" by Nicholas-3D, CC-BY-4.0 (https://sketchfab.com/3d-models/low-poly-tree-scene-free-89daa5e21f0d4f08a59dba0d566e88bd). "Realistic Water and Plants" by Negitropic, Sketchfab Standard license. Theme music: the first 8 minutes of "The Dark Trilogy" by Adrian von Ziegler.
