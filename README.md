# minesweeper-hint

A hint system for [minesweeper.online](https://minesweeper.online). It colors the board while you play:

- 🟩 **Green**: safe to open
- 🟥 **Red**: definitely a mine
- 🟨 **Yellow**: a true 50/50, so you have to guess

## How to install

1. **Install Tampermonkey.** Add the [Tampermonkey extension](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo) to Chrome.

2. **Allow user scripts.** Go to `chrome://extensions`, click **Details** on Tampermonkey, and turn on **Allow User Scripts**. On older Chrome versions, turn on **Developer mode** (top right) instead.

3. **Open Tampermonkey.** Click the puzzle-piece icon in Chrome's toolbar, then click **Tampermonkey**.

   ![Click Tampermonkey in the Extensions menu](images/open-tampermonkey.png)

4. **Create a new script.** Click **Create a new script...**

   ![Click Create a new script](images/create-new-script.png)

5. **Paste the script.** Open [minesweeper-online-highlighter.user.js](https://github.com/ernlynnnn/minesweeper-hint/blob/main/minesweeper-online-highlighter.user.js) and copy all of it (the **Copy raw file** button at the top right does this). In the Tampermonkey editor, delete the example code, paste, and press **Ctrl+S** to save.

6. **Turn it on.** Open the Tampermonkey **Dashboard** and make sure the switch next to the script is green.

   ![The script's switch turned on in the Tampermonkey dashboard](images/enable-script.png)

> **Shortcut:** instead of steps 3-5, open the [install link](https://github.com/ernlynnnn/minesweeper-hint/raw/main/minesweeper-online-highlighter.user.js) and click **Install** on the page Tampermonkey shows.

## How to use

1. Go to [minesweeper.online](https://minesweeper.online) and start a game.
2. Open your first cell. Hints appear once there are numbers on the board.
3. A yellow box in the top-right corner shows how many hints there are. Click it to pause or resume hints.

If you place a flag on a cell that turns out to be safe, the cell stays green and the box warns you about a wrong flag.

## License

[MIT](LICENSE)
