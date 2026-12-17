const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
app.use(express.static("public"));
app.get("/healthz", (req, res) => res.send("ok"));
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const W = 60, H = 40;
const SHOP = { speed: { cost: 200 }, heal: { cost: 100 } };
const BOUNTY_REWARD = 300;
const players = {};
const chat = [];
let bountyId = null;

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function spawn() { return { x: rnd(5, W - 5), z: rnd(5, H - 5) }; }

function pickBounty() {
  const ids = Object.keys(players);
  bountyId = ids.length ? ids[Math.floor(Math.random() * ids.length)] : null;
  if (bountyId) io.emit("news", `Yeni kafa avı: ${players[bountyId].name}!`);
}

io.on("connection", (s) => {
  s.on("join", (name) => {
    const p = spawn();
    players[s.id] = {
      id: s.id,
      name: String(name || "Oyuncu").slice(0, 12),
      x: p.x, z: p.z,
      hp: 100, cash: 0, speed: 1,
      color: `hsl(${Math.random() * 360},80%,55%)`,
    };
    s.emit("chat_history", chat);
    if (!bountyId) pickBounty();
  });

  s.on("move", ({ x, z }) => {
    const p = players[s.id];
    if (!p) return;
    p.x = clamp(Number(x) || 0, 0, W);
    p.z = clamp(Number(z) || 0, 0, H);
  });

  s.on("hit", (tid) => {
    const a = players[s.id], b = players[tid];
    if (!a || !b || tid === s.id) return;
    if (Math.hypot(a.x - b.x, a.z - b.z) > 3) return;
    b.hp -= 20;
    a.cash += 50;
    io.to(tid).emit("hurt", a.name);
    if (b.hp <= 0) {
      const reward = b.cash + (tid === bountyId ? BOUNTY_REWARD : 0);
      a.cash += reward;
      b.cash = 0;
      b.hp = 100;
      const p = spawn();
      b.x = p.x; b.z = p.z;
      io.emit("news", `${a.name}, ${b.name} oyuncusunu yendi!`);
      io.to(tid).emit("death", a.name);
      if (tid === bountyId) {
        io.emit("news", `Kafa avı tamamlandı! ${a.name} ${BOUNTY_REWARD}$ kazandı`);
        bountyId = null;
        pickBounty();
      }
    }
  });

  s.on("buy", (item) => {
    const a = players[s.id], it = SHOP[item];
    if (!a || !it) return;
    if (a.cash < it.cost) return s.emit("news", "Yetersiz para");
    if (item === "speed") {
      if (a.speed >= 4) return s.emit("news", "Hız zaten max");
      a.speed++;
    } else {
      a.hp = 100;
    }
    a.cash -= it.cost;
  });

  s.on("chat", (msg) => {
    const p = players[s.id];
    if (!p) return;
    const m = { name: p.name, text: String(msg).slice(0, 120) };
    chat.push(m);
    if (chat.length > 30) chat.shift();
    io.emit("chat", m);
  });

  s.on("disconnect", () => {
    delete players[s.id];
    if (s.id === bountyId) { bountyId = null; pickBounty(); }
  });
});

setInterval(() => io.emit("state", { players, bounty: bountyId }), 50);
setInterval(pickBounty, 60000);

server.listen(process.env.PORT || 3000, () => console.log("Hazır"));
