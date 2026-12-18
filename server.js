const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
app.use(express.static("public"));
app.get("/healthz", (req, res) => res.send("ok"));
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const W = 120, H = 120, TICK = 50;
const RANGE = 3.4, ARC = 0.2, COOLDOWN = 450;
const SHOP = { x: 60, z: 20 }, SHOP_RANGE = 6.5;
const PRICES = { heal: 100, energy: 80 };
const PALETTE = ["#e74c3c", "#e67e22", "#f1c40f", "#2ecc71", "#1abc9c", "#3498db", "#9b59b6", "#e84393", "#00cec9", "#fd79a8"];
const NPC_NAMES = ["Öğrenci", "Okul Zombisi", "Koridor Canavarı"];
const NPC_COUNT = 14;

const accounts = {};
const players = {};
const npcs = [];

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const needXp = (lv) => lv * 100;
const rankOf = (p) => (p.lv >= 6 ? "vip" : p.lv >= 3 ? "pro" : "rookie");
const hash = (s) => crypto.createHash("sha256").update(s).digest("hex");
const spawnPoint = () => ({ x: rnd(8, W - 8), z: rnd(8, H - 8) });

function makeNpc(i) {
  const sp = spawnPoint();
  return {
    id: "n" + i, name: NPC_NAMES[i % NPC_NAMES.length], color: i % 2 ? "#7f8c8d" : "#8e44ad",
    x: sp.x, z: sp.z, ry: 0, hp: 60, mhp: 60, cool: 0, respawnAt: 0,
    wx: sp.x, wz: sp.z,
  };
}
for (let i = 0; i < NPC_COUNT; i++) npcs.push(makeNpc(i));

function addXp(p, n) {
  const before = rankOf(p);
  p.xp += n;
  while (p.xp >= needXp(p.lv)) {
    p.xp -= needXp(p.lv);
    p.lv++;
    p.maxHp += 10;
    p.hp = p.maxHp;
    io.to(p.id).emit("news", `Seviye ${p.lv}!`);
  }
  if (rankOf(p) !== before) io.emit("news", `${p.name} rütbe atladı: ${rankOf(p).toUpperCase()}`);
}

function killPlayer(a, v) {
  if (a) {
    const loot = Math.floor(v.cash * 0.3);
    v.cash -= loot;
    a.cash += loot;
    a.kills++;
    addXp(a, 60);
    io.emit("news", `${a.name}, ${v.name} oyuncusunu yendi!`);
  } else {
    io.emit("news", `${v.name} zombiler tarafından yere serildi`);
  }
  v.dead = true;
  v.hp = 0;
  v.sprint = false;
  io.to(v.id).emit("dead", a ? a.name : "Zombi");
  setTimeout(() => {
    if (players[v.id] !== v) return;
    const sp = spawnPoint();
    Object.assign(v, { x: sp.x, z: sp.z, y: 0, hp: v.maxHp, en: 100, rage: 0, dead: false });
    io.to(v.id).emit("respawn", { x: sp.x, z: sp.z });
  }, 3000);
}

function npcDie(a, n) {
  n.hp = 0;
  n.respawnAt = Date.now() + 8000;
  a.cash += 25;
  a.kills++;
  addXp(a, 40);
  io.emit("news", `${a.name}, ${n.name} yendi! +25$`);
}

function npcTick(now) {
  for (const n of npcs) {
    if (n.hp <= 0) {
      if (now >= n.respawnAt) {
        const sp = spawnPoint();
        Object.assign(n, { x: sp.x, z: sp.z, hp: n.mhp, wx: sp.x, wz: sp.z });
      }
      continue;
    }
    let t = null, bd = 12;
    for (const p of Object.values(players)) {
      if (p.dead) continue;
      const d = Math.hypot(p.x - n.x, p.z - n.z);
      if (d < bd) { bd = d; t = p; }
    }
    if (t) {
      const dx = t.x - n.x, dz = t.z - n.z;
      n.ry = Math.atan2(dx, dz);
      if (bd > 1.6) {
        n.x = clamp(n.x + (dx / bd) * 0.11, 1, W - 1);
        n.z = clamp(n.z + (dz / bd) * 0.11, 1, H - 1);
      } else if (now >= n.cool) {
        n.cool = now + 1100;
        t.hp -= 6;
        io.to(t.id).emit("hurt", "Zombi");
        io.emit("hit", { x: t.x, y: 2, z: t.z, v: 6, crit: false });
        if (t.hp <= 0) killPlayer(null, t);
      }
    } else {
      if (Math.hypot(n.wx - n.x, n.wz - n.z) < 0.6 || Math.random() < 0.01) {
        n.wx = clamp(n.x + rnd(-10, 10), 2, W - 2);
        n.wz = clamp(n.z + rnd(-10, 10), 2, H - 2);
      }
      const dx = n.wx - n.x, dz = n.wz - n.z, d = Math.hypot(dx, dz) || 1;
      n.x += (dx / d) * 0.05;
      n.z += (dz / d) * 0.05;
      n.ry = Math.atan2(dx, dz);
    }
  }
}

function spawn(s, name, acc) {
  if (players[s.id]) return;
  const st = (acc && acc.stats) || {};
  const sp = spawnPoint();
  const lv = st.lv || 1;
  const p = {
    id: s.id, name, acc, color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
    x: sp.x, y: 0, z: sp.z, ry: 0,
    maxHp: 100 + (lv - 1) * 10, hp: 0, en: 100, rage: 0,
    cash: st.cash ?? 100, lv, xp: st.xp || 0, kills: st.kills || 0, hits: st.hits || 0,
    lastAtk: 0, sprint: false, dead: false,
  };
  p.hp = p.maxHp;
  players[s.id] = p;
  s.emit("authOk", { id: s.id, name, color: p.color, rank: rankOf(p), x: sp.x, z: sp.z });
}

