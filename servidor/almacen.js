"use strict";
/* Dónde se guardan fotos y videos.
   En local, en la carpeta servidor/fotos. En producción (cuando el proyecto tiene un almacén Blob conectado:
   BLOB_STORE_ID con la identidad del propio despliegue, o la clave clásica BLOB_READ_WRITE_TOKEN), en Vercel Blob,
   porque las funciones de Vercel no tienen disco que persista. En la base se guarda el nombre del archivo
   (local) o la URL completa (nube); `url()` convierte cualquiera de los dos en la dirección que usa el navegador. */
const fs = require("node:fs");
const path = require("node:path");

const TOKEN = process.env.BLOB_READ_WRITE_TOKEN || "";
const EN_NUBE = !!(TOKEN || process.env.BLOB_STORE_ID);
const credencial = () => (TOKEN ? { token: TOKEN } : {});   // sin clave, la librería usa la identidad del despliegue
const MIME = { ".jpg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".mp4": "video/mp4", ".webm": "video/webm" };
let DIR = null;

function iniciar(dir) { DIR = dir; if (!EN_NUBE) fs.mkdirSync(DIR, { recursive: true }); }
const esRemoto = (archivo) => /^https:\/\//.test(archivo);
const url = (archivo) => (esRemoto(archivo) ? archivo : "/fotos/" + archivo);
// Para SQL: la misma regla que url(), aplicada a la columna f.archivo.
const SQL_URL = "CASE WHEN f.archivo LIKE 'https://%' THEN f.archivo ELSE '/fotos/' || f.archivo END";

/* Guarda un archivo ya validado y devuelve lo que se anota en la base. */
async function guardar(nombre, datos) {
  if (!EN_NUBE) { fs.writeFileSync(path.join(DIR, nombre), datos); return nombre; }
  const { put } = require("@vercel/blob");
  const r = await put("propiedades/" + nombre, datos, Object.assign({ access: "public", contentType: MIME[path.extname(nombre)], addRandomSuffix: false }, credencial()));
  return r.url;
}

async function borrar(archivo) {
  try {
    if (esRemoto(archivo)) { if (EN_NUBE) await require("@vercel/blob").del(archivo, credencial()); }
    else fs.rmSync(path.join(DIR, archivo), { force: true });
  } catch (e) { console.error("No se pudo borrar " + archivo + ": " + e.message); }
}

/* Lee una imagen guardada (para enviarla al redactor con IA). Devuelve null si no se puede. */
async function leer(archivo) {
  try {
    if (!esRemoto(archivo)) return fs.readFileSync(path.join(DIR, archivo));
    const r = await fetch(archivo);
    return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
  } catch { return null; }
}

module.exports = { iniciar, guardar, borrar, leer, url, SQL_URL, EN_NUBE, rutaLocal: (archivo) => path.join(DIR, archivo) };
