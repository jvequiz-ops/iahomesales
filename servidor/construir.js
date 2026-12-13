"use strict";
/* Paso de publicación: copia a public/ solo lo que el navegador necesita
   (nada de servidor/, la base de datos ni los scripts). Vercel sirve esa carpeta. */
const fs = require("node:fs");
const path = require("node:path");
const raiz = path.resolve(__dirname, ".."), destino = path.join(raiz, "public");
fs.rmSync(destino, { recursive: true, force: true });
const copiar = (rel) => { const a = path.join(destino, rel); fs.mkdirSync(path.dirname(a), { recursive: true }); fs.cpSync(path.join(raiz, rel), a, { recursive: true }); };
["index.html", "robots.txt", "admin.html", "corredor.html", "proveedor.html", "css", "js", "datos/datos.js", "datos/anuncios.js", "datos/red-welconcept.js"].forEach(copiar);
if (fs.existsSync(path.join(raiz, "img"))) copiar("img");
console.log("public/ lista.");
