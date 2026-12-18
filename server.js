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
  koridor: { name: "Koridor", cap: 30, minLv: 1 },
  sinif: { name: "Sınıf", cap: 30, minLv: 3 },
  kantin: { name: "Kantin", cap: 30, minLv: 5 },
  spor: { name: "Spor Salonu", cap: 30, minLv: 8 },
  sokak: { name: "Sokak", cap: 30, minLv: 10 },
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
const CRATES = [];
const TASKS = [
  { id: "clean", name: "Yer temizleme", x: 25, z: 25, time: 3, reward: 150, cd: 30000 },
  { id: "locker", name: "Dolap kontrolü", x: 75, z: 25, time: 3, reward: 200, cd: 30000 },
  { id: "canteen", name: "Kantin servisi", x: 25, z: 75, time: 3, reward: 120, cd: 30000 },
  { id: "dovme", name: "Dövme alanı", x: 75, z: 75, time: 4, reward: 400, cd: 60000 },
];
const nearCrate = (p, r) => CRATES.some((c) => Math.hypot(p.x - c.x, p.z - c.z) <= r);
const DUEL_ARENA = [{ x: 45, z: 42 }, { x: 55, z: 58 }];
const DUEL_TIME = 60000, DUEL_REWARD = 150, TRADE_RANGE = 6;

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
const roomsInfo = () => Object.fromEntries(Object.entries(ROOMS).map(([id, r]) => [id, { name: r.name, cap: r.cap, minLv: r.minLv, count: Object.keys(rooms[id].players).length }]));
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

let auctions = [], auctionId = 1;
const isOnline = (p) => !!p && !!rooms[p.room] && rooms[p.room].players[p.id] === p;

function auctionView(now) {
  return auctions.map((a) => ({
    id: a.id, item: a.item, seller: a.seller.name, min: a.min,
    bid: a.bid, bidder: a.bidder ? a.bidder.name : null, left: Math.max(0, a.end - now),
  }));
}

function finishAuction(a) {
  auctions = auctions.filter((x) => x !== a);
  if (a.bidder && isOnline(a.bidder)) {
    a.bidder.inv[a.item] = (a.bidder.inv[a.item] || 0) + 1;
    if (isOnline(a.seller)) a.seller.cash += a.bid;
    io.to(a.bidder.id).emit("news", `İhale kazandın: ${ITEMS[a.item].name}`);
    sendMe(a.bidder);
  } else if (isOnline(a.seller)) {
    a.seller.inv[a.item] = (a.seller.inv[a.item] || 0) + 1;
    io.to(a.seller.id).emit("news", "İhale teklifsiz bitti, eşyan geri geldi");
    sendMe(a.seller);
  }
}

