typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-minesweeper",
  name: "Minesweeper",
  description: "/minesweeper sends a game made of spoilers: tap a tile to uncover it.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Minesweeper", by: ["adrian"] },
  start(api) {
    const random = (n) => Math.floor(Math.random() * n);
    api.discord.addCommand({
      name: "minesweeper", description: "Send a game of Minesweeper",
      options: [
        { name: "size", description: "Tiles per side, 5 to 10; 8 if left out", type: "number" },
        { name: "mines", description: "How many mines; one tile in six if left out", type: "number" },
      ],
      run(args) {
        const size = Math.min(10, Math.max(5, Math.round(Number(args.size) || 8)));
        const count = Math.min(Math.floor(size * size / 3), Math.max(1, Math.round(Number(args.mines) || size * size / 6)));
        // No mine around the first tile, so there is a safe move.
        const first = { x: random(size), y: random(size) };
        const tiles = [];
        for (let i = 0; i < size * size; i++) {
          const x = i % size;
          const y = Math.floor(i / size);
          if (Math.abs(x - first.x) > 1 || Math.abs(y - first.y) > 1) tiles.push(i);
        }
        const mines = {};
        for (let i = 0; i < count; i++) mines[tiles.splice(random(tiles.length), 1)[0]] = true;
        const isMine = (x, y) => x >= 0 && y >= 0 && x < size && y < size && mines[y * size + x] === true;
        const rows = [];
        for (let y = 0; y < size; y++) {
          let row = "";
          for (let x = 0; x < size; x++) {
            let near = 0;
            for (let i = 0; i < 9; i++) if (isMine(x + i % 3 - 1, y + Math.floor(i / 3) - 1)) near++;
            const tile = isMine(x, y) ? "💥" : near ? near + "\uFE0F\u20E3" : "🟦";
            row += x === first.x && y === first.y ? tile : "||" + tile + "||";
          }
          rows.push(row);
        }
        return "Minesweeper: " + count + " mines\n" + rows.join("\n");
      },
    });
  },
});
