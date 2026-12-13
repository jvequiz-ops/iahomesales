"use strict";
/* ============================================================
   IA Brokers Homes — servidor
   Sirve el sitio y la API. Node 22 o superior.

   Uso local:      node servidor/servidor.js
   Opciones:       --port 8770   --db ruta/al/archivo.db
   En producción:  NODE_ENV=production, PORT, HOST, IAB_DB y, si hay
                   un proxy delante (lo normal), TRUST_PROXY=1.
   En Vercel:      este archivo se carga desde api/index.js como función.
                   La base es Turso (TURSO_DATABASE_URL, TURSO_AUTH_TOKEN)
                   y las fotos van a Vercel Blob (BLOB_READ_WRITE_TOKEN).
   ============================================================ */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { abrir, hashClave, verificarClave, destinoPorDefecto, RAIZ } = require("./base");
const almacen = require("./almacen");
const ia = require("./ia");

const args = process.argv.slice(2);
function arg(nombre, def) { const i = args.indexOf("--" + nombre); return i !== -1 && args[i + 1] ? args[i + 1] : def; }

const PRODUCCION = process.env.NODE_ENV === "production";
const PUERTO = Number(arg("port", process.env.PORT || 8770));
const HOST = process.env.HOST || (PRODUCCION ? "0.0.0.0" : "127.0.0.1");
const EN_VERCEL = !!process.env.VERCEL;
const BASE = arg("db", null) ? { destino: path.resolve(arg("db")) } : destinoPorDefecto();
const CONFIA_PROXY = process.env.TRUST_PROXY === "1" || EN_VERCEL;
const DIR_FOTOS = path.resolve(arg("fotos", process.env.IAB_FOTOS || path.join(__dirname, "fotos")));
try { almacen.iniciar(DIR_FOTOS); } catch (e) { console.error("Sin carpeta de fotos: " + e.message); }
// Una función de Vercel no recibe cuerpos de más de 4,5 MB: ahí las fotos se limitan a 4 MB y los videos van por enlace.
const MAX_FOTO = (EN_VERCEL ? 4 : 8) * 1024 * 1024;
const MAX_VIDEO = 300 * 1024 * 1024;
const TIPOS_FOTO = ["foto", "360", "antes", "despues", "video"];
const HOSTS_RECORRIDO = ["my.matterport.com", "kuula.co", "www.youtube.com", "youtu.be"];
const DIAS_SESION = 30;
const COOKIE = "iab_s";

let db = null;
// La base se abre una vez por proceso (o por instancia de la función); cada petición espera a que esté lista.
const lista = abrir(BASE.destino, BASE.token).then(async (d) => { db = d; await d.prepare("DELETE FROM sesiones WHERE expira < ?").run(Date.now()); });
lista.catch((e) => console.error("No se pudo abrir la base de datos: " + e.message));

/* ---------- utilidades ---------- */
class ErrorHttp extends Error { constructor(estado, mensaje) { super(mensaje); this.estado = estado; } }
const error = (estado, mensaje) => new ErrorHttp(estado, mensaje);

function json(res, estado, cuerpo, cabeceras) {
  res.writeHead(estado, Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, cabeceras));
  res.end(JSON.stringify(cuerpo));
}

function leerCuerpo(req) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json/i.test(req.headers["content-type"] || "")) return reject(error(415, "Se esperaba JSON."));
    let total = 0; const partes = [];
    req.on("data", (c) => { total += c.length; if (total > 100 * 1024) { reject(error(413, "Demasiados datos.")); req.destroy(); } else partes.push(c); });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(partes).toString("utf8") || "{}")); } catch { reject(error(400, "JSON inválido.")); } });
    req.on("error", reject);
  });
}

