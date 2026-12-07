# Connect Four

> Drop discs and line up four. Play a friend, or take on a computer opponent that thinks ahead.

![Connect Four screenshot](screenshot.webp)

**Play it live:** <https://devinleetech.com/games/connect-four/index.html>  
Part of my [browser games collection](https://devinleetech.com/games.html) · Category: Puzzle and logic · Build level: Advanced

## How to play

- Tap or click a column to drop a disc. Keyboard: keys **1 to 7**, or the arrow keys and Enter.
- Get four in a row (across, down or diagonally) before your opponent.
- Play vs the computer (Easy or Hard) or a friend on the same device.

## Features

- Easy computer (simple rules) and Hard computer (looks several moves ahead)
- Two-player mode on one device
- Eight disc colours to choose from
- Drop animation, win highlight, sound and a win/loss scoreboard

## What I built and what it shows

- Wrote the Hard computer with **negamax search and alpha-beta pruning**, so it checks many moves ahead while staying fast in the browser.
- Used a simple 6 x 7 array for the board and four direction pairs to check every win.
- Animated discs with CSS variables (`--row` / `--col`) so the falling effect is handled by CSS.

## Tech

The board is built from normal HTML elements and styled with CSS, so it stays sharp at any size. The sounds are generated with the Web Audio API, so there are no audio files to download. It is a static site: no server, no build step and no external libraries, so it runs from any static host (I use GitHub and Cloudflare Pages).

## Files

```text
index.html  Page layout
style.css   All styling and animations
script.js   Rules, computer players, scoreboard and input
```

## Run it on your own computer

Open `index.html` in a browser. Nothing else is needed. (Optional: run `python3 -m http.server 8000` in this folder and open <http://localhost:8000/index.html>.)

## Customising

`ROWS`, `COLS` and the colour `PALETTE` at the top of `script.js`. Each file starts with comments explaining how it is organised.

## Saved data

Preferences (colours, mode, difficulty) and separate stats for Easy, Hard and 2-player, in `localStorage`. If the browser blocks storage (for example in private mode) the game still works, it just won't remember anything.

## Notes

- The **Back to Games** link in `index.html` points to `../../games.html`, the Games page of my website. If you run this folder on its own, change or remove that link.
- Works with mouse, touch and keyboard where the game allows it, on both phones and desktops.
