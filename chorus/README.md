# Nakarat: lyric video (0:33 – 0:48)

A 9:16 lyric video for the chorus, built in one `index.html` with three.js. Each line gets its own scene, and every word lights up on the beat it is sung.

| Line | Scene |
|---|---|
| bana yazmasan bile | iPhone 18 Pro Max, typing the line in WhatsApp and sending it (it stays on one grey tick) |
| yine de pat pat atıyor hep benim kalbim | drone-show heart over a city; the heart kicks on each "pat" |
| gece geç saatte / tek başıma dönüyor yine tüm dertlerim | wall clock at 03:00; the hands start spinning on "dönüyor" |
| adın geçince bile / titriyor elime aldığım her satırım | a brick wall at night, with the lyrics spray-painted next to a speech-bubble sticker with "…" typing dots; "titriyor" shakes |
| sen yoksun diye / dönmüyor kafamdaki o son ışığım | empty black room, with a spotlight on the words; the light dies on "ışığım" |

## Watch it

Browsers block model loading from `file://`, so serve the folder:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000/chorus/ and press play. Space pauses, R restarts.

## Files

- `assets/chorus.m4a`: the song from 0:31.5 to 0:50, with fades
- `assets/iphone.glb`, `assets/heart.glb`: the models as uploaded
- `assets/clock.glb`: converted from `clock_animation_shot1.blend`
- `assets/fonts/`: Anton, Inter, Caveat (Google Fonts, OFL)
- `?record&w=1080&h=1920`: frame-by-frame mode used to export the MP4 (`window.renderAt(t)`)
