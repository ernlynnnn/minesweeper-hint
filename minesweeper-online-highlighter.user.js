// ==UserScript==
// @name         minesweeper online hint system
// @namespace    minesweeper learning
// @version      2.0.0
// @description  highlights logically safe cells (green), mine cells (red) and true 50/50s (yellow).
// @match        https://minesweeper.online/*
// @grant        none
// @run-at       document-idle
// @author       https://github.com/ernlynnnn 
// @license      MIT
// ==/UserScript==

(() => {
  "use strict";

  const SAFE_CLASS = "solver-safe";
  const MINE_CLASS = "solver-mine";
  const FIFTY_CLASS = "solver-fifty";
  const SOLVER_CLASSES = [SAFE_CLASS, MINE_CLASS, FIFTY_CLASS];
  const PANEL_ID = "solver-highlighter-panel";

  // Max search steps per connected group of cells before falling back to
  // simpler local rules (keeps huge expert-board frontiers from freezing the tab).
  const STEP_BUDGET = 2_000_000;

  // ---------------------------------------------------------------------------
  // Solver (pure: works on plain objects, no DOM)
  //
  // cells: [{ x, y, closed, flagged, number }]
  //   closed  - cell is still covered (flagged cells are covered too)
  //   number  - 0..8 for an opened cell, null otherwise
  //
  // Flags are NOT trusted: a flagged cell is treated like any other covered
  // cell. Real mines get deduced anyway, and a wrong flag can't poison the
  // hints (it shows up green instead).
  // ---------------------------------------------------------------------------

  function solve(cells) {
    const byPos = new Map(cells.map((c) => [`${c.x},${c.y}`, c]));
    const neighborsOf = (c) => {
      const out = [];
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const n = byPos.get(`${c.x + dx},${c.y + dy}`);
          if (n) out.push(n);
        }
      }
      return out;
    };

    const constraints = [];
    for (const c of cells) {
      if (c.number === null || c.closed) continue;
      const covered = neighborsOf(c).filter((n) => n.closed);
      if (covered.length) constraints.push({ cells: covered, mines: c.number });
    }

    // Split the frontier into independent groups (cells linked by shared numbers).
    const parent = new Map();
    const find = (c) => {
      while (parent.get(c) !== c) {
        parent.set(c, parent.get(parent.get(c)));
        c = parent.get(c);
      }
      return c;
    };
    constraints.forEach((k) => k.cells.forEach((c) => parent.has(c) || parent.set(c, c)));
    constraints.forEach((k) =>
      k.cells.forEach((c) => parent.set(find(c), find(k.cells[0]))),
    );

    const groups = new Map();
    for (const c of parent.keys()) {
      const root = find(c);
      if (!groups.has(root)) groups.set(root, { cells: [], constraints: [] });
      groups.get(root).cells.push(c);
    }
    constraints.forEach((k) => groups.get(find(k.cells[0])).constraints.push(k));

    const result = { safe: new Set(), mine: new Set(), fifty: new Set(), contradiction: false };

    for (const group of groups.values()) {
      const e = enumerate(group.cells, group.constraints);

      if (!e) {
        const local = localRules(group.constraints);
        local.safe.forEach((c) => result.safe.add(c));
        local.mine.forEach((c) => result.mine.add(c));
        continue;
      }

      if (e.configs === 0) {
        // Numbers can't all be satisfied: board was misread (e.g. game over).
        result.contradiction = true;
        continue;
      }

      group.cells.forEach((c, i) => {
        if (e.mineCount[i] === 0) result.safe.add(c);
        else if (e.mineCount[i] === e.configs) result.mine.add(c);
        // A true coin flip: mine in exactly half of the layouts, and every
        // layout uses the same number of mines (so they're equally likely).
        else if (e.sameMineTotal && e.mineCount[i] * 2 === e.configs) result.fifty.add(c);
      });
    }

    return result;
  }

  // Try every mine layout of one group that satisfies all its numbers.
  // Returns null if the group is too big to search within STEP_BUDGET.
  function enumerate(groupCells, groupConstraints) {
    const n = groupCells.length;
    const index = new Map(groupCells.map((c, i) => [c, i]));
    const cons = groupConstraints.map((k) => ({
      vars: k.cells.map((c) => index.get(c)),
      target: k.mines,
      placed: 0,
      open: k.cells.length,
    }));
    const consOf = groupCells.map(() => []);
    cons.forEach((k) => k.vars.forEach((v) => consOf[v].push(k)));

    // Visit cells in BFS order so constraints fill up early and prune fast.
    const order = [];
    const seen = new Array(n).fill(false);
    for (let start = 0; start < n; start += 1) {
      if (seen[start]) continue;
      seen[start] = true;
      const queue = [start];
      while (queue.length) {
        const v = queue.shift();
        order.push(v);
        for (const k of consOf[v]) {
          for (const w of k.vars) {
            if (!seen[w]) {
              seen[w] = true;
              queue.push(w);
            }
          }
        }
      }
    }

    const assign = new Array(n).fill(0);
    const mineCount = new Array(n).fill(0);
    const totals = new Set();
    let configs = 0;
    let steps = 0;
    let aborted = false;

    const recurse = (pos, mines) => {
      if (aborted) return;
      if ((steps += 1) > STEP_BUDGET) {
        aborted = true;
        return;
      }
      if (pos === n) {
        configs += 1;
        totals.add(mines);
        for (let i = 0; i < n; i += 1) mineCount[i] += assign[i];
        return;
      }

      const v = order[pos];
      for (let value = 0; value <= 1; value += 1) {
        let ok = true;
        for (const k of consOf[v]) {
          k.open -= 1;
          k.placed += value;
          if (k.placed > k.target || k.placed + k.open < k.target) ok = false;
        }
        if (ok) {
          assign[v] = value;
          recurse(pos + 1, mines + value);
        }
        for (const k of consOf[v]) {
          k.open += 1;
          k.placed -= value;
        }
      }
      assign[v] = 0;
    };

    recurse(0, 0);
    if (aborted) return null;
    return { configs, mineCount, sameMineTotal: totals.size === 1 };
  }

  // Fallback for huge groups: single-number rules + subset rule, repeated
  // until nothing new is found.
  function localRules(constraints) {
    const safe = new Set();
    const mine = new Set();
    let changed = true;

    const mark = (list, set) =>
      list.forEach((c) => {
        if (!safe.has(c) && !mine.has(c)) {
          set.add(c);
          changed = true;
        }
      });

    while (changed) {
      changed = false;
      const live = constraints
        .map((k) => ({
          cells: new Set(k.cells.filter((c) => !safe.has(c) && !mine.has(c))),
          mines: k.mines - k.cells.filter((c) => mine.has(c)).length,
        }))
        .filter((k) => k.cells.size > 0);

      for (const k of live) {
        if (k.mines === 0) mark([...k.cells], safe);
        else if (k.mines === k.cells.size) mark([...k.cells], mine);
      }

      for (const small of live) {
        for (const big of live) {
          if (small === big || small.cells.size >= big.cells.size) continue;
          if (![...small.cells].every((c) => big.cells.has(c))) continue;
          const diff = [...big.cells].filter((c) => !small.cells.has(c));
          const extra = big.mines - small.mines;
          if (extra === 0) mark(diff, safe);
          else if (extra === diff.length) mark(diff, mine);
        }
      }
    }

    return { safe, mine };
  }

  // Test hook: in Node, export the solver instead of touching the page.
  if (typeof module === "object" && module.exports) {
    module.exports = { solve };
    return;
  }

  // ---------------------------------------------------------------------------
  // Page side (minesweeper.online)
  //
  // Cells look like:
  //   <div id="cell_3_5" data-x="3" data-y="5" class="cell size24 hdd_closed hdd_flag">
  //   <div id="cell_4_4" data-x="4" data-y="4" class="cell size24 hdd_opened hdd_type2">
  // The "hdd_" prefix is the skin name, so match on the suffix only.
  // ---------------------------------------------------------------------------

  let enabled = true;
  let updateQueued = false;

  function getCellElements() {
    return [...document.querySelectorAll("#game .cell[data-x][data-y]")];
  }

  function readBoard() {
    let gameOver = false;

    const cells = getCellElements().map((el) => {
      const classes = [...el.classList];
      const closed = classes.some((name) => /_closed$/.test(name));
      const flagged = classes.some((name) => /_flag$/.test(name));
      const typeMatch = classes.map((name) => name.match(/_type(\d+)$/)).find(Boolean);
      const type = typeMatch ? Number(typeMatch[1]) : null;

      // Opened cells with a type above 8 are revealed/exploded mines.
      if (!closed && type !== null && type > 8) gameOver = true;

      return {
        el,
        x: Number(el.dataset.x),
        y: Number(el.dataset.y),
        closed,
        flagged,
        number: !closed && type !== null && type <= 8 ? type : null,
      };
    });

    return { cells, gameOver };
  }

  function clearHighlights() {
    getCellElements().forEach((el) => el.classList.remove(...SOLVER_CLASSES));
  }

  function analyzeBoard() {
    clearHighlights();

    if (!enabled) {
      updatePanel("Hints paused");
      return;
    }

    const { cells, gameOver } = readBoard();
    if (cells.length === 0) {
      updatePanel("Waiting for a board...");
      return;
    }
    if (gameOver) {
      updatePanel("Game over");
      return;
    }

    const result = solve(cells);
    let safe = 0;
    let mines = 0;
    let fifty = 0;
    let badFlags = 0;

    result.mine.forEach((c) => {
      if (c.flagged) return; // already flagged, nothing to tell the player
      c.el.classList.add(MINE_CLASS);
      mines += 1;
    });
    result.safe.forEach((c) => {
      c.el.classList.add(SAFE_CLASS);
      if (c.flagged) badFlags += 1;
      else safe += 1;
    });
    result.fifty.forEach((c) => {
      c.el.classList.add(FIFTY_CLASS);
      fifty += 1;
    });

    const parts = [];
    if (safe) parts.push(`${safe} safe`);
    if (mines) parts.push(`${mines} mines`);
    if (fifty) parts.push(`${fifty} in 50/50s`);
    let text = parts.length ? `Hints: ${parts.join(", ")}` : "No certain moves yet";
    if (badFlags) text += ` · ${badFlags} wrong flag${badFlags > 1 ? "s" : ""}`;
    if (result.contradiction) text += " · board unreadable";
    updatePanel(text);
  }

  function queueAnalysis() {
    if (updateQueued) return;
    updateQueued = true;

    window.requestAnimationFrame(() => {
      updateQueued = false;
      analyzeBoard();
    });
  }

  // Only react to real cell changes, not the timer/counter digits or our own
  // highlight classes (which would otherwise loop forever).
  function isRealGameChange(mutations) {
    return mutations.some((mutation) => {
      if (mutation.type === "childList") {
        const target = mutation.target;
        if (target instanceof Element && target.closest("#game")) return true;
        return [...mutation.addedNodes].some(
          (node) => node instanceof Element && (node.id === "game" || node.querySelector("#game")),
        );
      }

      if (!mutation.target.classList?.contains("cell")) return false;

      const oldClasses = new Set((mutation.oldValue || "").split(/\s+/).filter(Boolean));
      const newClasses = new Set(mutation.target.classList);
      SOLVER_CLASSES.forEach((name) => {
        oldClasses.delete(name);
        newClasses.delete(name);
      });

      if (oldClasses.size !== newClasses.size) return true;
      return [...oldClasses].some((name) => !newClasses.has(name));
    });
  }

  function updatePanel(text) {
    const panel = document.getElementById(PANEL_ID);
    if (panel) panel.textContent = text;
  }

  function addStyles() {
    const style = document.createElement("style");
    style.textContent = `
      #game .cell.${SAFE_CLASS} {
        position: relative !important;
        z-index: 5 !important;
        outline: 3px solid #00d000 !important;
        outline-offset: -3px !important;
        box-shadow: inset 0 0 0 5px rgba(0, 255, 0, .55) !important;
        filter: brightness(1.25) sepia(.25) saturate(2) !important;
      }

      #game .cell.${MINE_CLASS} {
        position: relative !important;
        z-index: 6 !important;
        outline: 3px solid #ff2020 !important;
        outline-offset: -3px !important;
        box-shadow: inset 0 0 0 5px rgba(255, 0, 0, .6) !important;
        filter: brightness(.85) sepia(.4) saturate(3) !important;
      }

      #game .cell.${FIFTY_CLASS} {
        position: relative !important;
        z-index: 5 !important;
        outline: 3px solid #ffd000 !important;
        outline-offset: -3px !important;
        box-shadow: inset 0 0 0 5px rgba(255, 210, 0, .6) !important;
      }

      #${PANEL_ID} {
        position: fixed;
        top: 12px !important;
        right: 12px !important;
        bottom: auto !important;
        left: auto !important;
        z-index: 2147483647 !important;
        display: block !important;
        visibility: visible !important;
        opacity: 1 !important;
        width: auto !important;
        height: auto !important;
        padding: 10px 14px !important;
        border: 3px solid #000 !important;
        border-radius: 4px !important;
        background: #ffff00 !important;
        color: #000 !important;
        font: bold 14px Arial, sans-serif !important;
        line-height: 18px !important;
        cursor: pointer !important;
      }
    `;
    document.head.append(style);
  }

  function addPanel() {
    document.getElementById(PANEL_ID)?.remove();

    const panel = document.createElement("button");
    panel.id = PANEL_ID;
    panel.type = "button";
    panel.title = "Click to pause or resume hints";
    panel.textContent = "Hint script v2.0 loaded";

    panel.addEventListener("click", () => {
      enabled = !enabled;
      analyzeBoard();
    });

    (document.body || document.documentElement).append(panel);
  }

  function start() {
    addStyles();
    addPanel();

    // Watch the whole page: the site is a single-page app and can swap the
    // board out when you navigate between games or difficulty levels.
    const observer = new MutationObserver((mutations) => {
      if (isRealGameChange(mutations)) queueAnalysis();
    });
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["class"],
      attributeOldValue: true,
      childList: true,
      subtree: true,
    });

    analyzeBoard();
    console.info("[Minesweeper highlighter] v2.0 loaded");
  }

  start();
})();
