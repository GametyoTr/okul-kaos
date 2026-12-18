const express = require("express");
const http = require("http");
const { Server } = require("socket.io");

const app = express();
app.use(express.static("public"));
app.get("/healthz", (req, res) => res.send("ok"));
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const TICK = 50, W = 100, H = 100, NPC_PER_ROOM = 2;
const RANGE = 3.4, ARC = 0.2, COOLDOWN = 450, SPIN_CD = 3000, SPIN_RANGE = 3.6, NPC_AGGRO = 18;
const SHOP = { x: 50, z: 14 }, SHOP_RANGE = 6.5;
const ROOMS = {
  koridor: { name: "Koridor", cap: 30 },
  sinif: { name: "Sınıf", cap: 30 },
  kantin: { name: "Kantin", cap: 30 },
  spor: { name: "Spor Salonu", cap: 30 },
};
const ITEMS = {
  heal: { name: "Can İksiri", cat: "Yiyecek", price: 100, kind: "use" },
  energy: { name: "Enerji İçeceği", cat: "Yiyecek", price: 80, kind: "use" },
  scooter: { name: "Scooter", cat: "Eşya", price: 250, kind: "use" },
  sopa: { name: "Sopa", cat: "Silah", price: 300, kind: "weapon", dmg: 18, range: 3.7, cd: 520 },
  balta: { name: "Balta", cat: "Silah", price: 900, kind: "weapon", dmg: 28, range: 4.0, cd: 700 },
  testere: { name: "Testere", cat: "Silah", price: 2200, kind: "weapon", dmg: 40, range: 4.3, cd: 900 },
  default: { name: "Standart Pençe", cat: "Pençe", price: 0, kind: "claw", color: 0xf5f5f5, tip: 0xdddddd, glow: null },
  fear: { name: "Fear Claw", cat: "Pençe", price: 500, kind: "claw", color: 0x1c1326, tip: 0xb388ff, glow: 0x9b59b6 },
  attack: { name: "Attack Claw", cat: "Pençe", price: 700, kind: "claw", color: 0xc0392b, tip: 0xf5b041, glow: 0xff6a3d },
  christmas: { name: "Christmas Claw", cat: "Pençe", price: 900, kind: "claw", color: 0x1e8449, tip: 0xffffff, glow: 0xe74c3c },
  fire: { name: "Ateş Claw", cat: "Pençe", price: 1500, kind: "claw", color: 0xff6b00, tip: 0xffe066, glow: 0xff3300 },
};
const PALETTE = ["#e74c3c", "#e67e22", "#f1c40f", "#2ecc71", "#1abc9c", "#3498db", "#9b59b6", "#e84393", "#00cec9", "#fd79a8"];
const NPC_NAMES = ["Öğrenci", "Okul Zombisi", "Koridor Canavarı", "Kantin Ağası"];

const rooms = {};
let tickN = 0;
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const needXp = (lv) => lv * 100;
const rankOf = (p) => (p.lv >= 6 ? "vip" : p.lv >= 3 ? "pro" : "rookie");
const spawnPoint = () => ({ x: rnd(8, W - 8), z: rnd(8, H - 8) });
const hasItem = (id) => Object.prototype.hasOwnProperty.call(ITEMS, id);
const playerOf = (s) => (s.data.room ? rooms[s.data.room].players[s.id] : null);
const weaponOf = (p) => (p.weapon && p.inv[p.weapon] > 0 ? ITEMS[p.weapon] : null);
const online = (name) => Object.values(rooms).some((r) => Object.values(r.players).some((p) => p.name === name));
const roomsInfo = () => Object.fromEntries(Object.entries(ROOMS).map(([id, r]) => [id, { name: r.name, cap: r.cap, count: Object.keys(rooms[id].players).length }]));
const cleanName = (v) => String(v || "").replace(/[<>]/g, "").trim().slice(0, 12);

function cleanStats(s) {
  s = s || {};
  const src = s.inv && typeof s.inv === "object" ? s.inv : {};
  const inv = {};
  for (const k in src) if (hasItem(k)) inv[k] = Math.max(0, Math.min(99, Math.floor(+src[k] || 0)));
  inv.default = 1;
  const lv = Math.max(1, Math.min(999, Math.floor(+s.lv || 1)));
  return {
    cash: Math.max(0, Math.floor(+s.cash || 100)),
    lv,
    xp: Math.max(0, Math.floor(+s.xp || 0)),
    kills: Math.max(0, Math.floor(+s.kills || 0)),
    hits: Math.max(0, Math.floor(+s.hits || 0)),
    inv,
    weapon: s.weapon && ITEMS[s.weapon] && ITEMS[s.weapon].kind === "weapon" && inv[s.weapon] ? s.weapon : null,
    claw: s.claw && ITEMS[s.claw] && ITEMS[s.claw].kind === "claw" && inv[s.claw] ? s.claw : "default",
  };
}

