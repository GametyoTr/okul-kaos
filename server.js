const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
app.use(express.static("public"));
app.get("/healthz", (req, res) => res.send("ok"));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const W = 80, H = 80;
const TICK = 50;
const RANGE = 3.2;
const COOLDOWN = 420;
const BOUNTY_CASH = 300, BOUNTY_XP = 150, BOUNTY_EVERY = 90000;
const PALETTE = ["#e74c3c", "#e67e22", "#f1c40f", "#2ecc71", "#1abc9c", "#3498db", "#9b59b6", "#e84393", "#00cec9", "#fd79a8"];
const ITEMS = { heal: 100, energy: 80, scooter: 50 };
const TASKS = [
  { id: "hits10", t: "10 vuruş yap", key: "hits", goal: 10, reward: 200 },
  { id: "kill1", t: "1 oyuncu yen", key: "kills", goal: 1, reward: 150 },
  { id: "lv3", t: "Level 3 ol", key: "lv", goal: 3, reward: 300 },
];

// Cosmetic rank tiers - purely visual, driven by level. "vip" unlocks crown+cape+glow client-side.
function rankOf(p) {
  if (p.lv >= 6) return "vip";
  if (p.lv >= 3) return "pro";
  return "rookie";
}

const players = {};
let bountyId = null;
let nextBountyAt = 0;

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const needXp = (lv) => lv * 100;
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const spawnPoint = () => ({ x: rnd(6, W - 6), z: rnd(6, H - 6) });
const hasItem = (k) => Object.prototype.hasOwnProperty.call(ITEMS, k);

function bountyInfo() {
  return bountyId && players[bountyId] ? { id: bountyId, name: players[bountyId].name } : null;
}

function pickBounty() {
  const ids = Object.keys(players);
  bountyId = ids.length >= 2 ? ids[Math.floor(Math.random() * ids.length)] : null;
  nextBountyAt = Date.now() + BOUNTY_EVERY;
  io.emit("bounty", bountyInfo());
}

function sendMe(p) {
  io.to(p.id).emit("me", {
    hits: p.hits,
    kills: p.kills,
    inv: p.inv,
    rank: rankOf(p),
    tasks: TASKS.map((t) => ({
      t: t.t,
      progress: Math.min(t.key === "lv" ? p.lv : p[t.key], t.goal),
      goal: t.goal,
      reward: t.reward,
      done: !!p.claimed[t.id],
    })),
  });
}

function checkTasks(p) {
  for (const t of TASKS) {
    if (p.claimed[t.id]) continue;
    const val = t.key === "lv" ? p.lv : p[t.key];
    if (val >= t.goal) {
      p.claimed[t.id] = true;
      p.cash += t.reward;
      io.to(p.id).emit("news", `Görev tamam: ${t.t} (+${t.reward}$)`);
    }
  }
}

function addXp(p, n) {
  p.xp += n;
  const prevRank = rankOf(p);
  while (p.xp >= needXp(p.lv)) {
    p.xp -= needXp(p.lv);
    p.lv++;
    p.maxHp += 10;
    p.hp = p.maxHp;
    io.to(p.id).emit("levelup", p.lv);
  }
  if (rankOf(p) !== prevRank && rankOf(p) === "vip") {
    io.emit("news", `${p.name} artık VIP!`);
  }
}

function kill(a, v) {
  const loot = Math.floor(v.cash * 0.5);
  v.cash -= loot;
  a.cash += loot;
  a.kills++;
  addXp(a, 60);
  const wasBounty = bountyId === v.id;
  if (wasBounty) {
    a.cash += BOUNTY_CASH;
    addXp(a, BOUNTY_XP);
    io.emit("news", `Kafa avı tamamlandı! ${a.name} ${BOUNTY_CASH}$ kazandı`);
  } else {
    io.emit("news", `${a.name}, ${v.name} oyuncusunu yendi!`);
  }
  const sp = spawnPoint();
  v.x = sp.x; v.z = sp.z; v.y = 0;
  v.hp = v.maxHp; v.energy = 100; v.rage = 0; v.scooterUntil = 0;
  io.to(v.id).emit("respawn", { x: v.x, z: v.z });
  io.to(v.id).emit("death", a.name);
  sendMe(v);
  if (wasBounty) pickBounty();
}

