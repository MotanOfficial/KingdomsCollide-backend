import express from "express";
import cors from "cors";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import jwt from "jsonwebtoken";
import bcrypt from "bcrypt";
import mysql from "mysql2/promise";
import path from "path";
import crypto from "crypto";
import { Buffer } from "buffer";
import { fileURLToPath } from "url";
import { z } from "zod";

const NODE_ENV = process.env.NODE_ENV || "development";
const isProduction = NODE_ENV === "production";

function requireEnv(name, fallback) {
  const value = process.env[name];
  if (value) return value;
  if (!isProduction && fallback !== undefined) {
    return fallback;
  }
  throw new Error(`Missing required env var: ${name}`);
}

function invalidateAdminEndpointCache() {
  adminEndpointCache = null;
}

async function getAdminEndpointCache() {
  if (!pool) {
    return [];
  }
  if (!adminEndpointCache) {
    const [rows] = await pool.query(`SELECT * FROM admin_endpoints`);
    adminEndpointCache = rows.map(formatAdminEndpointRow);
  }
  return adminEndpointCache;
}

async function findAdminEndpoint(method, path) {
  const cache = await getAdminEndpointCache();
  const normalizedMethod = method.toUpperCase();
  return cache.find((ep) => ep.path === path && ep.method === normalizedMethod);
}

async function buildDynamicEndpointResponse(entry, req) {
  const config = entry.response || {};
  if (!config.__builder__) {
    return config;
  }

  const result = { __builder__: true };
  if (config.currency) {
    result.currency = config.currency;
  }

  if (config.itemId) {
    const [rows] = await pool.query(`SELECT item_key, display_name, price_coins, is_active FROM shop_items WHERE item_key = ? LIMIT 1`, [config.itemId]);
    if (rows[0]) {
      result.item = {
        id: rows[0].item_key,
        name: rows[0].display_name,
        price: rows[0].price_coins,
        currency: "coins",
        isActive: !!rows[0].is_active,
      };
    }
  }

  if (config.heroSpellId) {
    const [rows] = await pool.query(`SELECT id, name, hero FROM game_hero_spells WHERE id = ? LIMIT 1`, [config.heroSpellId.toLowerCase()]);
    if (rows[0]) {
      result.heroSpell = rows[0];
    }
  }

  if (config.heroId) {
    const [rows] = await pool.query(`SELECT id, name, hero_class FROM game_heroes WHERE id = ? LIMIT 1`, [config.heroId.toLowerCase()]);
    if (rows[0]) {
      result.hero = {
        id: rows[0].id,
        name: rows[0].name,
        heroClass: rows[0].hero_class,
      };
    }
  }

  if (config.emoteId) {
    const [rows] = await pool.query(`SELECT id, name, \`character\`, emotion FROM game_emotes WHERE id = ? LIMIT 1`, [config.emoteId]);
    if (rows[0]) {
      result.emote = rows[0];
    }
  }

  if (config.includePlayer) {
    const authHeader = req.headers["authorization"] || "";
    if (authHeader.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      try {
        const payload = jwt.verify(token, JWT_ACCESS_SECRET);
        const user = await findUserById(payload.sub);
        if (user) {
          result.player = {
            coins: user.coins || 0,
            gems: user.gems || 0,
            level: user.player_level || 1,
          };
        }
      } catch {
        // ignore auth errors for builder responses
      }
    }
  }

  return result;
}

async function dynamicEndpointMiddleware(req, res, next) {
  if (req.path.startsWith("/admin") || req.path.startsWith("/v1/admin")) {
    return next();
  }

  try {
    const endpoint = await findAdminEndpoint(req.method, req.path);
    if (!endpoint || !endpoint.enabled) {
      return next();
    }

    if (endpoint.mode === "builtin") {
      return next();
    }

    if (endpoint.mode === "builder") {
      const payload = await buildDynamicEndpointResponse(endpoint, req);
      return res.json(payload || {});
    }

    return res.json(endpoint.response || {});
  } catch (err) {
    console.error("Dynamic endpoint error", err);
    return res.status(500).json({ error: "ENDPOINT_ERROR" });
  }
}

async function seedContentCatalogs() {
  await seedLootTables();
  await seedGameEmotes();
  await seedHeroSpells();
  await seedHeroes();
  await seedChests();
  await seedAdminEndpoints();
}

async function seedLootTables() {
  const [rows] = await pool.query(`SELECT COUNT(*) AS count FROM loot_tables`);
  if (rows[0]?.count > 0) return;

  const lootData = [
    {
      id: "loot_wood_chest",
      items: [
        { id: "guardian_book", min: 2, max: 5 },
        { id: "hunter_book", min: 2, max: 5 },
        { id: "fighter_book", min: 2, max: 5 },
        { id: "hero_book", min: 1, max: 3 },
        { id: "power_star", min: 4, max: 10 },
        { id: "coins", min: 35, max: 100 }
      ],
    },
    {
      id: "loot_blue_chest",
      items: [
        { id: "guardian_book", min: 10, max: 15 },
        { id: "hunter_book", min: 10, max: 15 },
        { id: "fighter_book", min: 10, max: 15 },
        { id: "hero_book", min: 5, max: 7 },
        { id: "power_star", min: 21, max: 28 },
        { id: "coins", min: 180, max: 240 }
      ],
    },
    {
      id: "loot_gold_chest",
      items: [
        { id: "guardian_book", min: 17, max: 20 },
        { id: "hunter_book", min: 17, max: 20 },
        { id: "fighter_book", min: 17, max: 20 },
        { id: "hero_book", min: 8, max: 10 },
        { id: "power_star", min: 32, max: 36 },
        { id: "coins", min: 280, max: 320 }
      ],
    },
    {
      id: "loot_battle_chest",
      items: [
        { id: "coins", min: 50, max: 50 },
        { id: "power_star", min: 1, max: 1 },
        { pickOneOf: ["guardian_book", "fighter_book", "hunter_book", "hero_book"], qty: 1 },
        { id: "random_minion", qty: 1, chance: 0.002 }
      ],
    },
  ];

  for (const loot of lootData) {
    await pool.query(
      `INSERT INTO loot_tables (id, items) VALUES (?, ?)`,
      [loot.id, JSON.stringify(loot.items)]
    );
  }

  console.log("Seeded loot tables");
}

async function seedHeroSpells() {
  const [rows] = await pool.query(`SELECT COUNT(*) AS count FROM game_hero_spells`);
  if (rows[0]?.count > 0) return;

  const spells = [
    { id: "herospell_fireblaze", name: "HeroSpell Fireblaze", hero: "Fireblaze" },
    { id: "herospell_raticus", name: "HeroSpell Raticus", hero: "Raticus" },
    { id: "herospell_titan", name: "HeroSpell Titan", hero: "Titan" },
  ];

  for (const spell of spells) {
    await pool.query(
      `INSERT INTO game_hero_spells (id, name, hero) VALUES (?, ?, ?)`,
      [spell.id, spell.name, spell.hero]
    );
  }

  console.log("Seeded hero spells catalog");
}

async function seedGameEmotes() {
  const [rows] = await pool.query(`SELECT COUNT(*) AS count FROM game_emotes`);
  if (rows[0]?.count > 0) return;

  const emotes = [
    { id: "arthus_mockery_emote", name: "Arthus Mockery Emote", character: "Arthus", emotion: "Mockery" },
    { id: "arthus_angry_emote", name: "Arthus Angry Emote", character: "Arthus", emotion: "Angry" },
    { id: "boltar_angry_emote", name: "Boltar Angry Emote", character: "Boltar", emotion: "Angry" },
    { id: "faye_laugh_emote", name: "Faye Laugh Emote", character: "Faye", emotion: "Laugh" },
    { id: "machimo_roar_emote", name: "Machimo Roar Emote", character: "Machimo", emotion: "Roar" },
    { id: "milo_wave_emote", name: "Milo Wave Emote", character: "Milo", emotion: "Wave" },
  ];

  for (const emote of emotes) {
    await pool.query(
      `INSERT INTO game_emotes (id, name, \`character\`, emotion) VALUES (?, ?, ?, ?)` ,
      [emote.id, emote.name, emote.character, emote.emotion]
    );
  }

  console.log("Seeded game emotes catalog");
}

async function seedHeroes() {
  const [rows] = await pool.query(`SELECT COUNT(*) AS count FROM game_heroes`);
  if (rows[0]?.count > 0) return;

  const heroes = [
    { id: "musketeer", name: "Musketeer", hero_class: "Hunter" },
    { id: "boltar", name: "Boltar", hero_class: "Hunter" },
    { id: "faye", name: "Faye", hero_class: "Hunter" },
    { id: "vulcano", name: "Vulcano", hero_class: "Hunter" },
    { id: "bo", name: "Bo", hero_class: "Guardian" },
    { id: "bortog", name: "Bortog", hero_class: "Guardian" },
    { id: "exra", name: "Exra", hero_class: "Guardian" },
    { id: "ratty", name: "Ratty", hero_class: "Guardian" },
    { id: "arthus", name: "Arthus", hero_class: "Fighter" },
    { id: "khan", name: "Khan", hero_class: "Fighter" },
    { id: "machimo", name: "Machimo", hero_class: "Fighter" },
    { id: "milo", name: "Milo", hero_class: "Fighter" },
  ];

  for (const hero of heroes) {
    await pool.query(
      `INSERT INTO game_heroes (id, name, hero_class) VALUES (?, ?, ?)`,
      [hero.id, hero.name, hero.hero_class]
    );
  }

  console.log("Seeded heroes catalog");
}