function makeNpc(i) {
  const sp = spawnPoint();
  return {
    id: "n" + i, name: NPC_NAMES[i % NPC_NAMES.length], color: i % 2 ? "#7f8c8d" : "#8e44ad",
    x: sp.x, z: sp.z, ry: 0, hp: 60, mhp: 60, cool: 0, respawnAt: 0, wx: sp.x, wz: sp.z, target: null,
  };
}
for (const id in ROOMS) {
  rooms[id] = { players: {}, npcs: [] };
  for (let i = 0; i < NPC_PER_ROOM; i++) rooms[id].npcs.push(makeNpc(i));
}

const statsOf = (p) => ({ cash: p.cash, lv: p.lv, xp: p.xp, kills: p.kills, hits: p.hits, inv: p.inv, weapon: p.weapon, claw: p.claw });
function sendMe(p) {
  io.to(p.id).emit("me", { inv: p.inv, weapon: p.weapon, claw: p.claw, stats: statsOf(p) });
}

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
  if (rankOf(p) !== before) io.to(p.room).emit("news", `${p.name} rütbe atladı: ${rankOf(p).toUpperCase()}`);
}

function killPlayer(room, a, v) {
  if (a) {
    const loot = Math.floor(v.cash * 0.3);
    v.cash -= loot;
    a.cash += loot;
    a.kills++;
    addXp(a, 60);
    io.to(v.room).emit("news", `${a.name}, ${v.name} oyuncusunu yendi!`);
  } else {
    io.to(v.room).emit("news", `${v.name} zombilere yenildi`);
  }
  v.dead = true;
  v.hp = 0;
  v.sprint = false;
  io.to(v.id).emit("dead", a ? a.name : "Zombi");
  setTimeout(() => {
    if (room.players[v.id] !== v) return;
    const sp = spawnPoint();
    Object.assign(v, { x: sp.x, z: sp.z, y: 0, hp: v.maxHp, en: 100, rage: 0, dead: false });
    io.to(v.id).emit("respawn", { x: sp.x, z: sp.z });
  }, 3000);
}

function npcDie(a, n) {
  n.hp = 0;
  n.target = null;
  n.respawnAt = Date.now() + 8000;
  a.cash += 25;
  a.kills++;
  addXp(a, 40);
  io.to(a.room).emit("news", `${a.name}, ${n.name} yendi! +25$`);
}

function dealDamage(room, a, t, dmg, crit) {
  if (t.hp <= 0) return;
  io.to(a.room).emit("hit", { x: t.x, y: 2, z: t.z, v: dmg, crit });
  t.hp -= dmg;
  if (room.npcs.includes(t)) {
    if (t.hp <= 0) npcDie(a, t);
    else t.target = a.id;
  } else {
    t.rage = Math.min(100, (t.rage || 0) + 5);
    io.to(t.id).emit("hurt", a.name);
    if (t.hp <= 0) killPlayer(room, a, t);
  }
}

const cands = (room, a) => [
  ...Object.values(room.players).filter((p) => p !== a && !p.dead),
  ...room.npcs.filter((n) => n.hp > 0),
];