io.on("connection", (s) => {
  s.on("auth", (d) => {
    d = d || {};
    if (d.mode === "guest") return spawn(s, "Misafir" + Math.floor(rnd(100, 999)), null);
    const user = String(d.user || "").replace(/[^\w]/g, "").slice(0, 12);
    const pass = String(d.pass || "").slice(0, 40);
    if (user.length < 3) return s.emit("authErr", "Kullanıcı adı en az 3 karakter");
    if (pass.length < 4) return s.emit("authErr", "Şifre en az 4 karakter");
    if (d.mode === "register") {
      if (accounts[user]) return s.emit("authErr", "Bu isim alınmış");
      accounts[user] = { hash: hash(pass), stats: null };
    } else {
      const acc = accounts[user];
      if (!acc || acc.hash !== hash(pass)) return s.emit("authErr", "Kullanıcı veya şifre hatalı");
    }
    if (Object.values(players).some((p) => p.name === user)) return s.emit("authErr", "Bu hesap zaten oyunda");
    spawn(s, user, accounts[user]);
  });

  s.on("move", (m) => {
    const p = players[s.id];
    if (!p || !m || p.dead) return;
    p.x = clamp(Number(m.x) || 0, 1, W - 1);
    p.z = clamp(Number(m.z) || 0, 1, H - 1);
    p.y = clamp(Number(m.y) || 0, 0, 4);
    p.ry = Number(m.ry) || 0;
    p.sprint = !!m.sprint;
  });

  s.on("attack", () => {
    const a = players[s.id];
    if (!a || a.dead) return;
    const now = Date.now();
    if (now - a.lastAtk < COOLDOWN) return;
    a.lastAtk = now;
    io.emit("swing", s.id);

    const fx = Math.sin(a.ry), fz = Math.cos(a.ry);
    let best = null, bd = RANGE;
    const cands = [...Object.values(players).filter((p) => p !== a && !p.dead), ...npcs.filter((n) => n.hp > 0)];
    for (const t of cands) {
      const dx = t.x - a.x, dz = t.z - a.z, d = Math.hypot(dx, dz);
      if (d > bd) continue;
      if (d > 0.01 && (dx * fx + dz * fz) / d < ARC) continue;
      best = t; bd = d;
    }
    if (!best) return;

    let dmg = 12 + Math.floor(a.lv * 1.5);
    const crit = a.rage >= 100;
    if (crit) { dmg *= 2; a.rage = 0; }
    else a.rage = Math.min(100, a.rage + 8);
    a.hits++;
    addXp(a, 8);
    io.emit("hit", { x: best.x, y: 2, z: best.z, v: dmg, crit });

    if (npcs.includes(best)) {
      best.hp -= dmg;
      if (best.hp <= 0) npcDie(a, best);
    } else {
      best.hp -= dmg;
      best.rage = Math.min(100, best.rage + 5);
      io.to(best.id).emit("hurt", a.name);
      if (best.hp <= 0) killPlayer(a, best);
    }
  });

  s.on("buy", (item) => {
    const p = players[s.id];
    if (!p || p.dead) return;
    if (!Object.prototype.hasOwnProperty.call(PRICES, item)) return;
    if (Math.hypot(p.x - SHOP.x, p.z - SHOP.z) > SHOP_RANGE) return s.emit("news", "Market görevlisine yaklaş");
    if (p.cash < PRICES[item]) return s.emit("news", "Yetersiz para");
    if (item === "heal" && p.hp >= p.maxHp) return s.emit("news", "Canın zaten dolu");
    p.cash -= PRICES[item];
    if (item === "heal") p.hp = p.maxHp;
    else p.en = 100;
  });

  s.on("disconnect", () => {
    const p = players[s.id];
    if (!p) return;
    if (p.acc) p.acc.stats = { cash: p.cash, lv: p.lv, xp: p.xp, kills: p.kills, hits: p.hits };
    delete players[s.id];
  });
});

setInterval(() => {
  const now = Date.now();
  npcTick(now);

  const pl = {};
  for (const id in players) {
    const p = players[id];
    if (p.sprint && p.en > 0 && !p.dead) p.en = Math.max(0, p.en - 1.25);
    else p.en = Math.min(100, p.en + 0.5);
    pl[id] = {
      n: p.name, c: p.color, x: p.x, y: p.y, z: p.z, ry: p.ry,
      hp: Math.max(0, Math.round(p.hp)), mhp: p.maxHp,
      en: Math.round(p.en), rg: Math.round(p.rage),
      cash: p.cash, lv: p.lv, xp: p.xp, nxp: needXp(p.lv),
      k: p.kills, rank: rankOf(p), dead: p.dead,
    };
  }
  const nl = npcs.map((n) => ({
    id: n.id, n: n.name, c: n.color, x: n.x, z: n.z, ry: n.ry,
    hp: Math.max(0, Math.round(n.hp)), mhp: n.mhp,
  }));
  const top = Object.values(players)
    .sort((a, b) => b.kills - a.kills)
    .slice(0, 5)
    .map((p) => ({ n: p.name, k: p.kills }));
  io.emit("state", { pl, nl, top });
}, TICK);

server.listen(process.env.PORT || 3000, () => console.log("Hazır"));
