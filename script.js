// Connect Four — drop discs into a 7-column, 6-row grid; first to line up four in a row wins.
// Play vs the computer (Easy / Hard) or a friend on the same device.
//
// HOW THIS FILE IS ORGANISED (top to bottom):
//   settings + saved prefs/stats → sound → game state & rules → drop animation/turns → scoreboard
//   → end of game → computer players (easy = simple rules, hard = negamax search) → input → UI wiring
//
// KEY IDEA: 'grid' is a 6×7 array of 0 (empty), 1 (player 1) or 2 (player 2). Row 0 is the TOP.
// Discs on screen are <div>s positioned with CSS variables (--row/--col); style.css animates the fall.
// Everything is wrapped in (() => { ... })() so nothing leaks into the page's global scope.

(() => {
  // Board size.
  const ROWS = 6, COLS = 7;
  // The four line directions to check for a win: right, down, down-right, down-left.
  const DIRS = [[0,1],[1,0],[1,1],[1,-1]];
  // Disc colours the players can pick from (name for screen readers, hex value for CSS).
  const PALETTE = [
    { n: 'Red', v: '#e63946' }, { n: 'Yellow', v: '#ffd23f' }, { n: 'Green', v: '#2ec27e' },
    { n: 'Purple', v: '#9b5de5' }, { n: 'Orange', v: '#ff8c42' }, { n: 'Pink', v: '#ff5ea8' },
    { n: 'Cyan', v: '#22d3ee' }, { n: 'White', v: '#f1f5f9' }
  ];

  // localStorage wrapper. try/catch keeps the game working if the browser blocks storage.
  /* ---------- safe storage ---------- */
  const store = {
    get(k, def) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : def; } catch (e) { return def; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  // 'prefs' = saved settings: mode ('ai' or two players), difficulty, the two disc colours, sound on/off.
  const prefs = Object.assign({ mode: 'ai', diff: 'easy', c1: '#e63946', c2: '#ffd23f', sound: true }, store.get('c4-prefs', {}));
  // 'stats' = scoreboard numbers, kept separately for Easy, Hard and 2-player (see getStats).
  const stats = store.get('c4-stats', {});
  const savePrefs = () => store.set('c4-prefs', prefs);
  const saveStats = () => store.set('c4-stats', stats);

  // Grab the page elements we need, and build the 42 'tile' cells of the board frame.
  /* ---------- DOM ---------- */
  const $ = id => document.getElementById(id);
  const stage = $('stage'), discsLayer = $('discs'), frame = $('frame'), ghost = $('ghost');
  const statusEl = $('status'), againBtn = $('again');
  for (let i = 0; i < ROWS * COLS; i++) { const t = document.createElement('div'); t.className = 'tile'; frame.appendChild(t); }

  /* ---------- sound (Web Audio, no files needed) ---------- */
  // The AudioContext is created lazily because browsers only allow sound after a user gesture.
  let actx = null;
  function audio() {
    if (!prefs.sound) return null;
    try {
      if (!actx) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; actx = new AC(); }
      if (actx.state === 'suspended') actx.resume();
      return actx;
    } catch (e) { return null; }
  }
  // Plays one synthesized note: frequency, duration, and options (wave type, volume, delay, pitch slide).
  function tone(freq, dur, o = {}) {
    const a = audio(); if (!a) return;
    const { type = 'sine', vol = .2, delay = 0, slide = null } = o;
    const t = a.currentTime + delay;
    const osc = a.createOscillator(), g = a.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(slide, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + .01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g); g.connect(a.destination);
    osc.start(t); osc.stop(t + dur + .03);
  }
  // Named sound effects built from tone().
  const sfx = {
    click()   { tone(520, .06, { type: 'square', vol: .05 }); },
    drop(p)   { tone(p === 1 ? 210 : 250, .14, { vol: .4, slide: 70 }); tone(900, .04, { type: 'triangle', vol: .08 }); },
    invalid() { tone(140, .15, { type: 'square', vol: .08 }); },
    win()     { [523, 659, 784, 1047].forEach((f, i) => tone(f, .24, { type: 'triangle', vol: .22, delay: i * .12 })); },
    lose()    { [392, 330, 262, 196].forEach((f, i) => tone(f, .28, { type: 'sawtooth', vol: .1, delay: i * .17 })); },
    draw()    { tone(330, .2, { type: 'triangle', vol: .15 }); tone(330, .3, { type: 'triangle', vol: .15, delay: .22 }); }
  };
  // Short vibration on phones that support it.
  const buzz = () => { try { navigator.vibrate && navigator.vibrate([40, 50, 40]); } catch (e) {} };
  // Unlock audio on the first touch/click (required by iOS & Chrome)
  document.addEventListener('pointerdown', () => audio(), { once: true });

  /* ---------- game state ---------- */
  // grid = the board (0/1/2). discEls = matching DOM nodes. current = whose turn (1 or 2).
  // over = game finished. busy = a disc is falling / computer is thinking (ignore clicks).
  // gameId changes on every new game so stale timers from an old game can tell they should stop.
  // ghostCol = column of the translucent preview disc. starter = who goes first in 2-player mode.
  let grid, discEls, current, over, busy, gameId = 0, ghostCol = 3, starter = 1;
  // Promise-based pause, used with await to sequence the animation.
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const inAI = () => prefs.mode === 'ai';

  // lowestRow: the row a disc would land in for column c (-1 if the column is full). hasRoom: any space left on the board?
  const lowestRow = (g, c) => { for (let r = ROWS - 1; r >= 0; r--) if (!g[r][c]) return r; return -1; };
  const hasRoom = g => g[0].some(v => !v);

  // Did the disc just placed at (r,c) complete four in a row? Count same-coloured discs in both directions along each line.
  function isWin(g, r, c, p) {
    for (const [dr, dc] of DIRS) {
      let n = 1;
      for (let s = 1; s >= -1; s -= 2) {
        let nr = r + dr * s, nc = c + dc * s;
        while (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS && g[nr][nc] === p) { n++; nr += dr * s; nc += dc * s; }
      }
      if (n >= 4) return true;
    }
    return false;
  }
  // Same check as isWin, but returns the winning cells so they can be highlighted (null if no win).
  function winCells(g, r, c, p) {
    for (const [dr, dc] of DIRS) {
      const cells = [[r, c]];
      for (let s = 1; s >= -1; s -= 2) {
        let nr = r + dr * s, nc = c + dc * s;
        while (nr >= 0 && nr < ROWS && nc >= 0 && nc < COLS && g[nr][nc] === p) { cells.push([nr, nc]); nr += dr * s; nc += dc * s; }
      }
      if (cells.length >= 4) return cells;
    }
    return null;
  }

  // Reset everything for a new round. In 2-player mode the starting player alternates; vs the computer you always start.
  function newGame() {
    gameId++;
    grid = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
    discEls = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
    discsLayer.innerHTML = '';
    over = false; busy = false;
    current = inAI() ? 1 : starter;
    againBtn.hidden = true;
    ghost.classList.remove('off');
    setGhost(ghostCol);
    updateStatus();
    if (inAI() && current === 2) aiTurn();
  }

  // Move the translucent 'preview' disc above column c and tint it for the current player.
  function setGhost(c) {
    ghostCol = c;
    ghost.style.setProperty('--gcol', c);
    ghost.classList.remove('p1', 'p2');
    ghost.classList.add('p' + current);
  }

  // Show the message under the title, with a coloured dot for the player it refers to.
  function setStatus(text, player) {
    statusEl.textContent = '';
    if (player) { const d = document.createElement('span'); d.className = 'dot p' + player; statusEl.appendChild(d); }
    statusEl.appendChild(document.createTextNode(text));
  }
  // Pick the right 'whose turn' message for the current mode.
  function updateStatus() {
    if (inAI()) setStatus(current === 1 ? 'Your turn' : 'Computer is thinking…', current);
    else setStatus(`Player ${current}'s turn`, current);
    setGhost(ghostCol);
  }

  // Create a disc element; CSS (--dur) controls how long the fall animation takes.
  function makeDisc(r, c, p, dur) {
    const d = document.createElement('div');
    d.className = 'coin disc p' + p;
    d.style.setProperty('--row', r); d.style.setProperty('--col', c); d.style.setProperty('--dur', dur + 's');
    discsLayer.appendChild(d);
    discEls[r][c] = d;
  }

  // Drop a disc into column c: place it in the grid, animate the fall, play the thud, then check for a win or draw,
  // otherwise hand the turn to the other player. The 'id !== gameId' checks abort if a new game started meanwhile.
  async function playMove(c) {
    const id = gameId;
    const r = lowestRow(grid, c);
    if (r < 0) { sfx.invalid(); return; }
    busy = true;
    ghost.classList.add('off');
    const p = current;
    grid[r][c] = p;
    const dur = .26 + r * .05;
    makeDisc(r, c, p, dur);
    await wait(dur * 720);
    if (id !== gameId) return;
    sfx.drop(p);
    await wait(dur * 280 + 60);
    if (id !== gameId) return;

    const cells = winCells(grid, r, c, p);
    if (cells) return endGame(p, cells);
    if (!hasRoom(grid)) return endGame(0, null);

    current = 3 - p;
    busy = false;
    ghost.classList.remove('off');
    updateStatus();
    if (inAI() && current === 2) aiTurn();
  }

  // The computer's turn: pause briefly so it feels natural, pick a column (easy or hard), then play it.
  async function aiTurn() {
    const id = gameId;
    busy = true;
    ghost.classList.add('off');
    await wait(450);
    if (id !== gameId) return;
    const c = prefs.diff === 'hard' ? hardMove() : easyMove();
    playMove(c);
  }

  // Scoreboard: stats are stored per mode — 'ai-easy', 'ai-hard' or 'two'.
  /* ---------- scoreboard ---------- */
  // Which scoreboard is active right now.
  const statKey = () => inAI() ? 'ai-' + prefs.diff : 'two';
  // Fetch (or create) the stat record for a mode.
  function getStats(k) {
    if (!stats[k]) stats[k] = k === 'two' ? { p1: 0, p2: 0, d: 0 } : { w: 0, l: 0, d: 0, streak: 0, best: 0 };
    return stats[k];
  }
  // Add a result: 'w'/'l'/'d' vs the computer (with win streak tracking), or 'p1'/'p2' in 2-player mode.
  function record(result) {
    const s = getStats(statKey());
    if (result === 'w') { s.w++; s.streak++; s.best = Math.max(s.best, s.streak); }
    else if (result === 'l') { s.l++; s.streak = 0; }
    else if (result === 'd') { s.d++; }
    else if (result === 'p1') s.p1++;
    else if (result === 'p2') s.p2++;
    saveStats(); renderScore();
  }
  // Rebuild the scoreboard tiles for the current mode.
  function renderScore() {
    const s = getStats(statKey());
    const box = $('stats'); box.textContent = '';
    const tiles = inAI()
      ? [['Wins', s.w], ['Losses', s.l], ['Draws', s.d], ['Win streak 🔥', s.streak], ['Best streak 🏆', s.best]]
      : [['Player 1', s.p1], ['Player 2', s.p2], ['Draws', s.d]];
    tiles.forEach(([label, val]) => {
      const el = document.createElement('div'); el.className = 'stat';
      const b = document.createElement('b'); b.textContent = val;
      const sp = document.createElement('span'); sp.textContent = label;
      el.append(b, sp); box.appendChild(el);
    });
    $('scoreTitle').textContent = inAI() ? `Scoreboard · vs Computer (${prefs.diff === 'hard' ? 'Hard' : 'Easy'})` : 'Scoreboard · 2 Players';
  }

  // Game finished (winner 1/2, or 0 for a draw): highlight the winning four, record the result, play a sound, show the message and the Play again button.
  function endGame(winner, cells) {
    over = true; busy = false;
    ghost.classList.add('off');
    if (cells) cells.forEach(([r, c]) => discEls[r][c].classList.add('win'));
    let msg, pl = winner;
    if (winner === 0) { msg = "It's a draw!"; sfx.draw(); record('d'); }
    else if (inAI()) {
      if (winner === 1) {
        const prevBest = getStats(statKey()).best;
        record('w');
        const s = getStats(statKey());
        msg = 'You win! 🎉';
        if (s.streak > prevBest && s.streak >= 2) msg += ` New best streak: ${s.streak}! 🔥`;
        else if (s.streak >= 2) msg += ` Streak: ${s.streak} 🔥`;
        sfx.win();
      } else { record('l'); msg = 'Computer wins'; sfx.lose(); }
      buzz();
    } else { record(winner === 1 ? 'p1' : 'p2'); msg = `Player ${winner} wins! 🎉`; sfx.win(); buzz(); }
    if (!inAI()) starter = 3 - starter;
    setStatus(msg, pl || 0);
    againBtn.hidden = false;
  }

  // Computer opponents.
  /* ---------- computer players ---------- */
  // EASY: sometimes takes a winning move, sometimes blocks the human's win, otherwise picks a random column.
  // The random chances (60% / 40%) are what make it beatable.
  function easyMove() {
    const valid = []; for (let c = 0; c < COLS; c++) if (lowestRow(grid, c) >= 0) valid.push(c);
    const wins = (c, p) => { const r = lowestRow(grid, c); grid[r][c] = p; const w = isWin(grid, r, c, p); grid[r][c] = 0; return w; };
    const win = valid.find(c => wins(c, 2));
    if (win !== undefined && Math.random() < .6) return win;
    const block = valid.find(c => wins(c, 1));
    if (block !== undefined && Math.random() < .4) return block;
    return valid[Math.floor(Math.random() * valid.length)];
  }

  // HARD mode uses 'negamax' — a look-ahead search. ORDER tries centre columns first (usually stronger, and makes pruning faster).
  const ORDER = [3, 2, 4, 1, 5, 0, 6];
  // How many moves ahead the computer looks (6 = three of its own moves + three of yours).
  const DEPTH = 6;
  // Pre-compute every possible group of four cells ('window') on the board, for scoring positions.
  const WINDOWS = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) for (const [dr, dc] of DIRS) {
    const er = r + dr * 3, ec = c + dc * 3;
    if (er >= 0 && er < ROWS && ec >= 0 && ec < COLS) WINDOWS.push([0, 1, 2, 3].map(k => [r + dr * k, c + dc * k]));
  }
  // Score a position for player p: the centre column is worth a little, and every window containing only one
  // player's discs scores by how many it has (3 = strong, 2 = decent); the opponent's windows count against p.
  function evaluate(g, p) {
    const o = 3 - p; let s = 0;
    for (let r = 0; r < ROWS; r++) { if (g[r][3] === p) s += 3; else if (g[r][3] === o) s -= 3; }
    for (const w of WINDOWS) {
      let pc = 0, oc = 0;
      for (const [r, c] of w) { const v = g[r][c]; if (v === p) pc++; else if (v === o) oc++; }
      if (oc === 0) { if (pc === 3) s += 5; else if (pc === 2) s += 2; }
      else if (pc === 0) { if (oc === 3) s -= 4; else if (oc === 2) s -= 1; }
    }
    return s;
  }
  // Recursively try every move for p, then every reply, down to 'depth'. A win scores huge (earlier wins score more).
  // alpha/beta pruning skips branches that can't change the result, which keeps this fast enough for a phone.
  function negamax(g, depth, alpha, beta, p) {
    let best = -Infinity, moved = false;
    for (const c of ORDER) {
      const r = lowestRow(g, c); if (r < 0) continue;
      moved = true;
      g[r][c] = p;
      let score;
      if (isWin(g, r, c, p)) score = 100000 + depth;
      else if (depth === 1) score = evaluate(g, p);
      else score = -negamax(g, depth - 1, -beta, -alpha, 3 - p);
      g[r][c] = 0;
      if (score > best) best = score;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }
    return moved ? best : 0;
  }
  // Top level of the search: test each column for the computer (player 2) and return the best one.
  function hardMove() {
    const g = grid.map(row => row.slice());
    let best = -Infinity, bestC = null, alpha = -Infinity;
    for (const c of ORDER) {
      const r = lowestRow(g, c); if (r < 0) continue;
      g[r][c] = 2;
      const score = isWin(g, r, c, 2) ? 1e6 : -negamax(g, DEPTH - 1, -Infinity, -alpha, 1);
      g[r][c] = 0;
      if (score > best) { best = score; bestC = c; }
      if (best > alpha) alpha = best;
    }
    return bestC;
  }

  // Input: mouse/touch tap on the board, hover preview, and the keyboard.
  /* ---------- input ---------- */
  // Ignore input while a disc is falling, after the game ends, or during the computer's turn.
  function humanCanMove() { return !over && !busy && !(inAI() && current !== 1); }
  function tryDrop(c) { if (!humanCanMove()) return; setGhost(c); playMove(c); }
  // Work out which column a click/tap landed on from its x position over the board.
  function colFromEvent(e) {
    const rect = stage.getBoundingClientRect();
    return Math.max(0, Math.min(COLS - 1, Math.floor((e.clientX - rect.left) / (rect.width / COLS))));
  }
  // Tap/click drops a disc. Mouse movement only moves the preview disc (touch has no hover).
  stage.addEventListener('click', e => tryDrop(colFromEvent(e)));
  stage.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && humanCanMove()) setGhost(colFromEvent(e)); });
  // Keyboard: 1–7 drop in that column; ←/→ move the preview; Enter/Space/↓ drop while the board is focused.
  document.addEventListener('keydown', e => {
    if (e.target.closest && e.target.closest('button')) return;
    if (e.key >= '1' && e.key <= '7') tryDrop(+e.key - 1);
    else if (e.key === 'ArrowLeft') { setGhost(Math.max(0, ghostCol - 1)); e.preventDefault(); }
    else if (e.key === 'ArrowRight') { setGhost(Math.min(COLS - 1, ghostCol + 1)); e.preventDefault(); }
    else if ((e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') && e.target === stage) { tryDrop(ghostCol); e.preventDefault(); }
  });

  // Settings UI: colour pickers, mode/difficulty toggles, sound, new game, reset scores.
  /* ---------- UI wiring ---------- */
  // Push the chosen disc colours into CSS variables so the whole board re-colours.
  function applyColors() {
    document.documentElement.style.setProperty('--c1', prefs.c1);
    document.documentElement.style.setProperty('--c2', prefs.c2);
  }
  // Draw the colour swatches. If a player picks the colour the other one has, the two colours swap.
  function renderPickers() {
    [1, 2].forEach(k => {
      const box = $('sw' + k); box.textContent = '';
      PALETTE.forEach(col => {
        const b = document.createElement('button');
        b.className = 'swatch'; b.style.background = col.v;
        b.setAttribute('aria-label', `${col.n} for player ${k}`);
        b.setAttribute('aria-pressed', String(prefs['c' + k] === col.v));
        b.addEventListener('click', () => {
          const other = 3 - k;
          if (prefs['c' + other] === col.v) prefs['c' + other] = prefs['c' + k];   // swap if taken
          prefs['c' + k] = col.v;
          savePrefs(); applyColors(); renderPickers(); sfx.click();
        });
        box.appendChild(b);
      });
    });
    $('who1').textContent = inAI() ? 'You' : 'Player 1';
    $('who2').textContent = inAI() ? 'Computer' : 'Player 2';
  }
  // Refresh every control to match the saved settings.
  function renderControls() {
    document.querySelectorAll('#modeSeg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === prefs.mode)));
    document.querySelectorAll('#diffSeg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.diff === prefs.diff)));
    $('diffRow').hidden = !inAI();
    $('soundBtn').textContent = prefs.sound ? '🔊 Sound' : '🔇 Muted';
    $('soundBtn').setAttribute('aria-pressed', String(prefs.sound));
    renderPickers(); renderScore();
  }
  document.querySelectorAll('#modeSeg button').forEach(b => b.addEventListener('click', () => {
    prefs.mode = b.dataset.mode; savePrefs(); renderControls(); sfx.click(); newGame();
  }));
  document.querySelectorAll('#diffSeg button').forEach(b => b.addEventListener('click', () => {
    prefs.diff = b.dataset.diff; savePrefs(); renderControls(); sfx.click(); newGame();
  }));
  $('soundBtn').addEventListener('click', () => {
    prefs.sound = !prefs.sound; savePrefs(); renderControls(); sfx.click();
  });
  $('newGame').addEventListener('click', () => { sfx.click(); newGame(); });
  againBtn.addEventListener('click', () => { sfx.click(); newGame(); });
  $('resetScores').addEventListener('click', () => {
    if (confirm('Reset this scoreboard?')) { delete stats[statKey()]; saveStats(); renderScore(); }
  });

  // Start-up.
  applyColors(); renderControls(); newGame();
})();