// NPCs fight back only against the player who hit them (aggro). They never start a fight.
function npcTick(rid, room, now) {
  for (const n of room.npcs) {
    if (n.hp <= 0) {
      if (now >= n.respawnAt) {
        const sp = spawnPoint();
        Object.assign(n, { x: sp.x, z: sp.z, hp: n.mhp, wx: sp.x, wz: sp.z, target: null });
      }
      continue;
    }
    let t = n.target ? room.players[n.target] : null;
    if (t && (t.dead || Math.hypot(t.x - n.x, t.z - n.z) > NPC_AGGRO)) { t = null; n.target = null; }

    if (t) {
      const dx = t.x - n.x, dz = t.z - n.z, bd = Math.hypot(dx, dz) || 0.01;
      n.ry = Math.atan2(dx, dz);
      if (bd > 1.6) {
        n.x = clamp(n.x + (dx / bd) * 0.12, 1, W - 1);
        n.z = clamp(n.z + (dz / bd) * 0.12, 1, H - 1);
      } else if (now >= n.cool) {
        n.cool = now + 1100;
        io.to(rid).emit("swing", "n" + n.id);
        t.hp -= 6;
        io.to(t.id).emit("hurt", "Zombi");
        io.to(rid).emit("hit", { x: t.x, y: 2, z: t.z, v: 6, crit: false });
        if (t.hp <= 0) { killPlayer(room, null, t); n.target = null; }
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

function spawn(s, name, stats, roomId) {
  const room = rooms[roomId];
  if (Object.keys(room.players).length >= ROOMS[roomId].cap) return s.emit("authErr", "Oda dolu");
  const st = cleanStats(stats);
  const lv = st.lv, sp = spawnPoint();
  const p = {
    id: s.id, name, room: roomId,
    color: PALETTE[Math.floor(Math.random() * PALETTE.length)],
    x: sp.x, y: 0, z: sp.z, ry: 0,
    lv, xp: st.xp, cash: st.cash, kills: st.kills, hits: st.hits,
    maxHp: 100 + (lv - 1) * 10, hp: 0, en: 100, rage: 0,
    lastAtk: 0, lastSpin: 0, sprint: false, dead: false,
    inv: st.inv, weapon: st.weapon, claw: st.claw, scooterUntil: 0,
  };
  p.hp = p.maxHp;
  room.players[s.id] = p;
  s.join(roomId);
  s.data.room = roomId;
  s.emit("authOk", { id: s.id, name, color: p.color, rank: rankOf(p), room: roomId, x: sp.x, z: sp.z, items: ITEMS });
  sendMe(p);
}

function leaveRoom(s) {
  const rid = s.data.room;
  if (!rid) return;
  const p = rooms[rid].players[s.id];
  if (p) {
    s.emit("me", { inv: p.inv, weapon: p.weapon, claw: p.claw, stats: statsOf(p) });
    delete rooms[rid].players[s.id];
  }
  s.leave(rid);
  s.data.room = null;
}

io.on("connection", (s) => {
  s.data.room = null;

  s.on("rooms", (cb) => typeof cb === "function" && cb(roomsInfo()));

  s.on("auth", (d) => {
    d = d || {};
    if (s.data.room) return;
    if (!rooms[d.room]) return s.emit("authErr", "Oda seç");
    const name = cleanName(d.name);
    if (name.length < 3) return s.emit("authErr", "İsim en az 3 karakter");
    if (online(name)) return s.emit("authErr", "Bu isim şu an oyunda");
    spawn(s, name, d.stats, d.room);
  });

  s.on("leave", () => leaveRoom(s));

  s.on("move", (m) => {
    const p = playerOf(s);
    if (!p || !m || p.dead) return;
    p.x = clamp(Number(m.x) || 0, 1, W - 1);
    p.z = clamp(Number(m.z) || 0, 1, H - 1);
    p.y = clamp(Number(m.y) || 0, 0, 4);
    p.ry = Number(m.ry) || 0;
    p.sprint = !!m.sprint;
  });

  s.on("attack", () => {
    const a = playerOf(s);
    if (!a || a.dead) return;
    const now = Date.now(), w = weaponOf(a);
    const cd = w ? w.cd : COOLDOWN, range = w ? w.range : RANGE;
    if (now - a.lastAtk < cd) return;
    a.lastAtk = now;
    io.to(a.room).emit("swing", "p" + s.id);
    const room = rooms[a.room];
    const fx = Math.sin(a.ry), fz = Math.cos(a.ry);
    let best = null, bd = range;
    for (const t of cands(room, a)) {
      const dx = t.x - a.x, dz = t.z - a.z, d = Math.hypot(dx, dz);
      if (d > bd) continue;
      if (d > 0.01 && (dx * fx + dz * fz) / d < ARC) continue;
      best = t; bd = d;
    }
    if (!best) return;
    const crit = a.rage >= 100;
    let dmg = (w ? w.dmg : 12) + Math.floor(a.lv * 1.2);
    if (crit) { dmg *= 2; a.rage = 0; }
    else a.rage = Math.min(100, a.rage + 8);
    a.hits++;
    addXp(a, 8);
    dealDamage(room, a, best, dmg, crit);
  });

  s.on("spin", () => {
    const a = playerOf(s);
    if (!a || a.dead) return;
    const now = Date.now();
    if (now - a.lastSpin < SPIN_CD) return;
    a.lastSpin = now;
    io.to(a.room).emit("spin", "p" + s.id);
    const room = rooms[a.room], w = weaponOf(a);
    const dmg = Math.floor((w ? w.dmg : 12) * 0.8) + a.lv;
    for (const t of cands(room, a)) {
      if (Math.hypot(t.x - a.x, t.z - a.z) <= SPIN_RANGE) dealDamage(room, a, t, dmg, false);
    }
  });

  s.on("quickHeal", () => {
    const p = playerOf(s);
    if (!p || p.dead) return;
    if (!(p.inv.heal > 0)) return s.emit("news", "Can iksiri yok");
    if (p.hp >= p.maxHp) return s.emit("news", "Canın zaten dolu");
    p.inv.heal--;
    p.hp = p.maxHp;
    sendMe(p);
  });

  s.on("buy", (id) => {
    const p = playerOf(s);
    if (!p || p.dead || !hasItem(id)) return;
    const it = ITEMS[id];
    if (Math.hypot(p.x - SHOP.x, p.z - SHOP.z) > SHOP_RANGE) return s.emit("news", "Satıcıya yaklaş");
    if (it.kind !== "use" && p.inv[id]) return s.emit("news", "Bunu zaten aldın");
    if (p.cash < it.price) return s.emit("news", "Yetersiz para");
    p.cash -= it.price;
    p.inv[id] = it.kind === "use" ? (p.inv[id] || 0) + 1 : 1;
    sendMe(p);
  });

  s.on("use", (id) => {
    const p = playerOf(s);
    if (!p || p.dead || !hasItem(id) || !(p.inv[id] > 0)) return;
    if (ITEMS[id].kind !== "use") return;
    if (id === "heal") {
      if (p.hp >= p.maxHp) return s.emit("news", "Canın zaten dolu");
      p.hp = p.maxHp;
    } else if (id === "energy") {
      if (p.en >= 100) return s.emit("news", "Enerjin zaten dolu");
      p.en = 100;
    } else {
      if (p.scooterUntil > Date.now()) return s.emit("news", "Scooter zaten aktif");
      p.scooterUntil = Date.now() + 8000;
    }
    p.inv[id]--;
    sendMe(p);
  });

  s.on("equip", (id) => {
    const p = playerOf(s);
    if (!p || p.dead || !hasItem(id)) return;
    if (ITEMS[id].kind !== "weapon" || !(p.inv[id] > 0)) return;
    p.weapon = p.weapon === id ? null : id;
    sendMe(p);
  });

  s.on("claw", (id) => {
    const p = playerOf(s);
    if (!p || !hasItem(id)) return;
    if (ITEMS[id].kind !== "claw" || !(p.inv[id] > 0)) return;
    p.claw = id;
    sendMe(p);
  });

  s.on("disconnect", () => leaveRoom(s));
});

setInterval(() => {
  const now = Date.now();
  tickN++;
  for (const rid in rooms) {
    const room = rooms[rid];
    npcTick(rid, room, now);
    const pl = {};
    for (const id in room.players) {
      const p = room.players[id];
      if (p.sprint && p.en > 0 && !p.dead) p.en = Math.max(0, p.en - 1.25);
      else p.en = Math.min(100, p.en + 0.5);
      pl[id] = {
        n: p.name, c: p.color, x: p.x, y: p.y, z: p.z, ry: p.ry,
        hp: Math.max(0, Math.round(p.hp)), mhp: p.maxHp,
        en: Math.round(p.en), rg: Math.round(p.rage),
        cash: p.cash, lv: p.lv, xp: p.xp, nxp: needXp(p.lv),
        k: p.kills, rank: rankOf(p), dead: p.dead,
        w: weaponOf(p) ? p.weapon : null,
        cl: p.claw,
        sc: Math.max(0, p.scooterUntil - now),
      };
    }
    const nl = room.npcs.map((n) => ({
      id: n.id, n: n.name, c: n.color, x: n.x, z: n.z, ry: n.ry,
      hp: Math.max(0, Math.round(n.hp)), mhp: n.mhp,
    }));
    const top = Object.values(room.players)
      .sort((a, b) => b.kills - a.kills)
      .slice(0, 5)
      .map((p) => ({ n: p.name, k: p.kills }));
    io.to(rid).emit("state", { pl, nl, top });
    if (tickN % 20 === 0) for (const id in room.players) sendMe(room.players[id]);
  }
}, TICK);

server.listen(process.env.PORT || 3000, () => console.log("Hazır"));