async function seedChests() {
  const [rows] = await pool.query(`SELECT COUNT(*) AS count FROM chests`);
  if (rows[0]?.count > 0) return;

  const chests = [
    { id: "wood_chest", name: "Wood Chest", price: 3, currency: "gems", loot_table_id: "loot_wood_chest" },
    { id: "blue_chest", name: "Blue Chest", price: 14, currency: "gems", loot_table_id: "loot_blue_chest" },
    { id: "gold_chest", name: "Gold Chest", price: 20, currency: "gems", loot_table_id: "loot_gold_chest" },
    { id: "battle_chest", name: "Battle Chest", price: 9999, currency: "gems", loot_table_id: "loot_battle_chest" },
  ];

  for (const chest of chests) {
    await pool.query(
      `INSERT INTO chests (id, name, price, currency, loot_table_id) VALUES (?, ?, ?, ?, ?)`,
      [chest.id, chest.name, chest.price, chest.currency, chest.loot_table_id]
    );
  }

  console.log("Seeded chests catalog");
}

async function seedAdminEndpoints() {
  const [existing] = await pool.query(`SELECT path FROM admin_endpoints`);
  const existingSet = new Set(existing.map((row) => row.path));
  for (const doc of API_DOCS) {
    if (existingSet.has(doc.path)) continue;
    await pool.query(
      `INSERT INTO admin_endpoints (path, method, enabled, mode, response, description, headers, request_body, response_doc)
       VALUES (?, ?, TRUE, 'builtin', ?, ?, ?, ?, ?)` ,
      [
        doc.path,
        doc.method,
        JSON.stringify(doc.response || {}),
        doc.description || '',
        JSON.stringify(doc.headers || {}),
        JSON.stringify(doc.body || {}),
        JSON.stringify(doc.response || {}),
      ]
    );
  }
  invalidateAdminEndpointCache();
}

const DB_HOST = requireEnv("DB_HOST", "127.0.0.1");
const DB_PORT = Number(process.env.DB_PORT || 3306);
const DB_USER = requireEnv("DB_USER", "root");
const DB_PASSWORD = requireEnv("DB_PASSWORD", "root");
const DB_NAME = requireEnv("DB_NAME", "game");
const JWT_ACCESS_SECRET = requireEnv("JWT_ACCESS_SECRET", "dev_access_secret_change_me");
const JWT_REFRESH_SECRET = requireEnv("JWT_REFRESH_SECRET", "dev_refresh_secret_change_me");
const ACCESS_TTL = "15m";
const REFRESH_TTL = "30d";
const REFRESH_TTL_MS = Number(process.env.REFRESH_TTL_MS || 30 * 24 * 60 * 60 * 1000);
const REFRESH_TOKEN_MAX_PER_USER = Number(process.env.REFRESH_TOKEN_MAX_PER_USER || 20);
const ALLOW_SEED = process.env.ALLOW_SEED === "true" || (!isProduction && process.env.ALLOW_SEED !== "false");
const ADMIN_PANEL_BASIC_USER = process.env.ADMIN_PANEL_BASIC_USER || null;
const ADMIN_PANEL_BASIC_PASS = process.env.ADMIN_PANEL_BASIC_PASS || null;
const REFRESH_CLEANUP_INTERVAL_MS = Number(process.env.REFRESH_CLEANUP_INTERVAL_MS || 60 * 60 * 1000);

const rawCorsOrigins = process.env.CORS_ORIGINS;
const allowedOrigins = rawCorsOrigins
  ? rawCorsOrigins.split(",").map((origin) => origin.trim()).filter(Boolean)
  : [];
if (isProduction && allowedOrigins.length === 0) {
  throw new Error("CORS_ORIGINS must be set in production");
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const staticMiddleware = express.static(path.join(__dirname, "public"));

app.use(
  cors(
    allowedOrigins.length > 0
      ? { origin: allowedOrigins, credentials: true }
      : { origin: true, credentials: true }
  )
);
app.use(helmet());
app.use(express.json());
app.use(adminPanelGuard);
app.use(staticMiddleware);

// ====== REQUEST LOGGING ======
const requestLogs = [];
app.use(requestLoggingMiddleware);
app.use(dynamicEndpointMiddleware);

const authLimiter = rateLimit({
  windowMs: Number(process.env.RATE_LIMIT_WINDOW_MS || 15 * 60 * 1000),
  max: Number(process.env.RATE_LIMIT_MAX || 100),
  standardHeaders: true,
  legacyHeaders: false,
});

const registerLimiter = rateLimit({
  windowMs: Number(process.env.REGISTER_RATE_LIMIT_WINDOW_MS || 60 * 60 * 1000),
  max: Number(process.env.REGISTER_RATE_LIMIT_MAX || 20),
  standardHeaders: true,
  legacyHeaders: false,
});

app.use("/v1/auth", authLimiter);

let pool;
let server;
let refreshCleanupInterval;
let shuttingDown = false;
let adminEndpointCache = null;

function requestLoggingMiddleware(req, res, next) {
  if (req.path.startsWith("/admin")) {
    return next();
  }

  const start = Date.now();
  res.on("finish", () => {
    const summary = shouldLogRequestBody(req.method)
      ? summarizeRequestBody(req.body)
      : { preview: "-", keys: [] };
    const entry = {
      timestamp: Date.now(),
      method: req.method,
      path: req.path,
      bodySummary: summary.preview,
      bodyKeys: summary.keys,
      status: res.statusCode,
      duration: Date.now() - start,
    };
    requestLogs.unshift(entry);
    if (requestLogs.length > 50) requestLogs.pop();
  });

  next();
}

function shouldLogRequestBody(method) {
  return ["POST", "PUT", "PATCH"].includes(method);
}

function summarizeRequestBody(body) {
  if (!body || typeof body !== "object" || Object.keys(body).length === 0) {
    return { preview: "-", keys: [] };
  }
  const keys = Object.keys(body).slice(0, 25);
  if (keys.length === 0) {
    return { preview: "-", keys: [] };
  }

  const sanitized = {};
  for (const key of keys) {
    sanitized[key] = sanitizeValueForLog(body[key]);
  }

  const json = JSON.stringify(sanitized);
  const preview = json.length > 1000 ? `${json.slice(0, 1000)}…` : json;
  return {
    preview,
    keys,
  };
}

function sanitizeValueForLog(value) {
  if (value == null) return value;
  if (typeof value === "string") {
    return value.length > 200 ? `${value.slice(0, 200)}…` : value;
  }
  if (Array.isArray(value)) {
    return value.length > 10 ? `${value.length} items` : value;
  }
  if (typeof value === "object") {
    return Object.keys(value)
      .slice(0, 5)
      .reduce((acc, key) => {
        acc[key] = sanitizeValueForLog(value[key]);
        return acc;
      }, {});
  }
  return value;
}

function adminPanelGuard(req, res, next) {
  if (!ADMIN_PANEL_BASIC_USER || !ADMIN_PANEL_BASIC_PASS) {
    return next();
  }

  const isProtectedAdminAsset = req.method === "GET" && req.path === "/admin.html";
  if (!isProtectedAdminAsset) {
    return next();
  }

  const authHeader = req.headers["authorization"] || "";
  if (!authHeader.startsWith("Basic ")) {
    res.set("WWW-Authenticate", 'Basic realm="Admin Panel"');
    return res.status(401).send("Authentication required");
  }

  const credentials = Buffer.from(authHeader.replace("Basic ", ""), "base64").toString("utf8");
  const separatorIndex = credentials.indexOf(":");
  const username = credentials.slice(0, separatorIndex);
  const password = credentials.slice(separatorIndex + 1);

  if (username === ADMIN_PANEL_BASIC_USER && password === ADMIN_PANEL_BASIC_PASS) {
    return next();
  }

  res.set("WWW-Authenticate", 'Basic realm="Admin Panel"');
  return res.status(401).send("Authentication required");
}

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function formatAdminUserRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    email: row.email,
    username: row.username,
    coins: Number(row.coins ?? 0),
    gems: Number(row.gems ?? 0),
    role: row.role || "player",
    player_level: row.player_level ?? 1,
    upgrade_points: row.upgrade_points ?? 0,
    unlock_points: row.unlock_points ?? 0,
    rank: parseJson(row.player_rank, { tier: "Bronze", points: 0 }),
    items_owned: parseJson(row.items_owned, {}),
    emotes_owned: parseJson(row.emotes_owned, []),
    minions_owned: parseJson(row.minions_owned, []),
    minion_upgrade_percent: parseJson(row.minion_upgrade_percent, {}),
  };
}

