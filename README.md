# 🎨 Paint Palette

A daily color-mixing game. You get one target and five colors—adjust their ratios, submit your blend, and see how close to the color with a score.

![Paint Palette gameplay](assets/screenshot.png)

## 💡 Why I built this

Most digital color mixers average RGB channels, which means mixing blue and yellow gives you gray instead of green. I wanted a daily puzzle that actually behaves like real paint on a palette.

## 🛠️ How it works

- **Subtractive pigment physics (`js/colorEngine.js`):** Uses a 16-band (400–700 nm) two-constant Kubelka-Munk model integrated against CIE 1931 D65 weights. Blue + Yellow mixes into green, White tints smoothly into pastels, and Black deepens shades without crushing the color.
- **Perceptual scoring (`0–100`):** Compares your mix to the target in OKLAB space Δ E instead of raw RGB distance, so the score matches what your eyes actually see.
- **No-backend daily puzzles (`js/dailyGenerator.js`):** Hashes the local date (`YYYY-MM-DD`) through `xmur3` + `Mulberry32` to generate a solvable 100% integer recipe. A 4-day hue-family rotation stops consecutive days from repeating the same color family, and a quality filter rejects trivial or muddy targets.
- **Unified 100% bar:** All five pigments live on one shared bar—drag segment handles directly or fine-tune with sliders and `±1%` / `±5%` steppers until the budget hits 100%.
- **Full code readout & sharing:** After submitting, you see your mix side-by-side with the target, exact `HEX`, `RGB`, and `HSL` codes for the base paints, target, and result, plus a shareable score card.
- **Three themes:** Normal (warm neutral studio), Light, and Dark modes with translucent glass styling and neutral swatch matting so surrounding UI doesn't throw off your eye.

## 🏗️ Project structure

```
paint-palette/
├── index.html
├── styles.css         
├── assets/
│   └── screenshot.png  
└── js/
    ├── colorEngine.js     
    ├── dailyGenerator.js 
    ├── state.js          
    └── app.js
```           

## ▶️ Running locally

No build tools or dependencies required. It uses native ES modules, serve the folder over HTTP:

```bash
git clone https://github.com/namanjangra1/paint-palette.git
cd paint-palette
python3 -m http.server 8000
```