function makeNpc(i) {
  const sp = spawnPoint();
  return {
    id: "n" + i, name: NPC_NAMES[i % NPC_NAMES.length], color: i % 2 ? "#7f8c8d" : "#8e44ad",
    x: sp.x, z: sp.z, ry: 0, hp: 60, mhp: 60, cool: 0, respawnAt: 0, wx: sp.x, wz: sp.z, target: null,
  };
}
for (const id in ROOMS) {
  rooms[id] = {
    players: {}, npcs: [],
    cars: id === "sokak" ? [0, 1, 2].map((i) => ({ x: 0, z: 20 + i * 30, dir: i % 2 ? 1 : -1, speed: 0.35 + i * 0.1, cd: {} })) : [],
  };
  for (let i = 0; i < NPC_PER_ROOM; i++) rooms[id].npcs.push(makeNpc(i));
  rooms[id].npcs.push({
    id: "b" + id, name: "Okul Müdürü", color: "#8e0000", x: 50, z: 50, ry: 0,
    hp: 600, mhp: 600, cool: 0, respawnAt: 0, wx: 50, wz: 50, target: null, boss: true,
  });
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

function endDuel(room, loser) {
  const w = room.players[loser.duel];
  loser.duel = null;
  if (w) {
    w.duel = null;
    w.cash += DUEL_REWARD;
    io.to(w.id).emit("duelEnd", "win");
  }
  io.to(loser.id).emit("duelEnd", "lose");
}

function sendTrade(t) {
  for (const [me, other] of [[t.pa, t.pb], [t.pb, t.pa]]) {
    io.to(me.id).emit("trade", { with: other.name, mine: t.offers[me.id], theirs: t.offers[other.id], inv: me.inv });
  }
}

function endTrade(t, msg) {
  for (const p of [t.pa, t.pb]) {
    if (!p) continue;
    p.trade = null;
    io.to(p.id).emit("tradeClose");
    if (msg) io.to(p.id).emit("news", msg);
  }
}

function canGive(giver, receiver, item) {
  if (!item) return true;
  if (!(giver.inv[item] > 0)) return false;
  return ITEMS[item].kind === "use" || !receiver.inv[item];
}

function transfer(giver, receiver, o) {
  giver.cash -= o.cash;
  receiver.cash += o.cash;
  if (o.item) {
    giver.inv[o.item]--;
    if (giver.inv[o.item] <= 0) {
      if (giver.weapon === o.item) giver.weapon = null;
      if (giver.claw === o.item) giver.claw = "default";
    }
    receiver.inv[o.item] = (receiver.inv[o.item] || 0) + 1;
  }
}

function killPlayer(room, a, v) {
  if (v.duel) endDuel(room, v);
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
  n.respawnAt = Date.now() + (n.boss ? 60000 : 8000);
  const drop = n.boss ? 2000 : Math.random() < 0.5 ? 100 : 200;
  a.cash += drop;
  a.kills++;
  addXp(a, 40);
  io.to(a.room).emit("news", `${a.name}, ${n.name} yendi! +${drop}$`);
  if (Math.random() < 0.1) {
    a.cash += 1000;
    io.to(a.room).emit("news", `${a.name} şanslı! Ödül: +1000$`);
  }
}

function dealDamage(room, a, t, dmg, crit) {
  if (t.hp <= 0) return;
  if (!room.npcs.includes(t) && t.shieldUntil > Date.now()) dmg = Math.max(1, Math.round(dmg * 0.2));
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

const cands = (room, a) => {
  if (a.duel) {
    const o = room.players[a.duel];
    return o && !o.dead ? [o] : [];
  }
  return [
    ...Object.values(room.players).filter((p) => p !== a && !p.dead && !p.hidden && !p.duel),
    ...room.npcs.filter((n) => n.hp > 0),
  ];
};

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
    if (t && (t.dead || t.hidden || Math.hypot(t.x - n.x, t.z - n.z) > NPC_AGGRO)) { t = null; n.target = null; }

    if (t) {
      const dx = t.x - n.x, dz = t.z - n.z, bd = Math.hypot(dx, dz) || 0.01;
      n.ry = Math.atan2(dx, dz);
      if (bd > 1.6) {
        n.x = clamp(n.x + (dx / bd) * 0.12, 1, W - 1);
        n.z = clamp(n.z + (dz / bd) * 0.12, 1, H - 1);
      } else if (now >= n.cool) {
        n.cool = now + 1100;
        io.to(rid).emit("swing", "n" + n.id);
        const base = n.boss ? 22 : 10;
        const nd = t.shieldUntil > now ? Math.round(base * 0.2) : base;
        t.hp -= nd;
        io.to(t.id).emit("hurt", "Zombi");
        io.to(rid).emit("hit", { x: t.x, y: 2, z: t.z, v: nd, crit: false });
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
  const reqLv = ROOMS[roomId].minLv;
  if ((stats && +stats.lv || 1) < reqLv) return s.emit("authErr", `Bu oda için seviye ${reqLv} gerekli`);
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
    hidden: false, shieldUntil: 0, shieldCd: 0, taskCd: {}, taskProg: {},
    duel: null, duelEnd: 0, trade: null,
  };
  p.hp = p.maxHp;
  room.players[s.id] = p;
  s.join(roomId);
  s.data.room = roomId;
  s.emit("authOk", { id: s.id, name, color: p.color, rank: rankOf(p), room: roomId, x: sp.x, z: sp.z, items: ITEMS, crates: CRATES, tasks: TASKS });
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
    const nx = clamp(Number(m.x) || 0, 1, W - 1), nz = clamp(Number(m.z) || 0, 1, H - 1);
    // Max 0.9 units per 50ms event (sprint + scooter is ~0.68). Anything faster is rejected.
    if (Math.hypot(nx - p.x, nz - p.z) > 0.9) return;
    p.x = nx;
    p.z = nz;
    p.y = clamp(Number(m.y) || 0, 0, 4);
    p.ry = Number(m.ry) || 0;
    p.sprint = !!m.sprint;
    if (p.hidden && !nearCrate(p, 2.4)) p.hidden = false;
  });

  s.on("attack", () => {
    const a = playerOf(s);
    if (!a || a.dead) return;
    a.hidden = false;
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
    let dmg = (w ? Math.round(w.dmg * 1.5) : 18) + Math.floor(a.lv * 2);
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

  s.on("shield", () => {
    const p = playerOf(s);
    if (!p || p.dead) return;
    const now = Date.now();
    if (now < p.shieldCd) return;
    p.shieldUntil = now + 2000;
    p.shieldCd = now + 8000;
    p.hidden = false;
  });



  s.on("duelReq", (tid) => {
    const a = playerOf(s);
    if (!a || a.dead || a.duel) return;
    const b = rooms[a.room].players[tid];
    if (!b || b === a || b.dead || b.duel) return s.emit("news", "Oyuncu müsait değil");
    io.to(b.id).emit("duelInvite", { from: s.id, name: a.name });
    s.emit("news", `${b.name} oyuncusuna düello teklifi gönderildi`);
  });

  s.on("duelAccept", (fid) => {
    const b = playerOf(s);
    if (!b || b.dead || b.duel) return;
    const a = rooms[b.room].players[fid];
    if (!a || a.dead || a.duel) return;
    a.duel = b.id;
    b.duel = a.id;
    a.duelEnd = b.duelEnd = Date.now() + DUEL_TIME;
    a.x = DUEL_ARENA[0].x; a.z = DUEL_ARENA[0].z;
    b.x = DUEL_ARENA[1].x; b.z = DUEL_ARENA[1].z;
    a.hidden = b.hidden = false;
    io.to(a.id).emit("duelStart", { vs: b.name });
    io.to(b.id).emit("duelStart", { vs: a.name });
    io.to(a.id).emit("respawn", { x: a.x, z: a.z });
    io.to(b.id).emit("respawn", { x: b.x, z: b.z });
  });

  s.on("duelDecline", (fid) => {
    const b = playerOf(s);
    if (b) io.to(fid).emit("news", `${b.name} düelloyu reddetti`);
  });

  s.on("tradeReq", (tid) => {
    const a = playerOf(s);
    if (!a || a.trade) return;
    const b = rooms[a.room].players[tid];
    if (!b || b === a || b.trade || b.duel) return s.emit("news", "Oyuncu müsait değil");
    if (Math.hypot(a.x - b.x, a.z - b.z) > TRADE_RANGE) return s.emit("news", "Takas için daha yakına git");
    io.to(b.id).emit("tradeInvite", { from: s.id, name: a.name });
  });

  s.on("tradeAccept", (fid) => {
    const b = playerOf(s);
    if (!b || b.trade || b.duel) return;
    const a = rooms[b.room].players[fid];
    if (!a || a.trade || a.duel) return;
    if (Math.hypot(a.x - b.x, a.z - b.z) > TRADE_RANGE + 2) return s.emit("news", "Takas için yakında olmalı");
    const t = {
      pa: a, pb: b,
      offers: { [a.id]: { cash: 0, item: null, ok: false }, [b.id]: { cash: 0, item: null, ok: false } },
    };
    a.trade = t;
    b.trade = t;
    sendTrade(t);
  });

  s.on("tradeOffer", (d) => {
    const p = playerOf(s);
    const t = p && p.trade;
    if (!t) return;
    d = d || {};
    const cash = Math.max(0, Math.min(p.cash, Math.floor(+d.cash || 0)));
    let item = null;
    if (d.item) {
      if (!hasItem(d.item) || d.item === "default" || !(p.inv[d.item] > 0)) return;
      item = d.item;
    }
    t.offers[p.id] = { cash, item, ok: false };
    const other = t.pa === p ? t.pb : t.pa;
    t.offers[other.id].ok = false;
    sendTrade(t);
  });

  s.on("tradeConfirm", () => {
    const p = playerOf(s);
    const t = p && p.trade;
    if (!t) return;
    t.offers[p.id].ok = true;
    const other = t.pa === p ? t.pb : t.pa;
    if (!t.offers[other.id].ok) return sendTrade(t);
    const a = t.pa, b = t.pb;
    const oa = t.offers[a.id], ob = t.offers[b.id];
    const valid = oa.cash <= a.cash && ob.cash <= b.cash && canGive(a, b, oa.item) && canGive(b, a, ob.item);
    if (!valid) return endTrade(t, "Takas iptal: koşullar değişti");
    transfer(a, b, oa);
    transfer(b, a, ob);
    endTrade(t, "Takas tamamlandı");
    sendMe(a);
    sendMe(b);
  });

  s.on("tradeCancel", () => {
    const p = playerOf(s);
    if (p && p.trade) endTrade(p.trade, "Takas iptal edildi");
  });

  s.on("auctionPost", (d) => {
    const p = playerOf(s);
    if (!p || p.dead) return;
    d = d || {};
    if (!hasItem(d.item) || d.item === "default" || !(p.inv[d.item] > 0)) return s.emit("news", "Geçerli bir eşya seç");
    const min = Math.floor(+d.price || 0);
    if (min < 10 || min > 100000) return s.emit("news", "Fiyat 10 ile 100000 arasında olmalı");
    if (auctions.filter((a) => a.seller === p).length >= 3) return s.emit("news", "En fazla 3 ilanın olabilir");
    p.inv[d.item]--;
    if (p.inv[d.item] <= 0) {
      if (p.weapon === d.item) p.weapon = null;
      if (p.claw === d.item) p.claw = "default";
    }
    auctions.push({ id: auctionId++, item: d.item, seller: p, min, bid: 0, bidder: null, end: Date.now() + 120000 });
    sendMe(p);
  });

  s.on("auctionBid", (d) => {
    const p = playerOf(s);
    if (!p || p.dead) return;
    d = d || {};
    const a = auctions.find((x) => x.id === +d.id);
    if (!a) return;
    if (a.seller === p) return s.emit("news", "Kendi ilanına teklif veremezsin");
    const need = a.bid ? a.bid + 10 : a.min;
    const amt = Math.floor(+d.amount || 0);
    if (amt < need) return s.emit("news", `En az $${need} teklif ver`);
    if (p.cash < amt) return s.emit("news", "Yetersiz para");
    if (a.bidder && isOnline(a.bidder)) {
      a.bidder.cash += a.bid;
      io.to(a.bidder.id).emit("news", "Teklifin geçildi, paran iade edildi");
      sendMe(a.bidder);
    }
    p.cash -= amt;
    a.bidder = p;
    a.bid = amt;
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
        cl: p.claw, sh: p.shieldUntil > now, hid: p.hidden,
        sc: Math.max(0, p.scooterUntil - now),
      };
    }
    const nl = room.npcs.map((n) => ({
      id: n.id, n: n.name, c: n.color, x: n.x, z: n.z, ry: n.ry, boss: !!n.boss,
      hp: Math.max(0, Math.round(n.hp)), mhp: n.mhp,
    }));
    const top = Object.values(room.players)
      .sort((a, b) => b.kills - a.kills)
      .slice(0, 5)
      .map((p) => ({ n: p.name, k: p.kills }));
    for (const id in room.players) {
      const p = room.players[id];
      if (p.trade) {
        const t = p.trade;
        const gone = room.players[t.pa.id] !== t.pa || room.players[t.pb.id] !== t.pb;
        if (gone || Math.hypot(t.pa.x - t.pb.x, t.pa.z - t.pb.z) > TRADE_RANGE + 4) endTrade(t, "Takas iptal edildi");
      }
      if (p.duel) {
        const o = room.players[p.duel];
        if (!o) { p.duel = null; continue; }
        if (now > p.duelEnd) {
          p.duel = null;
          o.duel = null;
          io.to(p.id).emit("duelEnd", "draw");
          io.to(o.id).emit("duelEnd", "draw");
        }
      }
    }
    for (const c of room.cars) {
      c.x += c.dir * c.speed;
      if (c.x > W + 5) c.x = -5;
      if (c.x < -5) c.x = W + 5;
      for (const id in room.players) {
        const p = room.players[id];
        if (p.dead || now < (c.cd[id] || 0)) continue;
        if (Math.abs(p.z - c.z) < 1.6 && Math.abs(p.x - c.x) < 2.6) {
          c.cd[id] = now + 2000;
          const dmg = p.shieldUntil > now ? 7 : 35;
          p.hp -= dmg;
          p.z = clamp(p.z < c.z ? p.z - 2.5 : p.z + 2.5, 1, H - 1);
          io.to(p.id).emit("respawn", { x: p.x, z: p.z });
          io.to(p.id).emit("hurt", "Araba");
          io.to(rid).emit("hit", { x: p.x, y: 2, z: p.z, v: dmg, crit: false });
          io.to(rid).emit("news", `${p.name} arabaya çarptı!`);
          if (p.hp <= 0) killPlayer(room, null, p);
        }
      }
    }
    // Task zones: stand inside for the required time to get paid
    for (const id in room.players) {
      const p = room.players[id];
      if (p.dead) continue;
      for (const t of TASKS) {
        if (Math.hypot(p.x - t.x, p.z - t.z) > 2) { p.taskProg[t.id] = 0; continue; }
        if (now < (p.taskCd[t.id] || 0)) continue;
        p.taskProg[t.id] = (p.taskProg[t.id] || 0) + TICK / 1000;
        if (p.taskProg[t.id] >= t.time) {
          p.taskProg[t.id] = 0;
          p.taskCd[t.id] = now + t.cd;
          p.cash += t.reward;
          addXp(p, 25);
          io.to(p.id).emit("news", `Görev tamam: ${t.name} +${t.reward}$`);
        }
      }
    }
    io.to(rid).emit("state", { pl, nl, top, cars: room.cars.map((c) => ({ x: c.x, z: c.z })) });
    if (tickN % 20 === 0) for (const id in room.players) sendMe(room.players[id]);
  }
}, TICK);

setInterval(() => {
  const now = Date.now();
  for (const a of [...auctions]) if (now >= a.end) finishAuction(a);
  io.emit("auctions", auctionView(now));
}, 1000);

server.listen(process.env.PORT || 3000, () => console.log("Hırt Okulu hazır"));
