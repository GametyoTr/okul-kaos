const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
app.use(express.static("public"));
app.get("/healthz", (req, res) => res.send("ok"));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });
const W = 1200, H = 800;
const players = {};

io.on("connection", (s) => {
  s.on("join", (name) => {
    players[s.id] = {
      id: s.id,
      name: String(name || "Oyuncu").slice(0, 12),
      x: 200 + Math.random() * 800,
      y: 200 + Math.random() * 400,
      cash: 0,
      hp: 100,
      color: `hsl(${Math.random() * 360},80%,55%)`,
    };
  });

  s.on("move", ({ x, y }) => {
    const p = players[s.id];
    if (!p) return;
    p.x = Math.max(0, Math.min(W, Number(x) || 0));
    p.y = Math.max(0, Math.min(H, Number(y) || 0));
  });

  s.on("hit", (targetId) => {
    const a = players[s.id], b = players[targetId];
    if (!a || !b || targetId === s.id) return;
    if (Math.hypot(a.x - b.x, a.y - b.y) > 70) return;
    b.hp -= 20;
    a.cash += 50;
    if (b.hp <= 0) {
      a.cash += b.cash;
      b.cash = 0;
      b.hp = 100;
      b.x = 200 + Math.random() * 800;
      b.y = 200 + Math.random() * 400;
    }
  });

  s.on("disconnect", () => { delete players[s.id]; });
});

setInterval(() => io.emit("state", players), 50);

server.listen(process.env.PORT || 3000, () => console.log("Hazır"));