function sanitizeLootItems(items) {
  return items.map((entry) => {
    const minCandidate = Math.max(0, Number.isFinite(entry.min) ? Math.round(entry.min) : 0);
    const maxCandidate = Math.max(0, Number.isFinite(entry.max) ? Math.round(entry.max) : minCandidate);
    const min = Math.min(minCandidate, maxCandidate);
    const max = Math.max(minCandidate, maxCandidate);
    const payload = {
      id: entry.id,
      min,
      max,
    };
    if (entry.chance !== undefined) {
      payload.chance = Math.min(1, Math.max(0, entry.chance));
    }
    if (Array.isArray(entry.pickOneOf) && entry.pickOneOf.length > 0) {
      payload.pickOneOf = entry.pickOneOf;
    }
    if (entry.qty !== undefined) {
      payload.qty = Math.max(1, Math.round(entry.qty));
    }
    return payload;
  });
}

function createServerConnection() {
  return mysql.createConnection({
    host: DB_HOST,
    port: DB_PORT,
    user: DB_USER,
    password: DB_PASSWORD,
  });
}

function createAppPool() {
  return mysql.createPool({
    host: DB_HOST,
    port: DB_PORT,
    user: DB_USER,
    password: DB_PASSWORD,
    database: DB_NAME,
    waitForConnections: true,
    connectionLimit: 10,
  });
}

async function seedDefaultUsers() {
  const playerEmail = (process.env.SEED_USER_EMAIL || "test@test.com").toLowerCase();
  const adminEmail = (process.env.SEED_ADMIN_EMAIL || "admin@test.com").toLowerCase();

  await ensureSeedUser({
    email: playerEmail,
    username: process.env.SEED_USER_USERNAME || "TestPlayer",
    password: process.env.SEED_USER_PASSWORD || "12341234",
    role: "player",
    coins: 200,
    gems: 200,
  });

  await ensureSeedUser({
    email: adminEmail,
    username: process.env.SEED_ADMIN_USERNAME || "Admin",
    password: process.env.SEED_ADMIN_PASSWORD || "admin123",
    role: "admin",
    coins: 0,
    gems: 0,
  });
}

