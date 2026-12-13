"use strict";
/* Base de datos y funciones de contraseña.
   En local es un archivo SQLite; en producción, una base libSQL (Turso) por red.
   La misma interfaz en los dos casos:  await db.prepare(sql).get(...) / .all(...) / .run(...)  */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const RAIZ = path.resolve(__dirname, "..");
const ESQUEMA = "8";   // súbelo al añadir tablas o columnas: así el arranque no repite las migraciones

function conectar(url, token) {
  // Por red se usa el cliente HTTP puro (sin binarios nativos), que es el que conviene en funciones sin servidor.
  const { createClient } = url.startsWith("file:") ? require("@libsql/client") : require("@libsql/client/web");
  const cliente = createClient({ url, authToken: token || undefined });
  const fila = (r, f) => { const o = {}; r.columns.forEach((k, i) => { o[k] = f[i]; }); return o; };
  const args = (a) => a.map((v) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v));
  return {
    prepare(sql) {
      return {
        async get(...a) { const r = await cliente.execute({ sql, args: args(a) }); return r.rows.length ? fila(r, r.rows[0]) : undefined; },
        async all(...a) { const r = await cliente.execute({ sql, args: args(a) }); return r.rows.map((f) => fila(r, f)); },
        async run(...a) { const r = await cliente.execute({ sql, args: args(a) }); return { changes: r.rowsAffected, lastInsertRowid: r.lastInsertRowid === undefined ? undefined : Number(r.lastInsertRowid) }; }
      };
    },
    exec(sql) { return cliente.executeMultiple(sql); },
    cerrar() { cliente.close(); }
  };
}

/* Abre la base y deja el esquema al día. `destino` es una ruta de archivo o una URL libsql://. */
async function abrir(destino, token) {
  const remota = /^(libsql|https?|wss?):/.test(destino);
  const db = conectar(remota ? destino : "file:" + destino.replace(/\\/g, "/"), token);
  if (!remota) await db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  let version = null;
  try { version = ((await db.prepare("SELECT valor FROM meta WHERE clave = 'esquema'").get()) || {}).valor; } catch { /* base nueva */ }
  if (version === ESQUEMA) return db;

  await db.exec(`
    CREATE TABLE IF NOT EXISTS meta (clave TEXT PRIMARY KEY, valor TEXT);
    CREATE TABLE IF NOT EXISTS usuarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre TEXT NOT NULL,
      correo TEXT NOT NULL UNIQUE,
      telefono TEXT,
      clave_hash TEXT NOT NULL,
      sal TEXT NOT NULL,
      rol TEXT NOT NULL DEFAULT 'cliente',
      perfil TEXT,
      creado TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS sesiones (
      token_hash TEXT PRIMARY KEY,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      expira INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS propiedades (
      id TEXT PRIMARY KEY,
      op TEXT NOT NULL,
      titulo TEXT NOT NULL,
      zona TEXT NOT NULL,
      corregimiento TEXT NOT NULL,
      precio REAL NOT NULL,
      m2 REAL NOT NULL,
      rec REAL NOT NULL,
      banos REAL NOT NULL,
      parqueos REAL,
      estado TEXT NOT NULL DEFAULT 'desconocido',
      amoblado INTEGER NOT NULL DEFAULT 0,
      mascotas INTEGER NOT NULL DEFAULT 0,
      fuente TEXT NOT NULL DEFAULT 'Propia',
      url TEXT,
      visible INTEGER NOT NULL DEFAULT 1,
      creado TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS favoritos (
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      propiedad_id TEXT NOT NULL REFERENCES propiedades(id) ON DELETE CASCADE,
      creado TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (usuario_id, propiedad_id)
    );
    CREATE TABLE IF NOT EXISTS solicitudes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      tipo TEXT NOT NULL,
      propiedad_id TEXT REFERENCES propiedades(id) ON DELETE SET NULL,
      fecha TEXT,
      detalle TEXT,
      estado TEXT NOT NULL DEFAULT 'nueva',
      creado TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS fotos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      propiedad_id TEXT NOT NULL REFERENCES propiedades(id) ON DELETE CASCADE,
      archivo TEXT NOT NULL,               -- nombre en disco (local) o URL completa (almacenamiento en la nube)
      tipo TEXT NOT NULL DEFAULT 'foto',   -- foto | 360 | antes | despues | video
      creado TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS reacciones (
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      propiedad_id TEXT NOT NULL REFERENCES propiedades(id) ON DELETE CASCADE,
      valor INTEGER NOT NULL,              -- 1 me gusta, -1 no me gusta
      PRIMARY KEY (usuario_id, propiedad_id)
    );
    CREATE TABLE IF NOT EXISTS comentarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
      propiedad_id TEXT NOT NULL REFERENCES propiedades(id) ON DELETE CASCADE,
      texto TEXT NOT NULL,
      creado TEXT NOT NULL DEFAULT (datetime('now'))
    );
    -- Proveedores de servicios: ficha pública de la cuenta.
    CREATE TABLE IF NOT EXISTS proveedores (
      usuario_id INTEGER PRIMARY KEY REFERENCES usuarios(id) ON DELETE CASCADE,
      categorias TEXT NOT NULL,        -- separadas por coma
      especialidades TEXT,
      zonas TEXT,
      descripcion TEXT
    );
    -- Límite de intentos (registro, entrada, ofertas...): en la base para que valga entre instancias del servidor.
    CREATE TABLE IF NOT EXISTS intentos (clave TEXT NOT NULL, momento INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS intentos_clave ON intentos (clave, momento);
  `);
  // Columnas añadidas después de la primera versión: solo se crean las que falten.
  const faltan = async (tabla, columnas) => {
    const hay = (await db.prepare("PRAGMA table_info(" + tabla + ")").all()).map((c) => c.name);
    for (const [nombre, tipo] of columnas) if (!hay.includes(nombre)) await db.exec("ALTER TABLE " + tabla + " ADD COLUMN " + nombre + " " + tipo);
  };
  await faltan("propiedades", [["recorrido", "TEXT"], ["descripcion", "TEXT"],
    ["corredor_id", "INTEGER REFERENCES usuarios(id) ON DELETE SET NULL"], ["colaboracion", "REAL"],   // % de la comisión que se comparte con otro corredor
    ["dueno_id", "INTEGER REFERENCES usuarios(id) ON DELETE SET NULL"]]);                              // propiedades que publica su dueño
  await faltan("usuarios", [["licencia", "TEXT"], ["empresa", "TEXT"], ["corredor_estado", "TEXT"]]);    // pendiente | aprobado | rechazado
  await faltan("solicitudes", [["proveedor_id", "INTEGER REFERENCES usuarios(id) ON DELETE SET NULL"],
    ["monto", "REAL"], ["respuesta", "TEXT"], ["contra", "REAL"], ["historial", "TEXT"],                 // ofertas y sus rondas (JSON)
    ["cot_monto", "REAL"], ["cot_detalle", "TEXT"], ["cot_estado", "TEXT"],                              // cotización del proveedor
    ["factura_num", "TEXT"], ["factura_monto", "REAL"], ["factura_fecha", "TEXT"],                       // factura fiscal al cerrar
    ["comision_pct", "REAL"], ["comision", "REAL"], ["comision_cobrada", "INTEGER NOT NULL DEFAULT 0"]]); // comisión de la plataforma
  if (remota) {
    // La captura de Encuentra24 es solo referencia de mercado: nunca debe quedar en la base en línea.
    await db.prepare("DELETE FROM propiedades WHERE fuente = 'Encuentra24'").run();
  } else await sembrar(db);
  await db.prepare("INSERT INTO meta (clave, valor) VALUES ('esquema', ?) ON CONFLICT(clave) DO UPDATE SET valor = excluded.valor").run(ESQUEMA);
  return db;
}

