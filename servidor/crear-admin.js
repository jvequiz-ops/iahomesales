"use strict";
/* Crea una cuenta de administrador, o convierte una existente en administrador
   y le cambia la contraseña. La contraseña se escribe en la terminal y no se muestra.

   Uso:  node servidor/crear-admin.js correo@ejemplo.com "Nombre Apellido"
   Otra base de datos:  añade  --db ruta/al/archivo.db
   Base en la nube (Turso): define antes TURSO_DATABASE_URL y TURSO_AUTH_TOKEN en la terminal.
   (Para pruebas automáticas se puede pasar la contraseña en la variable IAB_CLAVE.) */
const path = require("node:path");
const { abrir, hashClave, destinoPorDefecto } = require("./base");

const args = process.argv.slice(2);
const iDb = args.indexOf("--db");
const base = iDb !== -1 ? { destino: path.resolve(args.splice(iDb, 2)[1]) } : destinoPorDefecto();
const correo = (args[0] || "").trim().toLowerCase();
const nombre = (args[1] || "Administrador").trim();

if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
  console.error('Uso: node servidor/crear-admin.js correo@ejemplo.com "Nombre Apellido"');
  process.exit(1);
}

function pedirClave(pregunta) {
  return new Promise((resolve) => {
    const ent = process.stdin;
    process.stdout.write(pregunta);
    if (!ent.isTTY) { let t = ""; ent.on("data", (c) => (t += c)); ent.on("end", () => resolve(t.trim())); return; }
    ent.setRawMode(true); ent.resume(); ent.setEncoding("utf8");
    let clave = "";
    ent.on("data", function alTeclear(c) {
      if (c === "\r" || c === "\n") { ent.setRawMode(false); ent.pause(); ent.removeListener("data", alTeclear); process.stdout.write("\n"); resolve(clave); }
      else if (c === "\u0003") process.exit(1);
      else if (c === "\u007f" || c === "\b") clave = clave.slice(0, -1);
      else clave += c;
    });
  });
}

(async () => {
  const clave = process.env.IAB_CLAVE || await pedirClave("Contraseña nueva (mínimo 10 caracteres, no se muestra): ");
  if (clave.length < 10) { console.error("La contraseña debe tener al menos 10 caracteres."); process.exit(1); }
  const db = await abrir(base.destino, base.token);
  const { hash, sal } = hashClave(clave);
  const existe = await db.prepare("SELECT id FROM usuarios WHERE correo = ?").get(correo);
  if (existe) {
    await db.prepare("UPDATE usuarios SET rol = 'admin', clave_hash = ?, sal = ? WHERE id = ?").run(hash, sal, existe.id);
    await db.prepare("DELETE FROM sesiones WHERE usuario_id = ?").run(existe.id);
    console.log("Listo: " + correo + " ahora es administrador, con contraseña nueva.");
  } else {
    await db.prepare("INSERT INTO usuarios (nombre, correo, clave_hash, sal, rol) VALUES (?, ?, ?, ?, 'admin')").run(nombre, correo, hash, sal);
    console.log("Listo: administrador " + correo + " creado.");
  }
})().catch((e) => { console.error("No se pudo: " + e.message); process.exit(1); });