/* Lee una imagen enviada como cuerpo binario y comprueba que de verdad lo sea. */
function leerImagen(req) {
  return new Promise((resolve, reject) => {
    let total = 0; const partes = [];
    req.on("data", (c) => { total += c.length; if (total > MAX_FOTO) { reject(error(413, "La imagen pesa más de " + MAX_FOTO / 1048576 + " MB.")); req.destroy(); } else partes.push(c); });
    req.on("end", () => {
      const b = Buffer.concat(partes);
      let ext = null;
      if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ext = ".jpg";
      else if (b.length > 12 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ext = ".png";
      else if (b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") ext = ".webp";
      if (!ext) return reject(error(400, "El archivo no es una imagen JPG, PNG o WebP."));
      resolve({ datos: b, ext });
    });
    req.on("error", reject);
  });
}

/* Guarda un video directo a disco (sin cargarlo en memoria) y comprueba que sea MP4 o WebM. */
function guardarVideo(req) {
  return new Promise((resolve, reject) => {
    const base = crypto.randomBytes(12).toString("hex"), temporal = path.join(DIR_FOTOS, base + ".tmp");
    const salida = fs.createWriteStream(temporal);
    let total = 0, ext = null, cabeza = Buffer.alloc(0), fallo = null;
    const abortar = (e) => { if (fallo) return; fallo = e; req.unpipe(salida); salida.destroy(); fs.rm(temporal, { force: true }, () => {}); req.resume(); reject(e); };
    req.on("data", (c) => {
      total += c.length;
      if (total > MAX_VIDEO) return abortar(error(413, "El video pesa más de 300 MB."));
      if (!ext && cabeza.length < 12) {
        cabeza = Buffer.concat([cabeza, c]);
        if (cabeza.length >= 12) {
          if (cabeza.toString("latin1", 4, 8) === "ftyp") ext = ".mp4";
          else if (cabeza[0] === 0x1a && cabeza[1] === 0x45 && cabeza[2] === 0xdf && cabeza[3] === 0xa3) ext = ".webm";
          else abortar(error(400, "El archivo no es un video MP4 o WebM."));
        }
      }
    });
    req.on("error", abortar);
    salida.on("error", abortar);
    salida.on("finish", () => {
      if (fallo) return;
      if (!ext) return abortar(error(400, "El archivo no es un video MP4 o WebM."));
      fs.rename(temporal, path.join(DIR_FOTOS, base + ext), (e) => (e ? abortar(e) : resolve(base + ext)));
    });
    req.pipe(salida);
  });
}

function ip(req) {
  if (CONFIA_PROXY && req.headers["x-forwarded-for"]) return String(req.headers["x-forwarded-for"]).split(",")[0].trim();
  return req.socket.remoteAddress || "";
}

/* Límite de intentos por IP (registro, entrada, ofertas...). Vive en la base para que valga entre instancias. */
async function limitar(req, clave, max, minutos) {
  const k = clave + ":" + ip(req), ahora = Date.now();
  const n = (await db.prepare("SELECT COUNT(*) AS n FROM intentos WHERE clave = ? AND momento > ?").get(k, ahora - minutos * 60000)).n;
  if (n >= max) throw error(429, "Demasiados intentos. Espera unos minutos.");
  await db.prepare("INSERT INTO intentos (clave, momento) VALUES (?, ?)").run(k, ahora);
  if (Math.random() < 0.02) await db.prepare("DELETE FROM intentos WHERE momento < ?").run(ahora - 25 * 3600000);   // el plazo más largo es de 24 h
}

/* Las peticiones que cambian datos deben venir del propio sitio. */
function mismoOrigen(req) {
  const origen = req.headers.origin;
  if (!origen) return true;   // peticiones sin navegador (pruebas, scripts)
  try { return new URL(origen).host === req.headers.host; } catch { return false; }
}

function texto(v, max, obligatorio, nombre) {
  v = typeof v === "string" ? v.trim() : "";
  if (obligatorio && !v) throw error(400, "Falta " + nombre + ".");
  if (v.length > max) throw error(400, nombre + " es demasiado largo.");
  return v;
}
function numero(v, nombre, min, max, opcional) {
  if (opcional && (v === null || v === undefined || v === "")) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw error(400, nombre + " no es válido.");
  return n;
}
function opcion(v, lista, nombre) { if (!lista.includes(v)) throw error(400, nombre + " no es válido."); return v; }

/* ---------- sesiones ---------- */
const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");

async function crearSesion(res, usuarioId) {
  const token = crypto.randomBytes(32).toString("hex");
  const expira = Date.now() + DIAS_SESION * 86400000;
  await db.prepare("INSERT INTO sesiones (token_hash, usuario_id, expira) VALUES (?, ?, ?)").run(sha(token), usuarioId, expira);
  res.setHeader("Set-Cookie", `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DIAS_SESION * 86400}${PRODUCCION ? "; Secure" : ""}`);
}
function tokenDe(req) {
  const m = (req.headers.cookie || "").match(new RegExp("(?:^|;\\s*)" + COOKIE + "=([a-f0-9]{64})"));
  return m ? m[1] : null;
}
async function usuarioDe(req) {
  const token = tokenDe(req);
  if (!token) return null;
  const u = await db.prepare(`SELECT u.id, u.nombre, u.correo, u.telefono, u.rol, u.perfil, u.licencia, u.empresa, u.corredor_estado, s.expira
    FROM sesiones s JOIN usuarios u ON u.id = s.usuario_id WHERE s.token_hash = ?`).get(sha(token));
  if (!u || u.expira < Date.now()) return null;
  delete u.expira;
  return u;
}
async function exigir(req) { const u = await usuarioDe(req); if (!u) throw error(401, "Inicia sesión para continuar."); return u; }
async function exigirAdmin(req) { const u = await exigir(req); if (u.rol !== "admin") throw error(403, "Solo para administradores."); return u; }
// Un corredor entra a su portal desde que se registra, pero solo publica cuando el administrador lo aprueba.
async function exigirCorredor(req, aprobado) {
  const u = await exigir(req);
  if (u.rol !== "corredor") throw error(403, "Solo para corredores.");
  if (aprobado && u.corredor_estado !== "aprobado") throw error(403, "Tu cuenta de corredor aún no está aprobada.");
  return u;
}
const datosUsuario = async (id) => await db.prepare("SELECT id, nombre, correo, telefono, rol, perfil, licencia, empresa, corredor_estado FROM usuarios WHERE id = ?").get(id);
async function exigirProveedor(req, aprobado) {
  const u = await exigir(req);
  if (u.rol !== "proveedor") throw error(403, "Solo para proveedores de servicios.");
  if (aprobado && u.corredor_estado !== "aprobado") throw error(403, "Tu cuenta de proveedor aún no está aprobada.");
  return u;
}
function borrarCookie(res) { res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${PRODUCCION ? "; Secure" : ""}`); }

/* ---------- propiedades ---------- */
const ESTADOS = ["desconocido", "remodelado", "nuevo"];
// Cada propiedad sale con su portada y sus contadores.
const SQL_LISTA = `SELECT p.*,
  (SELECT ${almacen.SQL_URL} FROM fotos f WHERE f.propiedad_id = p.id AND f.tipo IN ('foto', 'antes') ORDER BY f.tipo = 'foto' DESC, f.id LIMIT 1) AS portada,
  (SELECT COUNT(*) FROM fotos f WHERE f.propiedad_id = p.id AND f.tipo = 'foto') AS n_fotos,
  (SELECT COUNT(*) FROM fotos f WHERE f.propiedad_id = p.id AND f.tipo = '360') AS n_360,
  (SELECT COUNT(*) FROM fotos f WHERE f.propiedad_id = p.id AND f.tipo = 'video') AS n_videos,
  (SELECT COUNT(*) FROM fotos f WHERE f.propiedad_id = p.id AND f.tipo = 'despues') AS n_despues,
  (SELECT COUNT(*) FROM reacciones x WHERE x.propiedad_id = p.id AND x.valor = 1) AS likes,
  (SELECT COUNT(*) FROM reacciones x WHERE x.propiedad_id = p.id AND x.valor = -1) AS dislikes,
  (SELECT COUNT(*) FROM comentarios c WHERE c.propiedad_id = p.id) AS n_comentarios,
  k.nombre AS corredor_nombre, k.empresa AS corredor_empresa, k.licencia AS corredor_licencia, k.telefono AS corredor_telefono, k.corredor_estado AS corredor_estado,
  d.nombre AS dueno_nombre, d.correo AS dueno_correo, d.telefono AS dueno_telefono
  FROM propiedades p LEFT JOIN usuarios k ON k.id = p.corredor_id LEFT JOIN usuarios d ON d.id = p.dueno_id`;
const PUBLICADA = "p.visible = 1 AND (p.corredor_id IS NULL OR k.corredor_estado = 'aprobado')";
// La comisión compartida es un dato entre corredores: el público no la recibe.
// Los datos del dueño solo los ve quien gestiona la propiedad (su corredor o el administrador).
function aPropiedad(f, interno, gestor) {
  const p = Object.assign({}, f, { amoblado: !!f.amoblado, mascotas: !!f.mascotas, visible: !!f.visible });
  if (!interno) { delete p.colaboracion; delete p.corredor_estado; }
  if (!gestor) { delete p.dueno_id; delete p.dueno_nombre; delete p.dueno_correo; delete p.dueno_telefono; }
  return p;
}
const esInterno = (u) => !!u && (u.rol === "admin" || (u.rol === "corredor" && u.corredor_estado === "aprobado"));
async function borrarArchivos(sqlDonde, valor) {
  const filas = await db.prepare("SELECT archivo FROM fotos WHERE propiedad_id IN (SELECT id FROM propiedades WHERE " + sqlDonde + ")").all(valor);
  await Promise.all(filas.map((f) => almacen.borrar(f.archivo)));
}

function validarPropiedad(c, parcial) {
  const p = {};
  const pon = (k, fn) => { if (!parcial || c[k] !== undefined) p[k] = fn(); };
  pon("op", () => opcion(c.op, ["venta", "alquiler"], "La operación"));
  pon("titulo", () => texto(c.titulo, 120, true, "el título"));
  pon("zona", () => texto(c.zona, 60, true, "la zona"));
  pon("corregimiento", () => texto(c.corregimiento, 60, false, "El corregimiento") || texto(c.zona, 60, true, "la zona"));
  pon("precio", () => numero(c.precio, "El precio", 1, 1e9));
  pon("m2", () => numero(c.m2, "Los metros", 5, 100000));
  pon("rec", () => numero(c.rec, "Las recámaras", 0, 50));
  pon("banos", () => numero(c.banos, "Los baños", 0, 50));
  pon("parqueos", () => numero(c.parqueos, "Los parqueos", 0, 50, true));
  pon("estado", () => opcion(c.estado || "desconocido", ESTADOS, "El estado"));
  pon("amoblado", () => (c.amoblado ? 1 : 0));
  pon("mascotas", () => (c.mascotas ? 1 : 0));
  pon("visible", () => (c.visible === false ? 0 : 1));
  pon("colaboracion", () => numero(c.colaboracion, "El porcentaje de colaboración", 0, 100, true));
  pon("descripcion", () => texto(c.descripcion, 3000, false, "La descripción") || null);
  pon("recorrido", () => {
    const u = texto(c.recorrido, 500, false, "El recorrido");
    if (!u) return null;
    let host; try { const x = new URL(u); host = x.protocol === "https:" ? x.hostname : null; } catch { host = null; }
    if (!HOSTS_RECORRIDO.includes(host)) throw error(400, "El recorrido 3D debe ser un enlace https de Matterport, Kuula o YouTube.");
    return u;
  });
  pon("url", () => { const u = texto(c.url, 500, false, "El enlace"); if (u && !/^https?:\/\//i.test(u)) throw error(400, "El enlace debe empezar por http."); return u || null; });
  return p;
}

/* ---------- API ---------- */
const TIPOS = ["visita", "remodelacion", "decoracion", "reparacion", "mantenimiento", "seguro", "avaluo", "legal", "oferta", "consulta"];
const RESPUESTAS = ["aceptada", "rechazada", "contraoferta"];
// Cada movimiento de la negociación queda anotado, para que comprador y corredor vean las rondas.
async function anotar(id, quien, accion, monto) {
  let h = [];
  try { h = JSON.parse((await db.prepare("SELECT historial FROM solicitudes WHERE id = ?").get(id)).historial || "[]"); } catch { h = []; }
  if (h.length >= 30) throw error(400, "Esta negociación ya tiene demasiadas rondas: ciérrenla hablando directamente.");
  h.push({ quien, accion, monto: monto || null, fecha: new Date().toISOString().slice(0, 16).replace("T", " ") });
  await db.prepare("UPDATE solicitudes SET historial = ? WHERE id = ?").run(JSON.stringify(h), id);
}
// El corredor responde una oferta: la respuesta mueve también el estado de la solicitud.
async function responderOferta(id, c) {
  const s = await db.prepare("SELECT tipo, respuesta FROM solicitudes WHERE id = ?").get(id);
  if (!s || s.tipo !== "oferta") throw error(400, "Esa solicitud no es una oferta.");
  if (s.respuesta === "retirada") throw error(400, "El comprador retiró esta oferta.");
  const resp = opcion(c.respuesta, RESPUESTAS, "La respuesta");
  const contra = resp === "contraoferta" ? numero(c.contra, "El monto de la contraoferta", 1, 1e9) : null;
  await anotar(id, "corredor", resp, contra);
  await db.prepare("UPDATE solicitudes SET respuesta = ?, contra = ?, estado = ? WHERE id = ?").run(resp, contra, resp === "rechazada" ? "cerrada" : "en curso", id);
}
// Qué categoría de proveedor atiende cada tipo de solicitud.
const CATEGORIAS = ["remodelacion", "decoracion", "mantenimiento", "seguros", "avaluos", "legal"];
const CATEGORIA_DE = { remodelacion: "remodelacion", decoracion: "decoracion", reparacion: "mantenimiento", mantenimiento: "mantenimiento", seguro: "seguros", avaluo: "avaluos", legal: "legal" };
// Seguros y servicios legales solo los ofrece quien indica su licencia o idoneidad.
function exigirLicencia(categorias, licencia) {
  if (!licencia && categorias.split(",").some((c) => c === "seguros" || c === "legal")) throw error(400, "Para ofrecer seguros o servicios legales indica tu licencia o idoneidad.");
}
function validarProveedor(c) {
  const cats = Array.isArray(c.categorias) ? [...new Set(c.categorias)] : [];
  if (!cats.length || cats.some((x) => !CATEGORIAS.includes(x))) throw error(400, "Elige al menos un servicio válido.");
  return {
    categorias: cats.join(","),
    especialidades: texto(c.especialidades, 300, false, "Las especialidades") || null,
    zonas: texto(c.zonas, 300, false, "Las zonas") || null,
    descripcion: texto(c.descripcion, 1000, false, "La descripción") || null
  };
}
const aProveedor = (f) => Object.assign({}, f, { categorias: String(f.categorias || "").split(",").filter(Boolean) });
const ESTADOS_SOL = ["nueva", "en curso", "cerrada"];
// Comisión de la plataforma sobre cada servicio facturado (porcentaje del monto sin ITBMS). Se fija al registrar la factura.
const COMISION_PCT = process.env.IAB_COMISION_PCT !== undefined && Number(process.env.IAB_COMISION_PCT) >= 0 && Number(process.env.IAB_COMISION_PCT) <= 50 ? Number(process.env.IAB_COMISION_PCT) : 10;
const COBRO = "s.cot_monto, s.cot_detalle, s.cot_estado, s.factura_num, s.factura_monto, s.factura_fecha";
const SQL_COMISIONES = `SELECT s.id, s.tipo, s.factura_num, s.factura_monto, s.factura_fecha, s.comision_pct, s.comision, s.comision_cobrada,
  c.nombre AS cliente, v.id AS proveedor_id, v.nombre AS proveedor, v.empresa AS proveedor_empresa
  FROM solicitudes s JOIN usuarios c ON c.id = s.usuario_id LEFT JOIN usuarios v ON v.id = s.proveedor_id WHERE s.factura_num IS NOT NULL`;
const PERFILES = /^[a-z]{1,20}$/;

/* Alta, cambios, fotos y redacción con IA de propiedades. `corredor` es null para el administrador. */
async function gestionar(req, res, m, sub, corredor, dueno) {
  let r;
  const comprobar = async (id) => {
    const p = await db.prepare("SELECT corredor_id, dueno_id, visible FROM propiedades WHERE id = ?").get(id);
    if (!p || (dueno ? p.dueno_id !== dueno.id : corredor && p.corredor_id !== corredor.id)) throw error(404, "Esa propiedad no existe.");
    if (dueno && p.visible) throw error(400, "Tu propiedad ya está publicada: pide los cambios a tu corredor.");
  };
  if (m === "GET" && sub === "/propiedades") {
    const filas = corredor ? await db.prepare(SQL_LISTA + " WHERE p.corredor_id = ? ORDER BY p.creado DESC, p.id").all(corredor.id)
      : await db.prepare(SQL_LISTA + " ORDER BY p.creado DESC, p.id").all();
    return json(res, 200, filas.map((p) => aPropiedad(p, true, true)));
  }
  if (m === "POST" && sub === "/propiedades") {
    if (corredor) await limitar(req, "alta:" + corredor.id, 40, 60);
    const p = validarPropiedad(await leerCuerpo(req), false);
    const id = "P-" + crypto.randomBytes(4).toString("hex");
    await db.prepare(`INSERT INTO propiedades (id, op, titulo, zona, corregimiento, precio, m2, rec, banos, parqueos, estado, amoblado, mascotas, fuente, url, visible, descripcion, recorrido, colaboracion, corredor_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, p.op, p.titulo, p.zona, p.corregimiento, p.precio, p.m2, p.rec, p.banos, p.parqueos, p.estado, p.amoblado, p.mascotas,
      corredor ? "Corredor" : "Propia", p.url, p.visible, p.descripcion, p.recorrido, p.colaboracion, corredor ? corredor.id : null);
    return json(res, 201, { id });
  }
  if ((r = sub.match(/^\/propiedades\/([\w-]{1,40})\/fotos$/)) && m === "POST") {
    const tipo = opcion(new URL(req.url, "http://x").searchParams.get("tipo") || "foto", TIPOS_FOTO, "El tipo de foto");
    await comprobar(r[1]);
    if (dueno && tipo !== "foto" && tipo !== "video") throw error(400, "Puedes subir fotos y videos; lo demás lo añade tu corredor.");
    if ((await db.prepare("SELECT COUNT(*) AS n FROM fotos WHERE propiedad_id = ?").get(r[1])).n >= 60) throw error(400, "Máximo 60 imágenes por propiedad.");
    let archivo;
    if (tipo === "video") {
      if (almacen.EN_NUBE || EN_VERCEL) throw error(400, "En la versión en línea los videos van por enlace: súbelo a YouTube y pega el enlace en «Recorrido 3D o video».");
      archivo = await guardarVideo(req);
    } else {
      const img = await leerImagen(req);
      archivo = await almacen.guardar(crypto.randomBytes(12).toString("hex") + img.ext, img.datos);
    }
    const info = await db.prepare("INSERT INTO fotos (propiedad_id, archivo, tipo) VALUES (?, ?, ?)").run(r[1], archivo, tipo);
    return json(res, 201, { id: Number(info.lastInsertRowid), tipo, url: almacen.url(archivo) });
  }
  if ((r = sub.match(/^\/fotos\/(\d+)$/)) && m === "DELETE") {
    const f = await db.prepare("SELECT archivo, propiedad_id FROM fotos WHERE id = ?").get(Number(r[1]));
    if (!f) throw error(404, "Esa foto no existe.");
    await comprobar(f.propiedad_id);
    await db.prepare("DELETE FROM fotos WHERE id = ?").run(Number(r[1]));
    await almacen.borrar(f.archivo);
    return json(res, 200, { ok: true });
  }
  if ((r = sub.match(/^\/redactar\/([\w-]{1,40})$/)) && m === "POST") {
    if (!ia.activa()) throw error(503, "El redactor con IA no está disponible.");
    await comprobar(r[1]);
    await limitar(req, "redactar", 30, 60);
    const c = await leerCuerpo(req);
    const p = await db.prepare("SELECT * FROM propiedades WHERE id = ?").get(r[1]);
    const fotos = (await db.prepare("SELECT archivo FROM fotos WHERE propiedad_id = ? AND tipo = 'foto' ORDER BY id LIMIT 4").all(r[1]));
    const imagenes = [];
    for (const f of fotos) { const datos = await almacen.leer(f.archivo); if (datos) imagenes.push({ datos, ext: path.extname(f.archivo.split("?")[0]).toLowerCase() }); }
    return json(res, 200, await ia.redactar(p, imagenes, texto(c.notas, 1000, false, "Las notas")));
  }
  if ((r = sub.match(/^\/propiedades\/([\w-]{1,40})$/)) && (m === "PATCH" || m === "DELETE")) {
    await comprobar(r[1]);
    if (m === "DELETE") {
      await borrarArchivos("id = ?", r[1]);
      await db.prepare("DELETE FROM propiedades WHERE id = ?").run(r[1]);
      return json(res, 200, { ok: true });
    }
    const p = validarPropiedad(await leerCuerpo(req), true), campos = Object.keys(p);
    if (!campos.length) throw error(400, "No hay cambios.");
    await db.prepare("UPDATE propiedades SET " + campos.map((k) => k + " = ?").join(", ") + " WHERE id = ?").run(...campos.map((k) => p[k]), r[1]);
    return json(res, 200, { ok: true });
  }
  throw error(404, "No existe.");
}

async function api(req, res, ruta) {
  const m = req.method;
  if (m !== "GET" && !mismoOrigen(req)) throw error(403, "Origen no permitido.");
  let r;

  /* --- cuenta --- */
  if (m === "POST" && ruta === "/api/registro") {
    await limitar(req, "registro", 10, 60);
    const c = await leerCuerpo(req);
    const nombre = texto(c.nombre, 80, true, "el nombre");
    const correo = texto(c.correo, 160, true, "el correo").toLowerCase();
    const telefono = texto(c.telefono, 30, false, "El teléfono");
    const clave = typeof c.clave === "string" ? c.clave : "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) throw error(400, "El correo no es válido.");
    if (clave.length < 8 || clave.length > 200) throw error(400, "La contraseña debe tener al menos 8 caracteres.");
    if (await db.prepare("SELECT 1 FROM usuarios WHERE correo = ?").get(correo)) throw error(409, "Ya existe una cuenta con ese correo.");
    // Registro como corredor: pide licencia y teléfono, y queda pendiente de aprobación.
    let licencia = null, empresa = null;
    if (c.corredor) {
      licencia = texto(c.corredor.licencia, 40, true, "el número de licencia");
      empresa = texto(c.corredor.empresa, 100, false, "La empresa") || null;
      if (!telefono) throw error(400, "Falta el teléfono o WhatsApp.");
    }
    // Registro como proveedor de servicios: también queda pendiente. Quien ofrece seguros debe dar su licencia.
    let prov = null;
    if (c.proveedor && !c.corredor) {
      prov = validarProveedor(c.proveedor);
      empresa = texto(c.proveedor.empresa, 100, false, "La empresa") || null;
      licencia = texto(c.proveedor.licencia, 40, false, "La licencia") || null;
      if (!telefono) throw error(400, "Falta el teléfono o WhatsApp.");
      exigirLicencia(prov.categorias, licencia);
    }
    const rol = prov ? "proveedor" : licencia ? "corredor" : "cliente";
    const { hash, sal } = hashClave(clave);
    const info = await db.prepare("INSERT INTO usuarios (nombre, correo, telefono, clave_hash, sal, rol, licencia, empresa, corredor_estado) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(nombre, correo, telefono || null, hash, sal, rol, licencia, empresa, rol === "cliente" ? null : "pendiente");
    if (prov) await db.prepare("INSERT INTO proveedores (usuario_id, categorias, especialidades, zonas, descripcion) VALUES (?, ?, ?, ?, ?)").run(Number(info.lastInsertRowid), prov.categorias, prov.especialidades, prov.zonas, prov.descripcion);
    await crearSesion(res, Number(info.lastInsertRowid));
    return json(res, 201, await datosUsuario(Number(info.lastInsertRowid)));
  }
  if (m === "POST" && ruta === "/api/entrar") {
    await limitar(req, "entrar", 10, 15);
    const c = await leerCuerpo(req);
    const correo = texto(c.correo, 160, true, "el correo").toLowerCase();
    const u = await db.prepare("SELECT * FROM usuarios WHERE correo = ?").get(correo);
    // Se calcula el hash aunque el correo no exista, para no revelar cuáles están registrados.
    const ok = u ? verificarClave(String(c.clave || ""), u.clave_hash, u.sal) : (hashClave(String(c.clave || "")), false);
    if (!ok) throw error(401, "Correo o contraseña incorrectos.");
    await crearSesion(res, u.id);
    return json(res, 200, await datosUsuario(u.id));
  }
  if (m === "POST" && ruta === "/api/salir") {
    const t = tokenDe(req);
    if (t) await db.prepare("DELETE FROM sesiones WHERE token_hash = ?").run(sha(t));
    borrarCookie(res);
    return json(res, 200, { ok: true });
  }
  if (m === "GET" && ruta === "/api/yo") return json(res, 200, await usuarioDe(req));
  if (m === "PATCH" && ruta === "/api/yo") {
    const u = await exigir(req), c = await leerCuerpo(req);
    if (c.perfil !== undefined) {
      if (c.perfil !== null && !PERFILES.test(c.perfil)) throw error(400, "El perfil no es válido.");
      await db.prepare("UPDATE usuarios SET perfil = ? WHERE id = ?").run(c.perfil, u.id);
    }
    if (c.telefono !== undefined) await db.prepare("UPDATE usuarios SET telefono = ? WHERE id = ?").run(texto(c.telefono, 30, false, "El teléfono") || null, u.id);
    return json(res, 200, await usuarioDe(req));
  }
  if (m === "DELETE" && ruta === "/api/yo") {
    const u = await exigir(req);
    if (u.rol === "admin") throw error(400, "Una cuenta de administrador no se elimina desde aquí.");
    await borrarArchivos("dueno_id = ?", u.id);   // lo que publicó como dueño se va con su cuenta
    await db.prepare("DELETE FROM propiedades WHERE dueno_id = ?").run(u.id);
    if (u.rol === "corredor") {   // sus propiedades se van con la cuenta; las de dueños vuelven a revisión con nosotros
      await db.prepare("UPDATE propiedades SET corredor_id = NULL, visible = 0 WHERE corredor_id = ? AND dueno_id IS NOT NULL").run(u.id);
      await borrarArchivos("corredor_id = ?", u.id);
      await db.prepare("DELETE FROM propiedades WHERE corredor_id = ?").run(u.id);
    }
    await db.prepare("DELETE FROM usuarios WHERE id = ?").run(u.id);   // borra en cascada sesiones, favoritos y solicitudes
    borrarCookie(res);
    return json(res, 200, { ok: true });
  }

  /* --- catálogo público --- */
  if (m === "GET" && ruta === "/api/propiedades") {
    const interno = esInterno(await usuarioDe(req));
    return json(res, 200, (await db.prepare(SQL_LISTA + " WHERE " + PUBLICADA + " ORDER BY p.creado DESC, p.id").all()).map((p) => aPropiedad(p, interno)));
  }
  if (m === "GET" && ruta === "/api/config") return json(res, 200, { ia: ia.activa(), comision_pct: COMISION_PCT });
  if ((r = ruta.match(/^\/api\/propiedades\/([\w-]{1,40})$/)) && m === "GET") {
    const u = await usuarioDe(req);
    const p = await db.prepare(SQL_LISTA + " WHERE p.id = ?").get(r[1]);
    const propia = !!u && (u.rol === "admin" || (p && p.corredor_id === u.id));
    if (!p || (!propia && (!p.visible || (p.corredor_id && p.corredor_estado !== "aprobado")))) throw error(404, "Esa propiedad no existe.");
    return json(res, 200, Object.assign(aPropiedad(p, propia || esInterno(u), propia), {
      fotos: (await db.prepare("SELECT id, archivo, tipo FROM fotos WHERE propiedad_id = ? ORDER BY id").all(r[1])).map((f) => ({ id: f.id, tipo: f.tipo, url: almacen.url(f.archivo) })),
      comentarios: (await db.prepare(`SELECT c.id, c.texto, c.creado, c.usuario_id, u.nombre FROM comentarios c JOIN usuarios u ON u.id = c.usuario_id
        WHERE c.propiedad_id = ? ORDER BY c.id DESC LIMIT 200`).all(r[1])).map((c) => ({
          id: c.id, texto: c.texto, creado: c.creado, nombre: c.nombre.split(" ")[0], mio: !!u && (u.id === c.usuario_id || u.rol === "admin")
        }))
    }));
  }

  /* --- me gusta / no me gusta --- */
  if (m === "GET" && ruta === "/api/reacciones") {
    const u = await exigir(req), mias = {};
    for (const x of await db.prepare("SELECT propiedad_id, valor FROM reacciones WHERE usuario_id = ?").all(u.id)) mias[x.propiedad_id] = x.valor;
    return json(res, 200, mias);
  }
  if ((r = ruta.match(/^\/api\/reacciones\/([\w-]{1,40})$/)) && m === "PUT") {
    const u = await exigir(req), c = await leerCuerpo(req);
    const valor = opcion(c.valor, [1, -1, 0], "La reacción");
    if (!await db.prepare("SELECT 1 FROM propiedades WHERE id = ?").get(r[1])) throw error(404, "Esa propiedad no existe.");
    if (valor === 0) await db.prepare("DELETE FROM reacciones WHERE usuario_id = ? AND propiedad_id = ?").run(u.id, r[1]);
    else await db.prepare("INSERT INTO reacciones (usuario_id, propiedad_id, valor) VALUES (?, ?, ?) ON CONFLICT(usuario_id, propiedad_id) DO UPDATE SET valor = excluded.valor").run(u.id, r[1], valor);
    const n = await db.prepare("SELECT COALESCE(SUM(valor = 1), 0) AS likes, COALESCE(SUM(valor = -1), 0) AS dislikes FROM reacciones WHERE propiedad_id = ?").get(r[1]);
    return json(res, 200, { valor, likes: n.likes, dislikes: n.dislikes });
  }

  /* --- comentarios --- */
  if ((r = ruta.match(/^\/api\/propiedades\/([\w-]{1,40})\/comentarios$/)) && m === "POST") {
    const u = await exigir(req);
    await limitar(req, "comentario:" + u.id, 15, 60);
    const c = await leerCuerpo(req);
    const t = texto(c.texto, 1000, true, "el comentario");
    if (!await db.prepare("SELECT 1 FROM propiedades p LEFT JOIN usuarios k ON k.id = p.corredor_id WHERE p.id = ? AND " + PUBLICADA).get(r[1])) throw error(404, "Esa propiedad no existe.");
    const info = await db.prepare("INSERT INTO comentarios (usuario_id, propiedad_id, texto) VALUES (?, ?, ?)").run(u.id, r[1], t);
    return json(res, 201, { id: Number(info.lastInsertRowid) });
  }
  if ((r = ruta.match(/^\/api\/comentarios\/(\d+)$/)) && m === "DELETE") {
    const u = await exigir(req);
    const c = await db.prepare("SELECT usuario_id FROM comentarios WHERE id = ?").get(Number(r[1]));
    if (!c) throw error(404, "Ese comentario no existe.");
    if (c.usuario_id !== u.id && u.rol !== "admin") throw error(403, "Solo puedes borrar tus comentarios.");
    await db.prepare("DELETE FROM comentarios WHERE id = ?").run(Number(r[1]));
    return json(res, 200, { ok: true });
  }

  /* --- favoritos --- */
  if (m === "GET" && ruta === "/api/favoritos") {
    const u = await exigir(req);
    return json(res, 200, (await db.prepare("SELECT propiedad_id FROM favoritos WHERE usuario_id = ?").all(u.id)).map((f) => f.propiedad_id));
  }
  if ((r = ruta.match(/^\/api\/favoritos\/([\w-]{1,40})$/)) && (m === "PUT" || m === "DELETE")) {
    const u = await exigir(req);
    if (m === "PUT") {
      if (!await db.prepare("SELECT 1 FROM propiedades WHERE id = ?").get(r[1])) throw error(404, "Esa propiedad no existe.");
      await db.prepare("INSERT OR IGNORE INTO favoritos (usuario_id, propiedad_id) VALUES (?, ?)").run(u.id, r[1]);
    } else await db.prepare("DELETE FROM favoritos WHERE usuario_id = ? AND propiedad_id = ?").run(u.id, r[1]);
    return json(res, 200, { ok: true });
  }

  /* --- el dueño publica su propiedad y elige corredor --- */
  if (m === "GET" && ruta === "/api/corredores") {
    return json(res, 200, await db.prepare("SELECT id, nombre, empresa, licencia FROM usuarios WHERE rol = 'corredor' AND corredor_estado = 'aprobado' ORDER BY nombre").all());
  }
  if (ruta.startsWith("/api/mis-propiedades")) {
    const u = await exigir(req);
    // null = la casa (opción por defecto); si no, un corredor aprobado.
    const corredorElegido = async (v) => {
      if (v === null || v === undefined || v === "") return null;
      if (!await db.prepare("SELECT 1 FROM usuarios WHERE id = ? AND rol = 'corredor' AND corredor_estado = 'aprobado'").get(Number(v))) throw error(400, "Ese corredor no está disponible.");
      return Number(v);
    };
    if (m === "GET" && ruta === "/api/mis-propiedades") {
      return json(res, 200, await Promise.all((await db.prepare(`SELECT p.id, p.op, p.titulo, p.zona, p.precio, p.visible, p.creado, p.corredor_id, k.nombre AS corredor, k.empresa AS corredor_empresa, k.telefono AS corredor_telefono,
        (SELECT COUNT(*) FROM fotos f WHERE f.propiedad_id = p.id) AS n_fotos
        FROM propiedades p LEFT JOIN usuarios k ON k.id = p.corredor_id WHERE p.dueno_id = ? ORDER BY p.creado DESC, p.id`).all(u.id)).map(async (p) => Object.assign(p, { visible: !!p.visible,
        // el dueño ve los montos, no quién oferta: la negociación la lleva su corredor
        ofertas: await db.prepare("SELECT monto, respuesta, contra, creado FROM solicitudes WHERE propiedad_id = ? AND tipo = 'oferta' ORDER BY id DESC LIMIT 20").all(p.id) }))));
    }
    if (m === "POST" && ruta === "/api/mis-propiedades") {
      if (u.rol !== "cliente") throw error(403, "Publica desde tu portal.");
      await limitar(req, "publicar:" + u.id, 10, 60 * 24);
      if ((await db.prepare("SELECT COUNT(*) AS n FROM propiedades WHERE dueno_id = ?").get(u.id)).n >= 20) throw error(400, "Máximo 20 propiedades por cuenta.");
      const c = await leerCuerpo(req);
      const tel = (await db.prepare("SELECT telefono FROM usuarios WHERE id = ?").get(u.id)).telefono || texto(c.telefono, 30, false, "El teléfono");
      if (!tel) throw error(400, "Indica tu teléfono para que el corredor pueda contactarte.");
      await db.prepare("UPDATE usuarios SET telefono = ? WHERE id = ?").run(tel, u.id);
      const p = validarPropiedad(Object.assign({}, c, { visible: false, colaboracion: null, url: null, recorrido: null, estado: "desconocido" }), false);
      const id = "P-" + crypto.randomBytes(4).toString("hex");
      await db.prepare(`INSERT INTO propiedades (id, op, titulo, zona, corregimiento, precio, m2, rec, banos, parqueos, estado, amoblado, mascotas, fuente, visible, descripcion, corredor_id, dueno_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Propietario', 0, ?, ?, ?)`).run(id, p.op, p.titulo, p.zona, p.corregimiento, p.precio, p.m2, p.rec, p.banos, p.parqueos, p.estado, p.amoblado, p.mascotas,
        p.descripcion, await corredorElegido(c.corredor_id), u.id);
      return json(res, 201, { id });
    }
    if ((r = ruta.match(/^\/api\/mis-propiedades\/([\w-]{1,40})\/fotos$/)) && m === "POST") {
      await limitar(req, "fotos-dueno:" + u.id, 80, 60);
      return gestionar(req, res, m, "/propiedades/" + r[1] + "/fotos", null, u);
    }
    if ((r = ruta.match(/^\/api\/mis-propiedades\/([\w-]{1,40})$/))) {
      if (!await db.prepare("SELECT 1 FROM propiedades WHERE id = ? AND dueno_id = ?").get(r[1], u.id)) throw error(404, "Esa propiedad no existe.");
      if (m === "PATCH") {   // cambiar de corredor: vuelve a revisión con el nuevo
        const c = await leerCuerpo(req);
        await db.prepare("UPDATE propiedades SET corredor_id = ?, visible = 0, colaboracion = NULL WHERE id = ?").run(await corredorElegido(c.corredor_id), r[1]);
        return json(res, 200, { ok: true });
      }
      if (m === "DELETE") {
        await borrarArchivos("id = ?", r[1]);
        await db.prepare("DELETE FROM propiedades WHERE id = ?").run(r[1]);
        return json(res, 200, { ok: true });
      }
    }
  }

  /* --- solicitudes del cliente --- */
  if (m === "POST" && ruta === "/api/solicitudes") {
    const u = await exigir(req);
    await limitar(req, "solicitud:" + u.id, 20, 60);
    const c = await leerCuerpo(req);
    const tipo = opcion(c.tipo, TIPOS, "El tipo");
    const propiedad = c.propiedad_id ? texto(c.propiedad_id, 40, false, "La propiedad") : null;
    if (propiedad && !await db.prepare("SELECT 1 FROM propiedades WHERE id = ?").get(propiedad)) throw error(404, "Esa propiedad no existe.");
    const fecha = texto(c.fecha, 20, false, "La fecha");
    if (fecha && !/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(fecha)) throw error(400, "La fecha no es válida.");
    if (tipo === "visita" && (!propiedad || !fecha)) throw error(400, "Para una visita hacen falta la propiedad y la fecha.");
    const detalle = texto(c.detalle, 1500, false, "El detalle");
    let monto = null;
    if (tipo === "oferta") {   // solo sobre inventario propio o de corredores, publicado, y nunca sobre lo que uno mismo ofrece
      const p = propiedad && await db.prepare(SQL_LISTA + " WHERE p.id = ? AND " + PUBLICADA).get(propiedad);
      if (!p || !["Propia", "Corredor", "Propietario"].includes(p.fuente)) throw error(400, "Esta propiedad no admite ofertas desde el sitio.");
      if (p.dueno_id === u.id || p.corredor_id === u.id) throw error(400, "No puedes ofertar por tu propia propiedad.");
      monto = numero(c.monto, "El monto de la oferta", 1, 1e9);
      await limitar(req, "oferta:" + u.id, 10, 60 * 24);
    }
    const info = await db.prepare("INSERT INTO solicitudes (usuario_id, tipo, propiedad_id, fecha, detalle, monto) VALUES (?, ?, ?, ?, ?, ?)").run(u.id, tipo, propiedad, fecha || null, detalle || null, monto);
    if (tipo === "oferta") await anotar(Number(info.lastInsertRowid), "comprador", "oferta", monto);
    return json(res, 201, { id: Number(info.lastInsertRowid) });
  }
  // El comprador responde a la contraoferta: la acepta, propone otro monto o retira su oferta.
  if ((r = ruta.match(/^\/api\/solicitudes\/(\d+)$/)) && m === "PATCH") {
    const u = await exigir(req), id = Number(r[1]);
    const c = await leerCuerpo(req);
    const s = await db.prepare("SELECT tipo, respuesta, contra, cot_estado FROM solicitudes WHERE id = ? AND usuario_id = ?").get(id, u.id);
    if (!s) throw error(404, "Esa solicitud no existe.");
    // El cliente acepta o rechaza la cotización que le envió el proveedor asignado.
    if (c.accion === "aceptar-cotizacion" || c.accion === "rechazar-cotizacion") {
      if (s.cot_estado !== "enviada") throw error(400, "No hay una cotización pendiente de tu respuesta.");
      await db.prepare("UPDATE solicitudes SET cot_estado = ? WHERE id = ?").run(c.accion === "aceptar-cotizacion" ? "aceptada" : "rechazada", id);
      return json(res, 200, { ok: true });
    }
    if (s.tipo !== "oferta") throw error(404, "Esa oferta no existe.");
    const accion = opcion(c.accion, ["aceptar", "contraofertar", "retirar"], "La acción");
    if (accion === "retirar") {
      if (s.respuesta && s.respuesta !== "contraoferta") throw error(400, "Esta oferta ya está cerrada.");
      await anotar(id, "comprador", "retirada");
      await db.prepare("UPDATE solicitudes SET respuesta = 'retirada', contra = NULL, estado = 'cerrada' WHERE id = ?").run(id);
    } else {
      if (s.respuesta !== "contraoferta") throw error(400, "No hay una contraoferta pendiente de tu respuesta.");
      if (accion === "aceptar") {
        await anotar(id, "comprador", "aceptada", s.contra);
        await db.prepare("UPDATE solicitudes SET monto = contra, contra = NULL, respuesta = 'aceptada', estado = 'en curso' WHERE id = ?").run(id);
      } else {
        const monto = numero(c.monto, "El monto de la oferta", 1, 1e9);
        await anotar(id, "comprador", "oferta", monto);
        await db.prepare("UPDATE solicitudes SET monto = ?, contra = NULL, respuesta = NULL, estado = 'nueva' WHERE id = ?").run(monto, id);
      }
    }
    return json(res, 200, { ok: true });
  }
  if (m === "GET" && ruta === "/api/solicitudes") {
    const u = await exigir(req);
    return json(res, 200, await db.prepare(`SELECT s.id, s.tipo, s.propiedad_id, p.titulo AS propiedad, s.fecha, s.detalle, s.estado, s.creado, s.monto, s.respuesta, s.contra, s.historial, ${COBRO},
      v.nombre AS proveedor, v.empresa AS proveedor_empresa, v.telefono AS proveedor_telefono
      FROM solicitudes s LEFT JOIN propiedades p ON p.id = s.propiedad_id LEFT JOIN usuarios v ON v.id = s.proveedor_id
      WHERE s.usuario_id = ? ORDER BY s.id DESC`).all(u.id));
  }

  /* --- proveedores de servicios --- */
  // Directorio público: solo aprobados y sin datos de contacto (el contacto se da al asignar una solicitud).
  if (m === "GET" && ruta === "/api/proveedores") {
    return json(res, 200, (await db.prepare(`SELECT u.id, u.nombre, u.empresa, u.licencia, v.categorias, v.especialidades, v.zonas, v.descripcion
      FROM proveedores v JOIN usuarios u ON u.id = v.usuario_id WHERE u.rol = 'proveedor' AND u.corredor_estado = 'aprobado' ORDER BY u.id`).all()).map(aProveedor));
  }
  if (ruta.startsWith("/api/proveedor/")) {
    if (ruta === "/api/proveedor/perfil") {
      const u = await exigirProveedor(req, false);
      if (m === "PATCH") {
        const c = await leerCuerpo(req), v = validarProveedor(c);
        const licencia = texto(c.licencia, 40, false, "La licencia") || null;
        exigirLicencia(v.categorias, licencia);
        await db.prepare("UPDATE proveedores SET categorias = ?, especialidades = ?, zonas = ?, descripcion = ? WHERE usuario_id = ?").run(v.categorias, v.especialidades, v.zonas, v.descripcion, u.id);
        await db.prepare("UPDATE usuarios SET empresa = ?, licencia = ? WHERE id = ?").run(texto(c.empresa, 100, false, "La empresa") || null, licencia, u.id);
      }
      if (m === "GET" || m === "PATCH") {
        return json(res, 200, aProveedor(await db.prepare(`SELECT u.nombre, u.empresa, u.licencia, u.telefono, u.corredor_estado AS estado, v.categorias, v.especialidades, v.zonas, v.descripcion
          FROM usuarios u JOIN proveedores v ON v.usuario_id = u.id WHERE u.id = ?`).get(u.id)));
      }
    }
    const u = await exigirProveedor(req, true);
    if (m === "GET" && ruta === "/api/proveedor/solicitudes") {
      return json(res, 200, await db.prepare(`SELECT s.id, s.tipo, s.fecha, s.detalle, s.estado, s.creado, ${COBRO}, s.comision_pct, s.comision, p.titulo AS propiedad, p.zona AS propiedad_zona, c.nombre, c.correo, c.telefono
        FROM solicitudes s JOIN usuarios c ON c.id = s.usuario_id LEFT JOIN propiedades p ON p.id = s.propiedad_id
        WHERE s.proveedor_id = ? ORDER BY CASE s.estado WHEN 'nueva' THEN 0 WHEN 'en curso' THEN 1 ELSE 2 END, s.id DESC`).all(u.id));
    }
    if ((r = ruta.match(/^\/api\/proveedor\/solicitudes\/(\d+)$/)) && m === "PATCH") {
      const c = await leerCuerpo(req), id = Number(r[1]);
      const s = await db.prepare("SELECT cot_estado, factura_num FROM solicitudes WHERE id = ? AND proveedor_id = ?").get(id, u.id);
      if (!s) throw error(404, "Esa solicitud no existe.");
      if (c.cotizacion !== undefined) {   // se puede corregir mientras el cliente no la haya aceptado
        if (s.cot_estado === "aceptada" || s.factura_num) throw error(400, "El cliente ya aceptó la cotización: no se puede cambiar.");
        const q = c.cotizacion || {};
        await db.prepare("UPDATE solicitudes SET cot_monto = ?, cot_detalle = ?, cot_estado = 'enviada', estado = 'en curso' WHERE id = ?")
          .run(numero(q.monto, "El monto de la cotización", 1, 1e8), texto(q.detalle, 1000, false, "El detalle de la cotización") || null, id);
      }
      if (c.factura !== undefined) {      // cierra el servicio y fija la comisión de la plataforma
        if (s.cot_estado !== "aceptada") throw error(400, "Primero el cliente debe aceptar la cotización.");
        if (s.factura_num) throw error(400, "Esta solicitud ya tiene una factura registrada.");
        const f = c.factura || {};
        const num = texto(f.numero, 60, true, "el número de la factura fiscal");
        const monto = numero(f.monto, "El monto facturado", 1, 1e8);
        if (await db.prepare("SELECT 1 FROM solicitudes WHERE proveedor_id = ? AND factura_num = ?").get(u.id, num)) throw error(400, "Ya registraste esa factura en otra solicitud.");
        await db.prepare("UPDATE solicitudes SET factura_num = ?, factura_monto = ?, factura_fecha = date('now'), comision_pct = ?, comision = ?, comision_cobrada = 0, estado = 'cerrada' WHERE id = ?")
          .run(num, monto, COMISION_PCT, Math.round(monto * COMISION_PCT) / 100, id);
      }
      if (c.estado !== undefined) await db.prepare("UPDATE solicitudes SET estado = ? WHERE id = ?").run(opcion(c.estado, ESTADOS_SOL, "El estado"), id);
      return json(res, 200, { ok: true });
    }
    if (m === "GET" && ruta === "/api/proveedor/comisiones") {
      return json(res, 200, await db.prepare(SQL_COMISIONES + " AND s.proveedor_id = ? ORDER BY s.factura_fecha DESC, s.id DESC").all(u.id));
    }
  }

  /* --- asistente de búsqueda con IA --- */
  if (m === "POST" && ruta === "/api/asistente") {
    if (!ia.activa()) throw error(503, "El asistente no está disponible.");
    await limitar(req, "asistente", 20, 60);
    const c = await leerCuerpo(req);
    const catalogo = await db.prepare(SQL_LISTA + " WHERE " + PUBLICADA + " ORDER BY p.id").all();
    return json(res, 200, await ia.buscar(catalogo, c.mensajes, typeof c.perfil === "string" ? c.perfil.slice(0, 60) : ""));
  }

  /* --- propiedades y fotos: administrador (todas) o corredor (las suyas) --- */
  if ((r = ruta.match(/^\/api\/(admin|corredor)\/(propiedades(?:\/.*)?|fotos\/\d+|redactar\/[\w-]{1,40})$/))) {
    const u = r[1] === "admin" ? await exigirAdmin(req) : await exigirCorredor(req, m !== "GET");
    return gestionar(req, res, m, "/" + r[2], r[1] === "admin" ? null : u);
  }

  /* --- corredor --- */
  if (ruta.startsWith("/api/corredor/")) {
    const u = await exigirCorredor(req, true);
    if (m === "GET" && ruta === "/api/corredor/solicitudes") {
      return json(res, 200, await db.prepare(`SELECT s.id, s.tipo, s.fecha, s.detalle, s.estado, s.creado, s.propiedad_id, s.monto, s.respuesta, s.contra, s.historial, ${COBRO}, s.comision, p.precio AS propiedad_precio,
        p.titulo AS propiedad, p.url AS propiedad_url, c.nombre, c.correo, c.telefono, c.perfil
        FROM solicitudes s JOIN usuarios c ON c.id = s.usuario_id JOIN propiedades p ON p.id = s.propiedad_id
        WHERE p.corredor_id = ? ORDER BY CASE s.estado WHEN 'nueva' THEN 0 WHEN 'en curso' THEN 1 ELSE 2 END, s.id DESC`).all(u.id));
    }
    if ((r = ruta.match(/^\/api\/corredor\/solicitudes\/(\d+)$/)) && m === "PATCH") {
      const c = await leerCuerpo(req), id = Number(r[1]);
      if (!await db.prepare("SELECT 1 FROM solicitudes WHERE id = ? AND propiedad_id IN (SELECT id FROM propiedades WHERE corredor_id = ?)").get(id, u.id)) throw error(404, "Esa solicitud no existe.");
      if (c.respuesta !== undefined) await responderOferta(id, c);
      else await db.prepare("UPDATE solicitudes SET estado = ? WHERE id = ?").run(opcion(c.estado, ESTADOS_SOL, "El estado"), id);
      return json(res, 200, { ok: true });
    }
    // Bolsa de colaboración: propiedades de otros corredores que comparten comisión.
    if (m === "GET" && ruta === "/api/corredor/colaboracion") {
      return json(res, 200, await Promise.all((await db.prepare(SQL_LISTA + " WHERE " + PUBLICADA + " AND p.colaboracion > 0 AND (p.corredor_id IS NULL OR p.corredor_id <> ?) ORDER BY p.creado DESC, p.id").all(u.id))
        .map(async (p) => Object.assign(aPropiedad(p, true), { corredor_correo: p.corredor_id ? ((await db.prepare("SELECT correo FROM usuarios WHERE id = ?").get(p.corredor_id)) || {}).correo || null : null }))));
    }
  }

  /* --- administrador --- */
  if (ruta.startsWith("/api/admin/")) {
    await exigirAdmin(req);
    if (m === "GET" && ruta === "/api/admin/proveedores") {
      return json(res, 200, (await db.prepare(`SELECT u.id, u.nombre, u.correo, u.telefono, u.licencia, u.empresa, u.corredor_estado AS estado, u.creado,
        v.categorias, v.especialidades, v.zonas, v.descripcion,
        (SELECT COUNT(*) FROM solicitudes s WHERE s.proveedor_id = u.id) AS asignadas,
        (SELECT COUNT(*) FROM solicitudes s WHERE s.proveedor_id = u.id AND s.estado <> 'cerrada') AS abiertas
        FROM usuarios u JOIN proveedores v ON v.usuario_id = u.id WHERE u.rol = 'proveedor' ORDER BY u.corredor_estado = 'pendiente' DESC, u.id DESC`).all()).map(aProveedor));
    }
    if ((r = ruta.match(/^\/api\/admin\/proveedores\/(\d+)$/)) && m === "PATCH") {
      const c = await leerCuerpo(req);
      const info = await db.prepare("UPDATE usuarios SET corredor_estado = ? WHERE id = ? AND rol = 'proveedor'").run(opcion(c.estado, ["pendiente", "aprobado", "rechazado"], "El estado"), Number(r[1]));
      if (!info.changes) throw error(404, "Ese proveedor no existe.");
      return json(res, 200, { ok: true });
    }
    if (m === "GET" && ruta === "/api/admin/corredores") {
      return json(res, 200, await db.prepare(`SELECT u.id, u.nombre, u.correo, u.telefono, u.licencia, u.empresa, u.corredor_estado AS estado, u.creado,
        (SELECT COUNT(*) FROM propiedades p WHERE p.corredor_id = u.id) AS propiedades
        FROM usuarios u WHERE u.rol = 'corredor' ORDER BY u.corredor_estado = 'pendiente' DESC, u.id DESC`).all());
    }
    if ((r = ruta.match(/^\/api\/admin\/corredores\/(\d+)$/)) && m === "PATCH") {
      const c = await leerCuerpo(req);
      const info = await db.prepare("UPDATE usuarios SET corredor_estado = ? WHERE id = ? AND rol = 'corredor'").run(opcion(c.estado, ["pendiente", "aprobado", "rechazado"], "El estado"), Number(r[1]));
      if (!info.changes) throw error(404, "Ese corredor no existe.");
      return json(res, 200, { ok: true });
    }
    if (m === "GET" && ruta === "/api/admin/resumen") {
      const n = async (sql) => (await db.prepare(sql).get()).n;
      return json(res, 200, {
        propiedades: await n("SELECT COUNT(*) AS n FROM propiedades WHERE visible = 1"),
        ocultas: await n("SELECT COUNT(*) AS n FROM propiedades WHERE visible = 0"),
        clientes: await n("SELECT COUNT(*) AS n FROM usuarios WHERE rol = 'cliente'"),
        corredoresPendientes: await n("SELECT COUNT(*) AS n FROM usuarios WHERE rol = 'corredor' AND corredor_estado = 'pendiente'"),
        proveedoresPendientes: await n("SELECT COUNT(*) AS n FROM usuarios WHERE rol = 'proveedor' AND corredor_estado = 'pendiente'"),
        sinAsignar: await n("SELECT COUNT(*) AS n FROM solicitudes WHERE proveedor_id IS NULL AND estado <> 'cerrada' AND tipo IN ('remodelacion', 'decoracion', 'reparacion', 'mantenimiento', 'seguro', 'avaluo', 'legal')"),
        deDuenos: await n("SELECT COUNT(*) AS n FROM propiedades WHERE dueno_id IS NOT NULL AND visible = 0 AND corredor_id IS NULL"),
        porCobrar: await n("SELECT COALESCE(SUM(comision), 0) AS n FROM solicitudes WHERE factura_num IS NOT NULL AND comision_cobrada = 0"),
        solicitudesNuevas: await n("SELECT COUNT(*) AS n FROM solicitudes WHERE estado = 'nueva'"),
        solicitudes: await n("SELECT COUNT(*) AS n FROM solicitudes"),
        favoritos: await n("SELECT COUNT(*) AS n FROM favoritos"),
        masGuardadas: await db.prepare(`SELECT p.id, p.titulo, p.zona, COUNT(*) AS veces FROM favoritos f JOIN propiedades p ON p.id = f.propiedad_id
          GROUP BY p.id ORDER BY veces DESC, p.titulo LIMIT 5`).all()
      });
    }
    if (m === "GET" && ruta === "/api/admin/usuarios") {
      return json(res, 200, await db.prepare(`SELECT u.id, u.nombre, u.correo, u.telefono, u.rol, u.perfil, u.creado,
        (SELECT COUNT(*) FROM favoritos f WHERE f.usuario_id = u.id) AS favoritos,
        (SELECT COUNT(*) FROM solicitudes s WHERE s.usuario_id = u.id) AS solicitudes
        FROM usuarios u ORDER BY u.id DESC`).all());
    }
    if (m === "GET" && ruta === "/api/admin/solicitudes") {
      return json(res, 200, await db.prepare(`SELECT s.id, s.tipo, s.fecha, s.detalle, s.estado, s.creado, s.propiedad_id, s.monto, s.respuesta, s.contra, s.historial, ${COBRO}, s.comision, p.precio AS propiedad_precio,
        p.titulo AS propiedad, p.url AS propiedad_url, u.nombre, u.correo, u.telefono, u.perfil, k.nombre AS corredor, s.proveedor_id, v.nombre AS proveedor
        FROM solicitudes s JOIN usuarios u ON u.id = s.usuario_id LEFT JOIN propiedades p ON p.id = s.propiedad_id LEFT JOIN usuarios k ON k.id = p.corredor_id
        LEFT JOIN usuarios v ON v.id = s.proveedor_id
        ORDER BY CASE s.estado WHEN 'nueva' THEN 0 WHEN 'en curso' THEN 1 ELSE 2 END, s.id DESC`).all());
    }
    if ((r = ruta.match(/^\/api\/admin\/solicitudes\/(\d+)$/)) && m === "PATCH") {
      const c = await leerCuerpo(req), id = Number(r[1]);
      const sol = await db.prepare("SELECT tipo FROM solicitudes WHERE id = ?").get(id);
      if (!sol) throw error(404, "Esa solicitud no existe.");
      if (c.respuesta !== undefined) await responderOferta(id, c);
      if (c.estado !== undefined) await db.prepare("UPDATE solicitudes SET estado = ? WHERE id = ?").run(opcion(c.estado, ESTADOS_SOL, "El estado"), id);
      if (c.comision_cobrada !== undefined) {
        if (!(await db.prepare("UPDATE solicitudes SET comision_cobrada = ? WHERE id = ? AND factura_num IS NOT NULL").run(c.comision_cobrada ? 1 : 0, id)).changes) throw error(400, "Esa solicitud no tiene factura.");
      }
      // Anular una factura mal registrada: el servicio vuelve a estar en curso y el proveedor puede registrarla de nuevo.
      if (c.anular_factura === true) {
        await db.prepare("UPDATE solicitudes SET factura_num = NULL, factura_monto = NULL, factura_fecha = NULL, comision_pct = NULL, comision = NULL, comision_cobrada = 0, estado = 'en curso' WHERE id = ?").run(id);
      }
      // Asignar a un proveedor aprobado de la categoría que corresponde (null la deja sin asignar).
      if (c.proveedor_id !== undefined) {
        let pid = null;
        if (c.proveedor_id !== null && c.proveedor_id !== "") {
          const cat = CATEGORIA_DE[sol.tipo];
          const v = await db.prepare("SELECT v.categorias FROM proveedores v JOIN usuarios u ON u.id = v.usuario_id WHERE u.id = ? AND u.rol = 'proveedor' AND u.corredor_estado = 'aprobado'").get(Number(c.proveedor_id));
          if (!cat || !v || !v.categorias.split(",").includes(cat)) throw error(400, "Ese proveedor no atiende este tipo de solicitud.");
          pid = Number(c.proveedor_id);
        }
        await db.prepare("UPDATE solicitudes SET proveedor_id = ? WHERE id = ?").run(pid, id);
      }
      return json(res, 200, { ok: true });
    }
    if (m === "GET" && ruta === "/api/admin/comisiones") {
      return json(res, 200, await db.prepare(SQL_COMISIONES + " ORDER BY s.factura_fecha DESC, s.id DESC").all());
    }
    if (m === "GET" && ruta === "/api/admin/comentarios") {
      return json(res, 200, await db.prepare(`SELECT c.id, c.texto, c.creado, u.nombre, u.correo, p.titulo AS propiedad
        FROM comentarios c JOIN usuarios u ON u.id = c.usuario_id JOIN propiedades p ON p.id = c.propiedad_id ORDER BY c.id DESC LIMIT 500`).all());
    }
  }

  throw error(404, "No existe.");
}

/* ---------- archivos del sitio ---------- */
const TIPOS_MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".webp": "image/webp", ".ico": "image/x-icon" };
// Solo se sirve lo que el navegador necesita: nada de la carpeta servidor/, la base de datos ni los scripts de Python.
const PERMITIDO = /^\/(index\.html|admin\.html|corredor\.html|proveedor\.html|css\/[\w.-]+\.css|js\/[\w.-]+\.js|img\/[\w.-]+\.(png|jpg|svg|webp)|datos\/(datos|anuncios|red-welconcept)\.js)$/;

function estatico(req, res, ruta) {
  const video = ruta.match(/^\/fotos\/([a-f0-9]{24}\.(mp4|webm))$/);
  if (video) {
    // Los videos se sirven por tramos (Range) para poder adelantar y para que funcionen en iPhone.
    const archivo = path.join(DIR_FOTOS, video[1]);
    return fs.stat(archivo, (e, st) => {
      if (e) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("No encontrado"); }
      const cab = { "Content-Type": video[2] === "mp4" ? "video/mp4" : "video/webm", "Accept-Ranges": "bytes", "Cache-Control": "public, max-age=31536000, immutable" };
      const rg = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
      let ini = 0, fin = st.size - 1, estado = 200;
      if (rg && (rg[1] || rg[2])) {
        if (rg[1]) { ini = Number(rg[1]); if (rg[2]) fin = Math.min(Number(rg[2]), fin); } else ini = Math.max(0, st.size - Number(rg[2]));
        if (ini > fin || ini >= st.size) { res.writeHead(416, { "Content-Range": "bytes */" + st.size }); return res.end(); }
        estado = 206; cab["Content-Range"] = "bytes " + ini + "-" + fin + "/" + st.size;
      }
      cab["Content-Length"] = fin - ini + 1;
      res.writeHead(estado, cab);
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(archivo, { start: ini, end: fin }).on("error", () => res.destroy()).pipe(res);
    });
  }
  const foto = ruta.match(/^\/fotos\/([a-f0-9]{24}\.(jpg|png|webp))$/);
  if (foto) {
    return fs.readFile(path.join(DIR_FOTOS, foto[1]), (e, datos) => {
      if (e) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("No encontrado"); }
      res.writeHead(200, { "Content-Type": TIPOS_MIME["." + foto[2]], "Cache-Control": "public, max-age=31536000, immutable" });
      res.end(req.method === "HEAD" ? undefined : datos);
    });
  }
  if (ruta === "/") ruta = "/index.html";
  if (ruta === "/admin") ruta = "/admin.html";
  if (ruta === "/corredor") ruta = "/corredor.html";
  if (ruta === "/proveedor") ruta = "/proveedor.html";
  if (!PERMITIDO.test(ruta)) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("No encontrado"); }
  fs.readFile(path.join(RAIZ, ruta), (e, datos) => {
    if (e) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("No encontrado"); }
    res.writeHead(200, { "Content-Type": TIPOS_MIME[path.extname(ruta)] || "application/octet-stream", "Cache-Control": PRODUCCION ? "public, max-age=300" : "no-cache" });
    res.end(req.method === "HEAD" ? undefined : datos);
  });
}