async function ensureSeedUser({ email, username, password, role, coins, gems }) {
  const normalizedEmail = email.toLowerCase();
  const [existing] = await pool.query(`SELECT id FROM users WHERE email = ? LIMIT 1`, [normalizedEmail]);
  if (existing.length > 0) {
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  await pool.query(
    `INSERT INTO users (
      email, username, password_hash, role, coins, gems, player_level,
      player_rank, upgrade_points, unlock_points,
      emotes_owned, minions_owned, minion_upgrade_percent, items_owned
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)` ,
    [
      normalizedEmail,
      username,
      passwordHash,
      role,
      coins,
      gems,
      1,
      JSON.stringify({ tier: "Bronze", points: 0 }),
      0,
      0,
      JSON.stringify([]),
      JSON.stringify([]),
      JSON.stringify({}),
      JSON.stringify({})
    ]
  );

  console.log(`Seeded ${role} user: ${normalizedEmail}`);
}

async function seedShopCatalog() {
  const sampleItems = [
    { item_key: "guardian_book", display_name: "Guardian Book", price_coins: 15 },
    { item_key: "power_star", display_name: "Power Star", price_coins: 20 }
  ];

  const sampleEmotes = [
    { emote_key: "raticus_impress_emote", display_name: "Raticus Impress", price_gems: 25 },
    { emote_key: "khan_winning_emote", display_name: "Khan Winning", price_gems: 25 }
  ];

  for (const item of sampleItems) {
    await pool.query(
      `INSERT INTO shop_items (item_key, display_name, price_coins)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), price_coins = VALUES(price_coins)`,
      [item.item_key, item.display_name, item.price_coins]
    );
  }

  for (const emote of sampleEmotes) {
    await pool.query(
      `INSERT INTO shop_emotes (emote_key, display_name, price_gems)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), price_gems = VALUES(price_gems)`,
      [emote.emote_key, emote.display_name, emote.price_gems]
    );
  }

  console.log("Seeded default shop catalog");
}

async function initDatabase() {
  const conn = await createServerConnection();
  try {
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${DB_NAME}\``);
    console.log(`Database ready: ${DB_NAME}`);
  } finally {
    await conn.end();
  }

  pool = createAppPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      email VARCHAR(255) NOT NULL UNIQUE,
      username VARCHAR(100),
      password_hash VARCHAR(255) NOT NULL,
      role VARCHAR(20) NOT NULL DEFAULT 'player',
      coins INT NOT NULL DEFAULT 0,
      gems INT NOT NULL DEFAULT 0,
      player_level INT NOT NULL DEFAULT 1,
      player_rank JSON,
      upgrade_points INT NOT NULL DEFAULT 0,
      unlock_points INT NOT NULL DEFAULT 0,
      emotes_owned JSON,
      minions_owned JSON,
      minion_upgrade_percent JSON,
      items_owned JSON
    )
  `);

  await ensureUserRoleColumn();
  await ensureRefreshTokenColumns();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      token_id CHAR(36) NOT NULL,
      token_hash VARCHAR(255) NOT NULL,
      expires_at DATETIME NOT NULL,
      revoked_at DATETIME NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_refresh_tokens_user (user_id),
      INDEX idx_refresh_tokens_expires_at (expires_at),
      INDEX idx_refresh_tokens_created (created_at),
      UNIQUE KEY uniq_refresh_token_id (token_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_items (
      id INT AUTO_INCREMENT PRIMARY KEY,
      item_key VARCHAR(100) NOT NULL UNIQUE,
      display_name VARCHAR(100) NOT NULL,
      price_coins INT NOT NULL DEFAULT 0,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      max_stack INT NOT NULL DEFAULT 9999,
      metadata JSON,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS shop_emotes (
      id INT AUTO_INCREMENT PRIMARY KEY,
      emote_key VARCHAR(100) NOT NULL UNIQUE,
      display_name VARCHAR(100) NOT NULL,
      price_gems INT NOT NULL DEFAULT 0,
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      metadata JSON,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_settings (
      setting_key VARCHAR(100) PRIMARY KEY,
      setting_value JSON NOT NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS loot_tables (
      id VARCHAR(100) PRIMARY KEY,
      items JSON NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS game_hero_spells (
      id VARCHAR(100) PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      hero VARCHAR(100) NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS game_emotes (
      id VARCHAR(100) PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      \`character\` VARCHAR(100) NOT NULL,
      emotion VARCHAR(100) NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS game_heroes (
      id VARCHAR(100) PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      hero_class VARCHAR(50) NOT NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS chests (
      id VARCHAR(100) PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      price INT NOT NULL,
      currency VARCHAR(20) NOT NULL DEFAULT 'gems',
      loot_table_id VARCHAR(100),
      FOREIGN KEY (loot_table_id) REFERENCES loot_tables(id) ON DELETE SET NULL
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_endpoints (
      path VARCHAR(255) PRIMARY KEY,
      method VARCHAR(10) NOT NULL DEFAULT 'GET',
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      mode VARCHAR(20) NOT NULL DEFAULT 'static',
      response JSON,
      description TEXT,
      headers JSON,
      request_body JSON,
      response_doc JSON
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INT AUTO_INCREMENT PRIMARY KEY,
      actor_user_id INT NOT NULL,
      action_type VARCHAR(100) NOT NULL,
      target_id VARCHAR(255),
      payload JSON,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_audit_logs_actor (actor_user_id),
      INDEX idx_audit_logs_created (created_at),
      FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  if (ALLOW_SEED) {
    await seedDefaultUsers();
    await seedShopCatalog();
    await seedContentCatalogs();
  } else {
    console.log("Skipping seedDefaultUsers/seedShopCatalog (ALLOW_SEED disabled)");
  }
  console.log("Tables ready");
}

async function ensureUserRoleColumn() {
  const [rows] = await pool.query(`SHOW COLUMNS FROM users LIKE 'role'`);
  if (rows.length === 0) {
    await pool.query(`ALTER TABLE users ADD COLUMN role VARCHAR(20) NOT NULL DEFAULT 'player' AFTER password_hash`);
    console.log("Added missing 'role' column to users table");
  }
}

async function ensureRefreshTokenColumns() {
  const [expiresCols] = await pool.query(`SHOW COLUMNS FROM refresh_tokens LIKE 'expires_at'`);
  if (expiresCols.length === 0) {
    await pool.query(`ALTER TABLE refresh_tokens ADD COLUMN expires_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER token_hash`);
  }
  const [revokedCols] = await pool.query(`SHOW COLUMNS FROM refresh_tokens LIKE 'revoked_at'`);
  if (revokedCols.length === 0) {
    await pool.query(`ALTER TABLE refresh_tokens ADD COLUMN revoked_at DATETIME NULL AFTER expires_at`);
  }
  const [tokenIdCols] = await pool.query(`SHOW COLUMNS FROM refresh_tokens LIKE 'token_id'`);
  if (tokenIdCols.length === 0) {
    await pool.query(`ALTER TABLE refresh_tokens ADD COLUMN token_id CHAR(36) NULL AFTER user_id`);
  }
  await ensureRefreshTokenIndexes();
}

async function ensureRefreshTokenIndexes() {
  try {
    await pool.query(`CREATE INDEX idx_refresh_tokens_user ON refresh_tokens(user_id)`);
  } catch (err) {
    if (err.code !== "ER_DUP_KEYNAME") {
      throw err;
    }
  }

  try {
    await pool.query(`CREATE INDEX idx_refresh_tokens_expires_at ON refresh_tokens(expires_at)`);
  } catch (err) {
    if (err.code !== "ER_DUP_KEYNAME") {
      throw err;
    }
  }

  try {
    await pool.query(`CREATE UNIQUE INDEX uniq_refresh_token_id ON refresh_tokens(token_id)`);
  } catch (err) {
    if (err.code !== "ER_DUP_KEYNAME") {
      throw err;
    }
  }
}

// ====== DB HELPERS ======
async function findUserByEmail(email) {
  const [rows] = await pool.query(
    `SELECT id, email, username, password_hash, coins, gems, role FROM users WHERE email = ?`,
    [email.toLowerCase()]
  );
  return rows[0] || null;
}

async function findUserById(id) {
  const [rows] = await pool.query(
    `SELECT 
      id, email, username, coins, gems, role,
      player_level, player_rank, upgrade_points, unlock_points,
      emotes_owned, minions_owned, minion_upgrade_percent,
      items_owned
     FROM users WHERE id = ?`,
    [id]
  );

  const user = rows[0];
  if (!user) return null;

  return {
    ...user,
    rank: parseJson(user.player_rank, { tier: "Bronze", points: 0 }),
    emotes_owned: parseJson(user.emotes_owned, []),
    minions_owned: parseJson(user.minions_owned, []),
    minion_upgrade_percent: parseJson(user.minion_upgrade_percent, {}),
    items_owned: parseJson(user.items_owned, {}),
  };
}

function getRefreshExpiryDate() {
  return new Date(Date.now() + REFRESH_TTL_MS);
}

async function cleanupExpiredRefreshTokens() {
  try {
    await pool.query(`DELETE FROM refresh_tokens WHERE revoked_at IS NOT NULL OR expires_at <= NOW()`);
  } catch (err) {
    console.error("Failed to cleanup refresh tokens", err);
  }
}

async function saveRefreshToken(userId, tokenId, tokenHash, expiresAt) {
  await pool.query(
    `INSERT INTO refresh_tokens (user_id, token_id, token_hash, expires_at) VALUES (?, ?, ?, ?)`,
    [userId, tokenId, tokenHash, expiresAt]
  );
  await enforceRefreshTokenQuota(userId);
  await cleanupExpiredRefreshTokens();
}

async function verifyStoredRefreshToken(userId, tokenId, refreshToken) {
  await cleanupExpiredRefreshTokens();
  if (!tokenId) {
    return verifyStoredRefreshTokenLegacy(userId, refreshToken);
  }

  const [rows] = await pool.query(
    `SELECT id, token_hash FROM refresh_tokens 
     WHERE user_id = ? AND token_id = ? AND revoked_at IS NULL AND expires_at > NOW() 
     LIMIT 1`,
    [userId, tokenId]
  );

  const row = rows[0];
  if (!row) {
    return null;
  }

  const match = await bcrypt.compare(refreshToken, row.token_hash);
  return match ? row : null;
}

async function revokeRefreshTokenById(tokenId) {
  await pool.query(`UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = ?`, [tokenId]);
}

async function issueTokenPair(user) {
  const tokenId = crypto.randomUUID();
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user, tokenId);
  const refreshHash = await bcrypt.hash(refreshToken, 10);
  await saveRefreshToken(user.id, tokenId, refreshHash, getRefreshExpiryDate());
  return { accessToken, refreshToken };
}

async function findActiveShopItem(itemKey) {
  const [rows] = await pool.query(
    `SELECT * FROM shop_items WHERE item_key = ? AND is_active = TRUE LIMIT 1`,
    [itemKey]
  );
  const item = rows[0];
  if (!item) return null;
  return {
    ...item,
    metadata: parseJson(item.metadata, {}),
    price_coins: Number(item.price_coins ?? 0),
    max_stack: Number(item.max_stack ?? 1),
  };
}

async function findActiveShopEmote(emoteKey) {
  const [rows] = await pool.query(
    `SELECT * FROM shop_emotes WHERE emote_key = ? AND is_active = TRUE LIMIT 1`,
    [emoteKey]
  );
  const emote = rows[0];
  if (!emote) return null;
  return {
    ...emote,
    metadata: parseJson(emote.metadata, {}),
    price_gems: Number(emote.price_gems ?? 0),
  };
}

function requireAdmin(req, res, next) {
  findUserById(req.user.sub)
    .then((user) => {
      if (!user || user.role !== "admin") {
        return res.sendStatus(403);
      }
      req.currentUser = user;
      next();
    })
    .catch((err) => {
      console.error(err);
      return res.status(500).json({ error: "SERVER_ERROR" });
    });
}

async function listAppSettings() {
  const [rows] = await pool.query(`SELECT setting_key, setting_value, updated_at FROM app_settings ORDER BY setting_key ASC`);
  return rows.map((row) => ({
    key: row.setting_key,
    value: parseJson(row.setting_value, null),
    updatedAt: row.updated_at,
  }));
}

async function upsertAppSetting(key, value) {
  await pool.query(
    `INSERT INTO app_settings (setting_key, setting_value)
     VALUES (?, ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)` ,
    [key, JSON.stringify(value)]
  );
}

// ====== AUTH ======
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return res.sendStatus(401);

  jwt.verify(token, JWT_ACCESS_SECRET, (err, user) => {
    if (err) return res.sendStatus(403);
    req.user = user;
    next();
  });
}

function signAccessToken(user) {
  return jwt.sign({ sub: user.id }, JWT_ACCESS_SECRET, { expiresIn: ACCESS_TTL });
}

function signRefreshToken(user, tokenId) {
  return jwt.sign({ sub: user.id, jti: tokenId }, JWT_REFRESH_SECRET, { expiresIn: REFRESH_TTL });
}

async function verifyStoredRefreshTokenLegacy(userId, refreshToken) {
  const [rows] = await pool.query(
    `SELECT id, token_hash FROM refresh_tokens WHERE user_id = ? AND revoked_at IS NULL AND expires_at > NOW() ORDER BY created_at DESC`,
    [userId]
  );

  for (const row of rows) {
    const match = await bcrypt.compare(refreshToken, row.token_hash);
    if (match) {
      return row;
    }
  }
  return null;
}

async function enforceRefreshTokenQuota(userId) {
  if (!Number.isFinite(REFRESH_TOKEN_MAX_PER_USER) || REFRESH_TOKEN_MAX_PER_USER <= 0) {
    return;
  }
  const [rows] = await pool.query(
    `SELECT id FROM refresh_tokens WHERE user_id = ? ORDER BY created_at DESC`,
    [userId]
  );
  if (rows.length <= REFRESH_TOKEN_MAX_PER_USER) {
    return;
  }
  const stale = rows.slice(REFRESH_TOKEN_MAX_PER_USER).map((row) => row.id);
  await deleteRefreshTokensByIds(stale);
}

async function deleteRefreshTokensByIds(ids) {
  if (!ids || ids.length === 0) {
    return;
  }
  const placeholders = ids.map(() => "?").join(",");
  await pool.query(`DELETE FROM refresh_tokens WHERE id IN (${placeholders})`, ids);
}

async function logAuditEvent(actorUserId, actionType, targetId, payload) {
  if (!actorUserId || !actionType) {
    return;
  }

  let serializedPayload = null;
  if (payload !== undefined) {
    try {
      const json = JSON.stringify(payload);
      serializedPayload = json.length > 5000 ? json.slice(0, 5000) : json;
    } catch {
      serializedPayload = JSON.stringify({ fallback: true });
    }
  }

  try {
    await pool.query(
      `INSERT INTO audit_logs (actor_user_id, action_type, target_id, payload)
       VALUES (?, ?, ?, ?)` ,
      [
        actorUserId,
        actionType,
        targetId == null ? null : String(targetId),
        serializedPayload,
      ]
    );
  } catch (err) {
    console.error("Failed to write audit log", err);
  }
}

// ====== ROUTES ======
const RegisterSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  username: z.string().min(3).max(100).optional(),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const RefreshTokenRequestSchema = z.object({
  refreshToken: z.string().min(16),
});

const PurchaseItemSchema = z.object({
  itemId: z.string().min(1).max(100),
});

const PurchaseEmoteSchema = z.object({
  emoteId: z.string().min(1).max(100),
});

const ItemKeyParamSchema = z.object({
  itemKey: z.string().min(1).max(100),
});

const EmoteKeyParamSchema = z.object({
  emoteKey: z.string().min(1).max(100),
});

const SettingKeyParamSchema = z.object({
  settingKey: z.string().min(1).max(100),
});

const SettingUpdateSchema = z.object({
  value: z.any(),
});

const AdminPlayerPatchSchema = z.object({
  username: z.string().min(1).max(100).optional(),
  coins: z.number().int().min(0).max(1_000_000_000).optional(),
  gems: z.number().int().min(0).max(1_000_000_000).optional(),
  items_owned: z.union([z.string(), z.record(z.any())]).optional(),
  emotes_owned: z.union([z.string(), z.array(z.any())]).optional(),
  minions_owned: z.union([z.string(), z.array(z.any())]).optional(),
  player_level: z.number().int().min(1).max(1000).optional(),
  upgrade_points: z.number().int().min(0).max(100000).optional(),
  unlock_points: z.number().int().min(0).max(100000).optional(),
});

const PlayerIdParamSchema = z.object({
  id: z.string().regex(/^\d+$/),
});

const LootTableSchema = z.object({
  id: z.string().min(1).max(100),
  items: z.array(
    z.object({
      id: z.string().min(1).max(100).optional(),
      pickOneOf: z.array(z.string().min(1).max(100)).min(1).optional(),
      min: z.number().optional(),
      max: z.number().optional(),
      qty: z.number().optional(),
      chance: z.number().min(0).max(1).optional(),
    }).refine((data) => data.id || data.pickOneOf, {
      message: "Entry must have id or pickOneOf",
    })
  ).min(1),
});

const LootIdParamSchema = z.object({
  lootId: z.string().min(1).max(100),
});

const HeroSpellSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(100),
  hero: z.string().min(1).max(100),
});

const HeroSpellIdParamSchema = z.object({
  heroSpellId: z.string().min(1).max(100),
});

const HeroSpellShopSchema = z.object({
  priceCoins: z.number().int().min(0).max(1_000_000).optional(),
  maxStack: z.number().int().min(1).max(9999).optional(),
});

const HeroSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(100),
  heroClass: z.string().min(1).max(50),
});

const HeroIdParamSchema = z.object({
  heroId: z.string().min(1).max(100),
});

const ChestSchema = z.object({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(100),
  price: z.number().int().min(0).max(1_000_000),
  currency: z.enum(["coins", "gems"]),
  loot_table_id: z.string().min(1).max(100).optional().nullable(),
});

const ChestIdParamSchema = z.object({
  chestId: z.string().min(1).max(100),
});

const EndpointSchema = z.object({
  path: z.string().min(1).max(255),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  description: z.string().max(2000).optional().nullable(),
  enabled: z.boolean().optional(),
  mode: z.enum(["static", "builder", "builtin"]).default("static"),
  response: z.any().optional(),
  headers: z.record(z.any()).optional(),
  request_body: z.any().optional(),
  body: z.any().optional(),
  response_doc: z.any().optional(),
  responseDoc: z.any().optional(),
});

const EndpointUpdateSchema = EndpointSchema.partial();

const API_DOCS = [
  {
    method: "POST",
    path: "/v1/auth/login",
    description: "Authenticate a user and receive access/refresh tokens.",
    body: { email: "string", password: "string" },
    response: { accessToken: "string", refreshToken: "string" },
  },
  {
    method: "POST",
    path: "/v1/auth/refresh",
    description: "Refresh an expired access token using a refresh token.",
    body: { refreshToken: "string" },
    response: { accessToken: "string", refreshToken: "string" },
  },
  {
    method: "GET",
    path: "/v1/player/me",
    description: "Get current player profile, balance, and inventory.",
    headers: { Authorization: "Bearer <accessToken>" },
    response: {
      userId: "number",
      username: "string",
      coins: "number",
      gems: "number",
      itemsOwned: "object",
    },
  },
  {
    method: "POST",
    path: "/v1/shop/purchase",
    description: "Purchase standard items (coins).", 
    headers: { Authorization: "Bearer <accessToken>" },
    body: { itemId: "string" },
    response: { ok: true, coins: "number", ownedItems: "object" },
  },
  {
    method: "POST",
    path: "/v1/shop/purchase-emote",
    description: "Purchase emotes (gems).",
    headers: { Authorization: "Bearer <accessToken>" },
    body: { emoteId: "string" },
    response: { ok: true, gems: "number", emotesOwned: "array" },
  },
  {
    method: "GET",
    path: "/v1/shop/catalog",
    description: "Fetch publicly available shop catalog.",
    response: { items: "array", emotes: "array" },
  },
];

function normalizeEndpointPayload(data) {
  return {
    ...data,
    headers: data.headers ?? {},
    request_body: data.request_body ?? data.body ?? {},
    response_doc: data.response_doc ?? data.responseDoc ?? {},
  };
}

function formatAdminEndpointRow(row) {
  if (!row) return null;
  return {
    path: row.path,
    method: row.method,
    enabled: !!row.enabled,
    mode: row.mode,
    description: row.description,
    response: parseJson(row.response, null),
    headers: parseJson(row.headers, {}),
    request_body: parseJson(row.request_body, {}),
    response_doc: parseJson(row.response_doc, {}),
  };
}

async function getAdminDocs() {
  const [rows] = await pool.query(`SELECT path, method, enabled, mode, description, headers, request_body, response_doc, response FROM admin_endpoints ORDER BY path ASC`);
  const endpointDocs = rows.map((row) => {
    const base = formatAdminEndpointRow(row);
    const responsePreview =
      base.mode === "builder"
        ? { builder: base.response || {} }
        : base.mode === "builtin"
        ? base.response_doc || {}
        : base.response || {};
    return {
      method: base.method,
      path: base.path,
      enabled: base.enabled,
      mode: base.mode,
      description: base.description,
      headers: base.headers,
      body: base.request_body,
      response: responsePreview,
    };
  });
  return [...API_DOCS, ...endpointDocs];
}

app.post("/v1/auth/register", registerLimiter, async (req, res) => {
  const parsed = RegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }

  const email = parsed.data.email.toLowerCase();
  const fallbackUsername = email.split("@")[0] || "Player";
  let username = (parsed.data.username ?? fallbackUsername).trim();
  if (username.length < 3) {
    username = username.padEnd(3, "_");
  }
  if (username.length > 100) {
    username = username.slice(0, 100);
  }

  try {
    const existing = await findUserByEmail(email);
    if (existing) {
      return res.status(409).json({ error: "EMAIL_IN_USE" });
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 10);
    const defaultRank = JSON.stringify({ tier: "Bronze", points: 0 });
    const emptyArray = JSON.stringify([]);
    const emptyObject = JSON.stringify({});

    const [result] = await pool.query(
      `INSERT INTO users (
        email, username, password_hash, role, coins, gems, player_level, player_rank,
        upgrade_points, unlock_points, emotes_owned, minions_owned, minion_upgrade_percent, items_owned
      ) VALUES (?, ?, ?, 'player', 0, 0, 1, ?, 0, 0, ?, ?, ?, ?)
      `,
      [email, username, passwordHash, defaultRank, emptyArray, emptyArray, emptyObject, emptyObject]
    );

    const tokens = await issueTokenPair({ id: result.insertId });

    return res.status(201).json({
      userId: result.insertId,
      username,
      ...tokens,
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.get("/admin/logs", authenticateToken, requireAdmin, (req, res) => {
  return res.json(requestLogs);
});

app.get("/admin/docs", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const docs = await getAdminDocs();
    return res.json(docs);
  } catch (err) {
    console.error("Failed to load docs", err);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.get("/v1/admin/endpoints", authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.query(`SELECT * FROM admin_endpoints ORDER BY path ASC`);
    return res.json(rows.map(formatAdminEndpointRow));
  } catch (err) {
    console.error("Failed to list endpoints", err);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/admin/endpoints", authenticateToken, requireAdmin, async (req, res) => {
  const parsed = EndpointSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }

  const data = parsed.data;
  try {
    await pool.query(
      `INSERT INTO admin_endpoints (path, method, enabled, mode, response, description, headers, request_body, response_doc)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)` ,
      [
        data.path,
        data.method,
        data.enabled ?? true,
        data.mode,
        data.response ? JSON.stringify(data.response) : null,
        data.description || null,
        data.headers ? JSON.stringify(data.headers) : null,
        data.request_body ? JSON.stringify(data.request_body) : null,
        data.response_doc ? JSON.stringify(data.response_doc) : null,
      ]
    );
    await logAuditEvent(req.currentUser.id, "ADMIN_ENDPOINT_CREATE", data.path, data);
    invalidateAdminEndpointCache();
    const [rows] = await pool.query(`SELECT * FROM admin_endpoints WHERE path = ? LIMIT 1`, [data.path]);
    return res.status(201).json({ ok: true, endpoint: formatAdminEndpointRow(rows[0]) });
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return res.status(409).json({ error: "ENDPOINT_EXISTS" });
    }
    console.error("Failed to create endpoint", err);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.put("/v1/admin/endpoints/:path", authenticateToken, requireAdmin, async (req, res) => {
  const pathParam = decodeURIComponent(req.params.path || "");
  const parsed = EndpointUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }

  const updates = parsed.data;
  if (Object.keys(updates).length === 0) {
    return res.json({ ok: true });
  }

  const fields = [];
  const values = [];

  for (const [key, val] of Object.entries(updates)) {
    if (["response", "headers", "request_body", "response_doc"].includes(key) && val !== undefined) {
      fields.push(`${key} = ?`);
      values.push(val == null ? null : JSON.stringify(val));
    } else if (key === "enabled" && typeof val === "boolean") {
      fields.push(`enabled = ?`);
      values.push(val);
    } else if (["method", "description", "mode"].includes(key) && val !== undefined) {
      fields.push(`${key} = ?`);
      values.push(val);
    }
  }

  if (fields.length === 0) {
    return res.json({ ok: true });
  }

  values.push(pathParam);
  try {
    const [result] = await pool.query(`UPDATE admin_endpoints SET ${fields.join(", ")} WHERE path = ? LIMIT 1`, values);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "NOT_FOUND" });
    }
    await logAuditEvent(req.currentUser.id, "ADMIN_ENDPOINT_UPDATE", pathParam, updates);
    invalidateAdminEndpointCache();
    const [rows] = await pool.query(`SELECT * FROM admin_endpoints WHERE path = ? LIMIT 1`, [pathParam]);
    return res.json({ ok: true, endpoint: formatAdminEndpointRow(rows[0]) });
  } catch (err) {
    console.error("Failed to update endpoint", err);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.delete("/v1/admin/endpoints/:path", authenticateToken, requireAdmin, async (req, res) => {
  const pathParam = decodeURIComponent(req.params.path || "");
  try {
    const [result] = await pool.query(`DELETE FROM admin_endpoints WHERE path = ? LIMIT 1`, [pathParam]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "NOT_FOUND" });
    }
    await logAuditEvent(req.currentUser.id, "ADMIN_ENDPOINT_DELETE", pathParam, null);
    invalidateAdminEndpointCache();
    return res.json({ ok: true });
  } catch (err) {
    console.error("Failed to delete endpoint", err);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.get("/v1/admin/audit-logs", authenticateToken, requireAdmin, async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, 500);
  try {
    const [rows] = await pool.query(
      `SELECT a.id, a.actor_user_id, u.email AS actor_email, a.action_type, a.target_id, a.payload, a.created_at
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_user_id
       ORDER BY a.id DESC
       LIMIT ?`,
      [limit]
    );
    return res.json(rows.map((row) => ({
      id: row.id,
      userId: row.actor_user_id,
      actorEmail: row.actor_email,
      action: row.action_type,
      target: row.target_id,
      payload: parseJson(row.payload, null),
      createdAt: row.created_at,
    })));
  } catch (err) {
    console.error("Failed to list audit logs", err);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.get("/v1/admin/players", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 100, 200);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const [rows] = await pool.query(`SELECT SQL_CALC_FOUND_ROWS * FROM users ORDER BY id DESC LIMIT ? OFFSET ?`, [limit, offset]);
    const [countRows] = await pool.query(`SELECT FOUND_ROWS() AS total`);
    return res.json({
      total: countRows[0]?.total || 0,
      limit,
      offset,
      players: rows.map(formatAdminUserRow),
    });
  } catch (error) {
    console.error("Failed to list players", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.patch("/v1/admin/players/:id", authenticateToken, requireAdmin, async (req, res) => {
  const params = PlayerIdParamSchema.safeParse(req.params);
  if (!params.success) {
    return res.status(400).json({ error: "INVALID_PARAMS" });
  }

  const body = AdminPlayerPatchSchema.safeParse(req.body);
  if (!body.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }

  const playerId = Number(params.data.id);
  const updates = body.data;
  if (Object.keys(updates).length === 0) {
    return res.json({ ok: true });
  }

  const fields = [];
  const values = [];

  if (updates.username !== undefined) {
    fields.push("username = ?");
    values.push(updates.username);
  }
  if (updates.coins !== undefined) {
    fields.push("coins = ?");
    values.push(updates.coins);
  }
  if (updates.gems !== undefined) {
    fields.push("gems = ?");
    values.push(updates.gems);
  }
  if (updates.player_level !== undefined) {
    fields.push("player_level = ?");
    values.push(updates.player_level);
  }
  if (updates.upgrade_points !== undefined) {
    fields.push("upgrade_points = ?");
    values.push(updates.upgrade_points);
  }
  if (updates.unlock_points !== undefined) {
    fields.push("unlock_points = ?");
    values.push(updates.unlock_points);
  }

  const serializeJson = (val) => {
    if (val === undefined) return undefined;
    if (typeof val === "string") {
      try {
        const parsed = JSON.parse(val);
        return JSON.stringify(parsed);
      } catch {
        return JSON.stringify(parseJson(val, val));
      }
    }
    return JSON.stringify(val);
  };

  const jsonFields = [
    ["items_owned", updates.items_owned],
    ["emotes_owned", updates.emotes_owned],
    ["minions_owned", updates.minions_owned],
  ];

  for (const [column, rawValue] of jsonFields) {
    if (rawValue === undefined) continue;
    const serialized = serializeJson(rawValue);
    fields.push(`${column} = ?`);
    values.push(serialized);
  }

  values.push(playerId);

  try {
    const [result] = await pool.query(
      `UPDATE users SET ${fields.join(", ")} WHERE id = ? LIMIT 1`,
      values
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "NOT_FOUND" });
    }

    const updated = await findUserById(playerId);
    await logAuditEvent(req.currentUser.id, "ADMIN_PLAYER_UPDATE", playerId, updates);
    return res.json({ ok: true, player: formatAdminUserRow(updated) });
  } catch (error) {
    console.error("Failed to update player", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.get("/v1/admin/loot", authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.query(`SELECT id, items FROM loot_tables ORDER BY id ASC`);
    return res.json(rows);
  } catch (error) {
    console.error("Failed to list loot tables", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/admin/loot", authenticateToken, requireAdmin, async (req, res) => {
  const body = LootTableSchema.safeParse(req.body);
  if (!body.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }

  const payload = body.data;
  const sanitized = sanitizeLootItems(payload.items);

  try {
    await pool.query(
      `INSERT INTO loot_tables (id, items) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE items = VALUES(items)` ,
      [payload.id, JSON.stringify(sanitized)]
    );
    await logAuditEvent(req.currentUser.id, "ADMIN_LOOT_UPSERT", payload.id, { items: sanitized });
    return res.status(201).json({ ok: true });
  } catch (error) {
    console.error("Failed to upsert loot table", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.put("/v1/admin/loot/:lootId", authenticateToken, requireAdmin, async (req, res) => {
  const params = LootIdParamSchema.safeParse(req.params);
  if (!params.success) {
    return res.status(400).json({ error: "INVALID_PARAMS" });
  }
  const body = LootTableSchema.safeParse({ ...req.body, id: params.data.lootId });
  if (!body.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }
  const sanitized = sanitizeLootItems(body.data.items);

  try {
    const [result] = await pool.query(
      `UPDATE loot_tables SET items = ? WHERE id = ? LIMIT 1`,
      [JSON.stringify(sanitized), body.data.id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "NOT_FOUND" });
    }
    await logAuditEvent(req.currentUser.id, "ADMIN_LOOT_UPDATE", body.data.id, { items: sanitized });
    return res.json({ ok: true });
  } catch (error) {
    console.error("Failed to update loot table", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.delete("/v1/admin/loot/:lootId", authenticateToken, requireAdmin, async (req, res) => {
  const params = LootIdParamSchema.safeParse(req.params);
  if (!params.success) {
    return res.status(400).json({ error: "INVALID_PARAMS" });
  }

  try {
    const [result] = await pool.query(`DELETE FROM loot_tables WHERE id = ? LIMIT 1`, [params.data.lootId]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "NOT_FOUND" });
    }
    await logAuditEvent(req.currentUser.id, "ADMIN_LOOT_DELETE", params.data.lootId, null);
    return res.json({ ok: true });
  } catch (error) {
    console.error("Failed to delete loot table", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.get("/v1/admin/herospells", authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.query(`SELECT id, name, hero FROM game_hero_spells ORDER BY hero, name`);
    return res.json(rows);
  } catch (error) {
    console.error("Failed to list hero spells", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/admin/herospells", authenticateToken, requireAdmin, async (req, res) => {
  const body = HeroSpellSchema.safeParse(req.body);
  if (!body.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }
  const data = body.data;
  const normalizedId = data.id.toLowerCase();
  try {
    await pool.query(
      `INSERT INTO game_hero_spells (id, name, hero) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), hero = VALUES(hero)` ,
      [normalizedId, data.name, data.hero]
    );
    await logAuditEvent(req.currentUser.id, "ADMIN_HEROSPELL_UPSERT", normalizedId, data);
    return res.status(201).json({ ok: true });
  } catch (error) {
    console.error("Failed to upsert hero spell", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.delete("/v1/admin/herospells/:heroSpellId", authenticateToken, requireAdmin, async (req, res) => {
  const params = HeroSpellIdParamSchema.safeParse(req.params);
  if (!params.success) {
    return res.status(400).json({ error: "INVALID_PARAMS" });
  }
  const normalizedId = params.data.heroSpellId.toLowerCase();
  try {
    const [result] = await pool.query(`DELETE FROM game_hero_spells WHERE id = ? LIMIT 1`, [normalizedId]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "NOT_FOUND" });
    }
    await logAuditEvent(req.currentUser.id, "ADMIN_HEROSPELL_DELETE", normalizedId, null);
    return res.json({ ok: true });
  } catch (error) {
    console.error("Failed to delete hero spell", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/admin/herospells/:heroSpellId/add-to-shop", authenticateToken, requireAdmin, async (req, res) => {
  const params = HeroSpellIdParamSchema.safeParse(req.params);
  if (!params.success) {
    return res.status(400).json({ error: "INVALID_PARAMS" });
  }
  const body = HeroSpellShopSchema.safeParse(req.body || {});
  if (!body.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }
  const normalizedId = params.data.heroSpellId.toLowerCase();
  const priceCoins = body.data.priceCoins ?? 50;
  const maxStack = body.data.maxStack ?? 1;

  try {
    const [rows] = await pool.query(`SELECT * FROM game_hero_spells WHERE id = ? LIMIT 1`, [normalizedId]);
    const spell = rows[0];
    if (!spell) {
      return res.status(404).json({ error: "HEROSPELL_NOT_FOUND" });
    }

    await pool.query(
      `INSERT INTO shop_items (item_key, display_name, price_coins, is_active, max_stack, metadata)
       VALUES (?, ?, ?, TRUE, ?, ?)
       ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), price_coins = VALUES(price_coins), max_stack = VALUES(max_stack), metadata = VALUES(metadata), is_active = TRUE` ,
      [
        normalizedId,
        spell.name,
        priceCoins,
        maxStack,
        JSON.stringify({ type: "hero_spell", hero: spell.hero }),
      ]
    );

    await logAuditEvent(req.currentUser.id, "ADMIN_HEROSPELL_ADD_TO_SHOP", normalizedId, { priceCoins, maxStack });
    return res.json({ ok: true });
  } catch (error) {
    console.error("Failed to add hero spell to shop", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.get("/v1/admin/heroes", authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.query(`SELECT id, name, hero_class FROM game_heroes ORDER BY hero_class, name`);
    return res.json(rows.map((row) => ({
      id: row.id,
      name: row.name,
      heroClass: row.hero_class,
    })));
  } catch (error) {
    console.error("Failed to list heroes", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/admin/heroes", authenticateToken, requireAdmin, async (req, res) => {
  const body = HeroSchema.safeParse(req.body);
  if (!body.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }
  const data = body.data;
  const normalizedId = data.id.toLowerCase();
  try {
    await pool.query(
      `INSERT INTO game_heroes (id, name, hero_class) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), hero_class = VALUES(hero_class)` ,
      [normalizedId, data.name, data.heroClass]
    );
    await logAuditEvent(req.currentUser.id, "ADMIN_HERO_UPSERT", normalizedId, data);
    return res.status(201).json({ ok: true });
  } catch (error) {
    console.error("Failed to upsert hero", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.delete("/v1/admin/heroes/:heroId", authenticateToken, requireAdmin, async (req, res) => {
  const params = HeroIdParamSchema.safeParse(req.params);
  if (!params.success) {
    return res.status(400).json({ error: "INVALID_PARAMS" });
  }

  const normalizedId = params.data.heroId.toLowerCase();
  try {
    const [result] = await pool.query(`DELETE FROM game_heroes WHERE id = ? LIMIT 1`, [normalizedId]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "NOT_FOUND" });
    }
    await logAuditEvent(req.currentUser.id, "ADMIN_HERO_DELETE", normalizedId, null);
    return res.json({ ok: true });
  } catch (error) {
    console.error("Failed to delete hero", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.get("/v1/admin/chests", authenticateToken, requireAdmin, async (_req, res) => {
  try {
    const [rows] = await pool.query(`SELECT id, name, price, currency, loot_table_id FROM chests ORDER BY id ASC`);
    return res.json(rows);
  } catch (error) {
    console.error("Failed to list chests", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/admin/chests", authenticateToken, requireAdmin, async (req, res) => {
  const body = ChestSchema.safeParse(req.body);
  if (!body.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }
  const data = body.data;
  const normalizedId = data.id.toLowerCase();
  const lootTable = data.loot_table_id || null;
  try {
    await pool.query(
      `INSERT INTO chests (id, name, price, currency, loot_table_id) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE name = VALUES(name), price = VALUES(price), currency = VALUES(currency), loot_table_id = VALUES(loot_table_id)` ,
      [normalizedId, data.name, data.price, data.currency, lootTable]
    );
    await logAuditEvent(req.currentUser.id, "ADMIN_CHEST_UPSERT", normalizedId, data);
    return res.status(201).json({ ok: true });
  } catch (error) {
    console.error("Failed to upsert chest", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.delete("/v1/admin/chests/:chestId", authenticateToken, requireAdmin, async (req, res) => {
  const params = ChestIdParamSchema.safeParse(req.params);
  if (!params.success) {
    return res.status(400).json({ error: "INVALID_PARAMS" });
  }

  const normalizedId = params.data.chestId.toLowerCase();
  try {
    const [result] = await pool.query(`DELETE FROM chests WHERE id = ? LIMIT 1`, [normalizedId]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: "NOT_FOUND" });
    }
    await logAuditEvent(req.currentUser.id, "ADMIN_CHEST_DELETE", normalizedId, null);
    return res.json({ ok: true });
  } catch (error) {
    console.error("Failed to delete chest", error);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/auth/login", async (req, res) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }

  const { email, password } = parsed.data;

  try {
    const user = await findUserByEmail(email);
    if (!user) return res.status(401).json({ error: "INVALID_CREDENTIALS" });

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: "INVALID_CREDENTIALS" });

    const tokens = await issueTokenPair(user);

    return res.json({
      userId: user.id,
      username: user.username || "Player",
      ...tokens,
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/auth/refresh", async (req, res) => {
  const parsed = RefreshTokenRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }

  const { refreshToken } = parsed.data;

  let payload;
  try {
    payload = jwt.verify(refreshToken, JWT_REFRESH_SECRET);
  } catch (err) {
    return res.status(401).json({ error: "INVALID_REFRESH" });
  }

  try {
    const storedToken = await verifyStoredRefreshToken(payload.sub, refreshToken);
    if (!storedToken) {
      return res.status(401).json({ error: "INVALID_REFRESH" });
    }

    await revokeRefreshTokenById(storedToken.id);

    const user = await findUserById(payload.sub);
    if (!user) {
      return res.sendStatus(404);
    }

    const tokens = await issueTokenPair(user);
    return res.json(tokens);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/auth/logout", async (req, res) => {
  const parsed = RefreshTokenRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }

  const { refreshToken } = parsed.data;

  try {
    const payload = jwt.verify(refreshToken, JWT_REFRESH_SECRET);
    const storedToken = await verifyStoredRefreshToken(payload.sub, refreshToken);
    if (storedToken) {
      await revokeRefreshTokenById(storedToken.id);
    }
  } catch (err) {
    if (err.name !== "TokenExpiredError" && err.name !== "JsonWebTokenError") {
      console.error(err);
      return res.status(500).json({ error: "SERVER_ERROR" });
    }
  }

  return res.json({ ok: true });
});

app.get("/v1/player/me", authenticateToken, async (req, res) => {
  try {
    const user = await findUserById(req.user.sub);
    if (!user) return res.sendStatus(404);

    return res.json({
      userId: user.id,
      username: user.username || "Player",
      coins: user.coins || 0,
      gems: user.gems || 0,
      playerLevel: user.player_level || 1,
      rank: user.rank || { tier: "Bronze", points: 0 },
      upgradePoints: user.upgrade_points || 0,
      unlockPoints: user.unlock_points || 0,
      emotesOwned: user.emotes_owned || [],
      minionsOwned: user.minions_owned || [],
      minionUpgradePercent: user.minion_upgrade_percent || {},
      itemsOwned: user.items_owned || {},
      role: user.role || "player"
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/shop/purchase", authenticateToken, async (req, res) => {
  const parsed = PurchaseItemSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }
  const { itemId } = parsed.data;

  const shopItem = await findActiveShopItem(itemId);
  if (!shopItem) {
    return res.status(400).json({ error: "INVALID_ITEM" });
  }

  const price = shopItem.price_coins;
  const client = await pool.getConnection();

  try {
    await client.beginTransaction();

    const [rows] = await client.query(
      `SELECT * FROM users WHERE id = ? FOR UPDATE`,
      [req.user.sub]
    );

    const rawUser = rows[0];
    if (!rawUser) {
      await client.rollback();
      return res.sendStatus(404);
    }

    const user = {
      ...rawUser,
      coins: Number(rawUser.coins ?? 0),
      items_owned: parseJson(rawUser.items_owned, {}),
    };

    const ownedItems = user.items_owned || {};
    const currentCount = Number(ownedItems[itemId] || 0);

    if (user.coins < price) {
      await client.rollback();
      return res.status(409).json({ error: "INSUFFICIENT_COINS" });
    }

    if (currentCount >= Number(shopItem.max_stack ?? 1)) {
      await client.rollback();
      return res.status(409).json({ error: "MAX_STACK_REACHED" });
    }

    ownedItems[itemId] = currentCount + 1;

    await client.query(
      `UPDATE users 
       SET coins = coins - ?, items_owned = ? 
       WHERE id = ?`,
      [price, JSON.stringify(ownedItems), req.user.sub]
    );

    await client.commit();

    return res.json({
      ok: true,
      coins: user.coins - price,
      ownedItems,
    });

  } catch (e) {
    await client.rollback();
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  } finally {
    client.release();
  }
});

app.post("/v1/shop/purchase-emote", authenticateToken, async (req, res) => {
  const parsed = PurchaseEmoteSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }
  const { emoteId } = parsed.data;

  const shopEmote = await findActiveShopEmote(emoteId);
  if (!shopEmote) {
    return res.status(400).json({ error: "INVALID_EMOTE" });
  }

  const price = shopEmote.price_gems;
  const client = await pool.getConnection();

  try {
    await client.beginTransaction();

    const [rows] = await client.query(
      `SELECT * FROM users WHERE id = ? FOR UPDATE`,
      [req.user.sub]
    );
    const rawUser = rows[0];
    if (!rawUser) {
      await client.rollback();
      return res.sendStatus(404);
    }

    const user = {
      ...rawUser,
      gems: Number(rawUser.gems ?? 0),
      emotes_owned: parseJson(rawUser.emotes_owned, []),
    };

    const emotesOwned = user.emotes_owned || [];

    if (emotesOwned.includes(emoteId)) {
      await client.rollback();
      return res.json({
        ok: true,
        gems: user.gems,
        emotesOwned,
      });
    }

    if (user.gems < price) {
      await client.rollback();
      return res.status(409).json({ error: "INSUFFICIENT_GEMS" });
    }

    emotesOwned.push(emoteId);

    await client.query(
      `UPDATE users 
       SET gems = gems - ?, emotes_owned = ? 
       WHERE id = ?`,
      [price, JSON.stringify(emotesOwned), req.user.sub]
    );

    await client.commit();

    return res.json({
      ok: true,
      gems: user.gems - price,
      emotesOwned,
    });

  } catch (e) {
    await client.rollback();
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  } finally {
    client.release();
  }
});

const AdminShopItemSchema = z.object({
  itemKey: z.string().min(1),
  displayName: z.string().min(1),
  priceCoins: z.number().int().nonnegative(),
  isActive: z.boolean().optional(),
  maxStack: z.number().int().min(1).optional(),
  metadata: z.any().optional(),
});

const AdminShopEmoteSchema = z.object({
  emoteKey: z.string().min(1),
  displayName: z.string().min(1),
  priceGems: z.number().int().nonnegative(),
  isActive: z.boolean().optional(),
  metadata: z.any().optional(),
});

app.get("/v1/admin/shop/items", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const [rows] = await pool.query(`SELECT * FROM shop_items ORDER BY id DESC`);
    return res.json(rows.map((row) => ({
      ...row,
      metadata: parseJson(row.metadata, {}),
    })));
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/admin/shop/items", authenticateToken, requireAdmin, async (req, res) => {
  const parsed = AdminShopItemSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }

  const { itemKey, displayName, priceCoins, isActive = true, maxStack = 9999, metadata = {} } = parsed.data;

  try {
    await pool.query(
      `INSERT INTO shop_items (item_key, display_name, price_coins, is_active, max_stack, metadata)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), price_coins = VALUES(price_coins), is_active = VALUES(is_active), max_stack = VALUES(max_stack), metadata = VALUES(metadata)`
      ,
      [itemKey, displayName, priceCoins, isActive, maxStack, JSON.stringify(metadata)]
    );
    return res.json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.delete("/v1/admin/shop/items/:itemKey", authenticateToken, requireAdmin, async (req, res) => {
  const params = ItemKeyParamSchema.safeParse(req.params);
  if (!params.success) {
    return res.status(400).json({ error: "INVALID_PARAMS" });
  }
  try {
    await pool.query(`DELETE FROM shop_items WHERE item_key = ?`, [params.data.itemKey]);
    return res.json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.get("/v1/admin/shop/emotes", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const [rows] = await pool.query(`SELECT * FROM shop_emotes ORDER BY id DESC`);
    return res.json(rows.map((row) => ({
      ...row,
      metadata: parseJson(row.metadata, {}),
    })));
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.post("/v1/admin/shop/emotes", authenticateToken, requireAdmin, async (req, res) => {
  const parsed = AdminShopEmoteSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }

  const { emoteKey, displayName, priceGems, isActive = true, metadata = {} } = parsed.data;

  try {
    await pool.query(
      `INSERT INTO shop_emotes (emote_key, display_name, price_gems, is_active, metadata)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE display_name = VALUES(display_name), price_gems = VALUES(price_gems), is_active = VALUES(is_active), metadata = VALUES(metadata)`
      ,
      [emoteKey, displayName, priceGems, isActive, JSON.stringify(metadata)]
    );
    return res.json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.delete("/v1/admin/shop/emotes/:emoteKey", authenticateToken, requireAdmin, async (req, res) => {
  const params = EmoteKeyParamSchema.safeParse(req.params);
  if (!params.success) {
    return res.status(400).json({ error: "INVALID_PARAMS" });
  }
  try {
    await pool.query(`DELETE FROM shop_emotes WHERE emote_key = ?`, [params.data.emoteKey]);
    return res.json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.get("/v1/admin/settings", authenticateToken, requireAdmin, async (req, res) => {
  try {
    const settings = await listAppSettings();
    return res.json(settings);
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.put("/v1/admin/settings/:settingKey", authenticateToken, requireAdmin, async (req, res) => {
  const params = SettingKeyParamSchema.safeParse(req.params);
  if (!params.success) {
    return res.status(400).json({ error: "INVALID_PARAMS" });
  }

  const body = SettingUpdateSchema.safeParse(req.body);
  if (!body.success) {
    return res.status(400).json({ error: "INVALID_BODY" });
  }

  try {
    await upsertAppSetting(params.data.settingKey, body.data.value);
    return res.json({ ok: true });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

app.get("/v1/shop/catalog", async (req, res) => {
  try {
    const [items] = await pool.query(`SELECT item_key, display_name, price_coins, is_active, max_stack, metadata FROM shop_items WHERE is_active = TRUE`);
    const [emotes] = await pool.query(`SELECT emote_key, display_name, price_gems, is_active, metadata FROM shop_emotes WHERE is_active = TRUE`);
    return res.json({
      items: items.map((row) => ({
        ...row,
        metadata: parseJson(row.metadata, {}),
      })),
      emotes: emotes.map((row) => ({
        ...row,
        metadata: parseJson(row.metadata, {}),
      })),
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ error: "SERVER_ERROR" });
  }
});

const PORT = process.env.PORT || 3000;

async function testDb() {
  try {
    const conn = await pool.getConnection();
    const [rows] = await conn.query("SELECT 1 AS ok");
    console.log("MySQL connected:", rows);
    conn.release();
  } catch (err) {
    console.error("MySQL connection failed:", err);
    throw err;
  }
}

async function start() {
  try {
    await initDatabase();
    await testDb();
    await cleanupExpiredRefreshTokens();
    refreshCleanupInterval = setInterval(() => {
      cleanupExpiredRefreshTokens().catch((err) => console.error("Scheduled refresh cleanup failed", err));
    }, REFRESH_CLEANUP_INTERVAL_MS);
    refreshCleanupInterval.unref?.();
    server = app.listen(PORT, () => console.log(`API running on :${PORT}`));
    setupGracefulShutdown();
  } catch (err) {
    console.error("Startup failed:", err);
    process.exit(1);
  }
}

start();

function setupGracefulShutdown() {
  const shutdownSignals = ["SIGINT", "SIGTERM"];
  const handleShutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down...`);
    if (refreshCleanupInterval) {
      clearInterval(refreshCleanupInterval);
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (pool) {
      await pool.end().catch((err) => console.error("Failed to close MySQL pool", err));
    }
    process.exit(0);
  };

  for (const sig of shutdownSignals) {
    process.on(sig, handleShutdown);
  }
}