io.on("connection", (s) => {
  s.on("join", (data) => {
    const raw = data && data.name ? String(data.name) : "Oyuncu";
    const name = raw.replace(/[<>]/g, "").slice(0, 12) || "Oyuncu";
    const sp = spawnPoint();
    players[s.id] = {
      id: s.id, name,
      color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
      x: sp.x, y: 0, z: sp.z, ry: 0,
      hp: 100, maxHp: 100, energy: 100, rage: 0,
      cash: 100, lv: 1, xp: 0, hits: 0, kills: 0,
      inv: { heal: 0, energy: 0, scooter: 0 },
      claimed: {}, lastAtk: 0, sprint: false, scooterUntil: 0,
    };
    s.emit("init", { id: s.id, bounty: bountyInfo() });
    sendMe(players[s.id]);
    if (!bountyId) pickBounty();
  });

  s.on("move", (m) => {
    const p = players[s.id];
    if (!p || !m) return;
    p.x = clamp(Number(m.x) || 0, 1, W - 1);
    p.z = clamp(Number(m.z) || 0, 1, H - 1);
    p.y = clamp(Number(m.y) || 0, 0, 4);
    p.ry = Number(m.ry) || 0;
    p.sprint = !!m.sprint;
  });

  s.on("attack", (strong) => {
    const a = players[s.id];
    if (!a) return;
    const now = Date.now();
    if (now - a.lastAtk < COOLDOWN) return;
    a.lastAtk = now;
    io.emit("swing", s.id);

    let targetId = null, best = RANGE;
    for (const id in players) {
      if (id === s.id) continue;
      const d = dist(a, players[id]);
      if (d < best) { best = d; targetId = id; }
    }
    if (!targetId) return;

    let dmg = 12, big = false;
    if (strong) {
      if (a.rage >= 50) { dmg = 35; big = true; a.rage -= 50; }
      else s.emit("news", "Güçlü vuruş için 50 rage lazım");
    }
    const v = players[targetId];
    v.hp -= dmg;
    a.hits++;
    a.rage = Math.min(100, a.rage + 6);
    v.rage = Math.min(100, v.rage + 4);
    addXp(a, 10);
    io.emit("dmg", { x: v.x, y: 2.2, z: v.z, v: dmg, big });
    io.to(v.id).emit("hurt", a.name);
    if (v.hp <= 0) kill(a, v);
    checkTasks(a);
    sendMe(a);
  });

  s.on("buy", (item) => {
    const p = players[s.id];
    if (!p || !hasItem(item)) return;
    if (p.cash < ITEMS[item]) return s.emit("news", "Yetersiz para");
    p.cash -= ITEMS[item];
    p.inv[item]++;
    sendMe(p);
  });

  s.on("use", (item) => {
    const p = players[s.id];
    if (!p || !hasItem(item) || p.inv[item] <= 0) return;
    if (item === "heal") {
      if (p.hp >= p.maxHp) return s.emit("news", "Canın zaten dolu");
      p.hp = p.maxHp;
    } else if (item === "energy") {
      if (p.energy >= 100) return s.emit("news", "Enerjin zaten dolu");
      p.energy = 100;
    } else {
      if (p.scooterUntil > Date.now()) return s.emit("news", "Scooter zaten aktif");
      p.scooterUntil = Date.now() + 8000;
    }
    p.inv[item]--;
    sendMe(p);
  });

  s.on("disconnect", () => {
    delete players[s.id];
    if (bountyId === s.id) pickBounty();
  });
});

setInterval(() => {
  const now = Date.now();
  const out = {};
  for (const id in players) {
    const p = players[id];
    if (p.sprint && p.energy > 0) p.energy = Math.max(0, p.energy - 25 * TICK / 1000);
    else p.energy = Math.min(100, p.energy + 10 * TICK / 1000);
    out[id] = {
      id, n: p.name, c: p.color,
      x: p.x, y: p.y, z: p.z, ry: p.ry,
      hp: Math.max(0, Math.round(p.hp)), mhp: p.maxHp,
      en: Math.round(p.energy), rg: Math.round(p.rage),
      cash: p.cash, lv: p.lv, xp: p.xp, nxp: needXp(p.lv),
      sc: Math.max(0, p.scooterUntil - now),
      rank: rankOf(p),
    };
  }
  io.emit("state", out);
  if (now >= nextBountyAt) pickBounty();
}, TICK);

server.listen(process.env.PORT || 3000, () => console.log("Hazır"));