/* Solo en local y la primera vez: carga la captura de referencia de datos/anuncios-e24.js, si existe.
   Ese archivo no va al repositorio, así que en producción el catálogo empieza vacío. */
async function sembrar(db) {
  if ((await db.prepare("SELECT COUNT(*) AS n FROM propiedades").get()).n > 0) return;
  const ruta = path.join(RAIZ, "datos", "anuncios-e24.js");
  if (!fs.existsSync(ruta)) return;
  const m = fs.readFileSync(ruta, "utf8").match(/window\.IAB\.propiedades = (\[[\s\S]*\]);/);
  if (!m) return;
  const ins = db.prepare(`INSERT INTO propiedades
    (id, op, titulo, zona, corregimiento, precio, m2, rec, banos, parqueos, estado, amoblado, mascotas, fuente, url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const p of JSON.parse(m[1])) {
    await ins.run(p.id, p.op, p.titulo, p.zona, p.corregimiento, p.precio, p.m2, p.rec, p.banos, p.parqueos ?? null,
      p.estado, p.amoblado ? 1 : 0, p.mascotas ? 1 : 0, p.fuente || "Propia", p.url || null);
  }
}

function hashClave(clave, sal) {
  sal = sal || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(clave, sal, 64).toString("hex");
  return { hash, sal };
}

function verificarClave(clave, hash, sal) {
  const a = Buffer.from(hashClave(clave, sal).hash, "hex"), b = Buffer.from(hash, "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* Dónde está la base: en producción, las variables que crea la integración de Turso; en local, un archivo. */
function destinoPorDefecto() {
  const url = process.env.TURSO_DATABASE_URL || process.env.IAB_DB_URL;
  if (url) return { destino: url, token: process.env.TURSO_AUTH_TOKEN || process.env.IAB_DB_TOKEN };
  return { destino: path.resolve(process.env.IAB_DB || path.join(__dirname, "datos.db")) };
}

module.exports = { abrir, hashClave, verificarClave, destinoPorDefecto, RAIZ };