function manejar(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.public.blob.vercel-storage.com; media-src 'self' blob: https://*.public.blob.vercel-storage.com; frame-src https://my.matterport.com https://kuula.co https://www.youtube-nocookie.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (PRODUCCION) res.setHeader("Strict-Transport-Security", "max-age=31536000");

  let ruta;
  try { ruta = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { res.writeHead(400); return res.end(); }

  if (ruta.startsWith("/api/")) {
    lista.then(() => api(req, res, ruta), () => { throw error(503, "El servicio no está disponible en este momento."); }).catch((e) => {
      if (e instanceof ia.ErrorIA) e = error(e.estado, e.message);
      if (!(e instanceof ErrorHttp)) console.error(e);
      if (!res.headersSent) json(res, e.estado || 500, { error: e instanceof ErrorHttp ? e.message : "Error del servidor." });
    });
  } else if (req.method === "GET" || req.method === "HEAD") estatico(req, res, ruta);
  else { res.writeHead(405); res.end(); }
}

module.exports = manejar;
if (require.main === module) {
  http.createServer(manejar).listen(PUERTO, HOST, () => console.log(`IA Brokers Homes en http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PUERTO}  (base de datos: ${BASE.destino.replace(/^(\w+:\/\/)[^/]*/, "$1…")})`));
}
