/* ============================================================
   IA Brokers Homes — lógica del prototipo
   Tres puertas: comprar, alquilar, remodelar.
   La remodelación usa el motor de matching y los talleres de
   La Red de Welconcept (js/motor.js + datos/red-welconcept.js).
   ============================================================ */
(function () {
  "use strict";

  var D = window.IAB, RED = window.RESPALDO || {}, Motor = window.Motor;
  var ZONA_RED = "Ciudad de Panamá"; // todas las zonas del prototipo caen en esta zona de La Red
  var origen = null;                 // propiedad desde la que se abrió Remodelar

  /* ---------- utilidades ---------- */
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(t) {
    return String(t).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function usd(n) { return "$" + Math.round(n).toLocaleString("en-US"); }
  function usdc(n) { n = Number(n) || 0; return "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function pl(n, uno, varios) { return n + " " + (Number(n) === 1 ? uno : (varios || uno + "s")); }
  function wa(texto, p) {
    var tel = p && p.corredor_telefono ? String(p.corredor_telefono).replace(/\D/g, "") : "";
    return "https://wa.me/" + (tel.length >= 7 ? tel : (D.config.whatsapp || "")) + "?text=" + encodeURIComponent(texto);
  }
  function lista(t) { return t ? String(t).split(";").map(function (x) { return x.trim(); }).filter(Boolean) : []; }
  function mediana(v) {
    if (!v.length) return null;
    var s = v.slice().sort(function (a, b) { return a - b; }), m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  var ESTADOS = { desconocido: "Estado no indicado", remodelado: "Remodelado", nuevo: "A estrenar" };

  /* ---------- perfil del cliente y recomendación ---------- */
  var perfil = null;                 // perfil elegido (objeto de D.perfiles) o null
  var comparar = [];                 // ids de las propiedades en comparación (máximo 2, misma operación)
  var conServidor = false;           // true si el sitio corre con servidor/servidor.js (cuentas, favoritos, visitas)
  var usuario = null;                // cuenta con sesión iniciada, o null
  var favoritos = [];                // ids de propiedades guardadas por el usuario
  var reacciones = {};               // id de propiedad -> 1 (me gusta) o -1 (no me gusta) del usuario

  // Cabecera de la tarjeta: la foto de portada si existe; al pulsarla se abre la ficha.
  function cabezaTarjeta(p, derecha) {
    var extras = [];
    if (p.n_videos) extras.push("Video");
    if (p.n_360 || p.recorrido) extras.push("3D");
    if (p.n_despues) extras.push("Antes/después");
    return '<button type="button" class="tarjeta-foto' + (p.portada ? " con-foto" : "") + '" data-ficha="' + esc(p.id) + '" aria-label="Ver ficha de ' + esc(p.titulo) + '" style="' +
      (p.portada ? "background-image:linear-gradient(to top,rgba(0,0,0,.55),rgba(0,0,0,0) 45%),url('" + esc(p.portada) + "')" : foto(p.zona).replace("background:", "background-image:")) + '">' +
      '<span class="etiqueta">' + esc(p.zona) + (extras.length ? " · " + extras.join(" · ") : "") + "</span>" + (derecha || "") + "</button>";
  }
  var medianas = {};
  function medianaM2(op) {
    if (medianas[op] == null) {
      medianas[op] = mediana(D.propiedades.filter(function (p) { return p.op === op; })
        .map(function (p) { return p.precio / p.m2; }));
    }
    return medianas[op];
  }
  function entre01(x) { return Math.max(0, Math.min(1, x)); }

  // Puntúa de 0 a 100 qué tan bien encaja una propiedad con el perfil, con sus razones.
  function encaje(p) {
    if (!perfil) return null;
    var w = perfil.w, pts = 0, raz = [];
    if (w.rec) {
      var min = perfil.rec[0], max = perfil.rec[1];
      if (p.rec >= min && p.rec <= max) { pts += w.rec; raz.push(p.rec + " rec, lo que busca este perfil"); }
      else if (p.rec === min - 1 || p.rec === max + 1) pts += w.rec / 2;
    }
    if (w.valor) {
      var r = (p.precio / p.m2) / medianaM2(p.op);
      pts += w.valor * entre01(1.5 - r);   // r = 0.5 de la mediana o menos: todos los puntos; 1.5 o más: ninguno
      if (r <= 0.9) raz.push(Math.round((1 - r) * 100) + "% bajo la mediana por m²");
    }
    if (w.espacio) {
      pts += w.espacio * entre01(p.m2 / perfil.m2);
      if (p.m2 >= perfil.m2) raz.push(p.m2 + " m² de espacio");
    }
    if (w.parqueos && p.parqueos) {
      pts += p.parqueos >= 2 ? w.parqueos : w.parqueos / 2;
      if (p.parqueos >= 2) raz.push(p.parqueos + " parqueos");
    }
    if (w.amoblado && p.amoblado) { pts += w.amoblado; raz.push("amoblado"); }
    if (w.listo && p.estado !== "desconocido") { pts += w.listo; raz.push("listo para mudarse"); }
    return { pts: Math.round(pts), raz: raz };
  }

  // Marca como recomendadas las tres mejores de una lista ya filtrada (si llegan a 50 puntos).
  function marcarRecomendadas(items) {
    if (!perfil) return;
    items.slice().sort(function (a, b) { return b.en.pts - a.en.pts; }).slice(0, 3).forEach(function (x, i) {
      if (x.en.pts >= 50) x.puesto = i + 1;
    });
  }

  function cajaReco(x) {
    if (!x.en) return "";
    if (!x.puesto) return '<p class="encaje">Encaje con tu perfil: ' + x.en.pts + " de 100</p>";
    return '<div class="reco"><b>Recomendado para ' + esc(perfil.nombre.toLowerCase()) + " · " + x.en.pts + " de 100</b>" +
      (x.en.raz.length ? "<span>" + esc(x.en.raz.join(" · ")) + "</span>" : "") + "</div>";
  }

  function foto(z) {
    var h = 0;
    for (var i = 0; i < z.length; i++) h = (h * 31 + z.charCodeAt(i)) % 360;
    // Sin foto: tonos de materiales (piedra, arena, arcilla, oliva, nogal) en vez de colores al azar.
    var tonos = [["#8c8274", "#b9ae9d"], ["#a08c6e", "#cdbb9c"], ["#9a6f55", "#c79c80"], ["#6f7561", "#a3a88f"], ["#6b5a4a", "#9c8672"], ["#7b8587", "#aab3b3"]];
    var t = tonos[h % tonos.length];
    return "background:linear-gradient(135deg," + t[0] + "," + t[1] + ")";
  }

  function datosLinea(p) {
    var d = [p.m2 + " m²", p.rec + " rec", pl(p.banos, "baño")];
    if (p.parqueos) d.push(pl(p.parqueos, "parqueo"));
    return d.join(" · ");
  }

  function opcionesZona(op) {
    var n = {};
    D.propiedades.forEach(function (p) { if (p.op === op) n[p.zona] = (n[p.zona] || 0) + 1; });
    return '<option value="">Todas</option>' + Object.keys(n).sort(function (a, b) {
      return n[b] - n[a] || a.localeCompare(b);
    }).map(function (z) {
      return '<option value="' + esc(z) + '">' + esc(z) + " (" + n[z] + ")</option>";
    }).join("");
  }

  function resumen(sel, items, etiquetaPrecio) {
    var precios = items.map(function (x) { return x.p.precio; });
    var m2 = items.map(function (x) { return x.p.precio / x.p.m2; });
    var mp = mediana(precios), mm = mediana(m2);
    $(sel).innerHTML =
      '<div class="dato"><b>' + items.length + "</b><span>" + (items.length === 1 ? "anuncio" : "anuncios") + "</span></div>" +
      '<div class="dato"><b>' + (mp === null ? "—" : usd(mp)) + "</b><span>" + etiquetaPrecio + "</span></div>" +
      '<div class="dato"><b>' + (mm === null ? "—" : "$" + (mm < 100 ? mm.toFixed(2) : Math.round(mm).toLocaleString("en-US"))) + "</b><span>mediana por m²</span></div>";
  }

  /* ---------- costo de remodelación ---------- */
  function costoPartida(pa, m2, rec, banos) {
    return pa.base + pa.porM2 * m2 + pa.porRec * rec + pa.porBano * banos;
  }
  function costoRemodelacion(ids, m2, rec, banos) {
    return D.partidas.reduce(function (s, pa) {
      return ids.indexOf(pa.id) === -1 ? s : s + costoPartida(pa, m2, rec, banos);
    }, 0);
  }

  /* ---------- talleres de La Red, en la forma que espera el motor ---------- */
  var talleres = (RED.Talleres || []).map(function (t) {
    var hist = {};
    lista(t.historial).forEach(function (h) { var p = h.split(":"); hist[p[0].trim()] = Number(p[1]) || 0; });
    return {
      id: t.id, nombre: t.nombre, tipo: t.tipo, descripcion: t.descripcion,
      nivel: Number(t.nivel) || 1,
      suspendido: String(t.activo).toUpperCase() !== "SI", fueraDeRotacion: false,
      especialidades: lista(t.especialidades), zonas: lista(t.zonas), zonaBase: t.zona_base,
      ticketMinimo: Number(t.ticket_minimo) || 0,
      abiertas: Number(t.abiertas) || 0, limite: Number(t.limite) || 0,
      historial: hist, tasaRespuesta: Number(t.tasa_respuesta) || 0, calificacion: Number(t.calificacion) || 0
    };
  });
  var tallerPorId = {};
  talleres.forEach(function (t) { tallerPorId[t.id] = t; });
  var adyacentes = {};
  (RED.Zonas || []).forEach(function (z) { adyacentes[z.nombre] = lista(z.adyacentes); });

  /* ---------- puertas (pestañas) ---------- */
  function abrir(nombre) {
    $$(".puerta").forEach(function (s) { s.hidden = s.id !== nombre; });
    $$(".puertas button").forEach(function (b) { b.setAttribute("aria-selected", String(b.dataset.puerta === nombre)); });
    if (nombre === "publicar") cargarMias();
    window.scrollTo(0, 0);
  }

  function fuenteDe(p) {
    if (p.corredor_nombre) return "Publicado por " + esc(p.corredor_nombre) + (p.corredor_empresa ? ", " + esc(p.corredor_empresa) : "") + " · corredor con licencia " + esc(p.corredor_licencia);
    return p.url
      ? "Anuncio de " + esc(p.fuente) + ' · <a target="_blank" rel="noopener" href="' + esc(p.url) + '">ver original</a>'
      : "Propiedad de " + esc(D.config.nombre);
  }

  function pieTarjeta(p, textoBoton, msg, extra) {
    var fav = favoritos.indexOf(p.id) !== -1;
    return botonesSociales(p) + '<div class="acciones">' +
        '<a class="boton" target="_blank" rel="noopener" href="' + esc(wa(msg + (p.url ? " " + p.url : ""), p)) + '">' + textoBoton + "</a>" +
        (conServidor ? '<button class="enlace" type="button" data-visita="' + esc(p.id) + '">Agendar visita</button>' : "") +
        (admiteOferta(p) ? '<button class="enlace" type="button" data-oferta="' + esc(p.id) + '">Hacer oferta</button>' : "") +
        (extra || "") +
        (conServidor ? '<button class="enlace' + (fav ? " activo" : "") + '" type="button" data-fav="' + esc(p.id) + '" aria-pressed="' + fav + '">' + (fav ? "Guardada" : "Guardar") + "</button>" : "") +
        '<button class="enlace' + (comparar.indexOf(p.id) !== -1 ? " activo" : "") + '" type="button" data-comparar="' + esc(p.id) +
          '" aria-pressed="' + (comparar.indexOf(p.id) !== -1) + '">' + (comparar.indexOf(p.id) !== -1 ? "En comparación" : "Comparar") + "</button>" +
      "</div>" +
      '<p class="fuente">' + fuenteDe(p) + "</p>";
  }

  /* ================= COMPRAR ================= */
  function pintarComprar() {
    var f = $("#f-comprar"), z = f.zona.value, max = Number(f.max.value) || 0;
    var rec = Number(f.rec.value) || 0, conRemo = f.conRemo.checked, orden = f.orden.value;

    var items = D.propiedades.filter(function (p) { return p.op === "venta"; }).map(function (p) {
      var remo = costoRemodelacion(D.sugeridas[p.estado] || [], p.m2, p.rec, p.banos);
      return { p: p, remo: remo, total: p.precio + remo, en: encaje(p) };
    }).filter(function (x) {
      if (z && x.p.zona !== z) return false;
      if (x.p.rec < rec) return false;
      if (max && (conRemo ? x.total : x.p.precio) > max) return false;
      return true;
    }).sort(function (a, b) {
      if (orden === "rec" && perfil) return b.en.pts - a.en.pts || a.total - b.total;
      if (orden === "m2") return a.p.precio / a.p.m2 - b.p.precio / b.p.m2;
      if (orden === "precio") return a.p.precio - b.p.precio;
      return a.total - b.total;
    });

    marcarRecomendadas(items);
    resumen("#s-comprar", items, "mediana de precio");
    $("#l-comprar").innerHTML = items.length ? items.map(tarjetaCompra).join("") :
      '<p class="vacio">Ningún apartamento cumple esos filtros. Prueba subir el presupuesto o cambiar de zona.</p>';
  }

  function tarjetaCompra(x) {
    var p = x.p, nuevoM2 = D.nuevoM2[p.corregimiento], veredicto;
    if (!nuevoM2) {
      veredicto = '<p class="veredicto neutro">Sin dato publicado de precio nuevo en ' + esc(p.corregimiento) + ".</p>";
    } else {
      var nuevo = nuevoM2 * p.m2, dif = nuevo - x.total, pct = Math.round(Math.abs(dif) / nuevo * 100);
      veredicto = dif >= 0
        ? '<p class="veredicto">' + usd(dif) + " (" + pct + "%) por debajo de uno nuevo del mismo tamaño en " + esc(p.corregimiento) + " (" + usd(nuevo) + ").</p>"
        : '<p class="veredicto caro">' + usd(-dif) + " (" + pct + "%) por encima de uno nuevo del mismo tamaño en " + esc(p.corregimiento) + " (" + usd(nuevo) + ").</p>";
    }
    var filaRemo = p.estado === "desconocido"
      ? "<div><dt>Si lo remodelas <small>(cocina, closets, acabados)</small></dt><dd>" + usd(x.remo) + "</dd></div>"
      : "<div><dt>Remodelación</dt><dd>No necesita</dd></div>";
    var msg = "Hola, me interesa este apartamento en " + p.zona + " (" + usd(p.precio) + "):";
    return '<article class="tarjeta">' +
      cabezaTarjeta(p, '<span class="etiqueta">' + ESTADOS[p.estado] + "</span>") +
      '<div class="tarjeta-cuerpo">' +
        "<h2>" + esc(p.titulo) + "</h2>" +
        '<p class="datos">' + datosLinea(p) + "</p>" +
        '<p class="precio">' + usd(p.precio) + " <small>" + usd(p.precio / p.m2) + "/m²</small></p>" +
        '<dl class="cuenta">' +
          "<div><dt>Precio</dt><dd>" + usd(p.precio) + "</dd></div>" + filaRemo +
          '<div class="suma"><dt>Costo total</dt><dd>' + usd(x.total) + "</dd></div>" +
        "</dl>" + veredicto + cajaReco(x) +
        pieTarjeta(p, "Me interesa", msg,
          p.estado === "desconocido" ? '<button class="enlace" type="button" data-remodelar="' + esc(p.id) + '">Ver remodelación</button>' : "") +
      "</div></article>";
  }

  /* ================= ALQUILAR ================= */
  function afinidad(p, pref) {
    // Devuelve null si no cumple un requisito duro; si no, 0 a 100.
    if (pref.amoblado && !p.amoblado) return null;
    if (pref.mascotas && !p.mascotas) return null;
    if (pref.rec && p.rec < pref.rec) return null;
    if (pref.max && p.precio > pref.max * 1.1) return null;
    var s = 0;
    s += !pref.zona || p.zona === pref.zona ? 40 : 0;
    s += !pref.max || p.precio <= pref.max ? 35 : 15;            // hasta 10% sobre el presupuesto, penalizado
    s += !pref.rec || p.rec === pref.rec ? 25 : 15;              // más recámaras de las pedidas, algo menos afín
    return s;
  }

  function pintarAlquilar() {
    var f = $("#f-alquilar");
    var pref = { zona: f.zona.value, max: Number(f.max.value) || 0, rec: Number(f.rec.value) || 0, amoblado: f.amoblado.checked, mascotas: f.mascotas.checked };
    var hayPref = pref.zona || pref.max || pref.rec;

    var items = D.propiedades.filter(function (p) { return p.op === "alquiler"; }).map(function (p) {
      return { p: p, af: afinidad(p, pref), en: encaje(p) };
    }).filter(function (x) { return x.af !== null; })
      .sort(function (a, b) {
        // con perfil, la búsqueda y el perfil pesan lo mismo
        var ka = perfil ? a.af + a.en.pts : a.af, kb = perfil ? b.af + b.en.pts : b.af;
        return kb - ka || a.p.precio - b.p.precio;
      });

    marcarRecomendadas(items);
    resumen("#s-alquilar", items, "mediana mensual");
    $("#l-alquilar").innerHTML = items.length ? items.map(function (x) { return tarjetaAlquiler(x, hayPref, pref); }).join("") :
      '<p class="vacio">Ningún apartamento cumple esos requisitos. Prueba quitar un filtro o subir el presupuesto.</p>';
  }

  function tarjetaAlquiler(x, hayPref, pref) {
    var p = x.p, m2mes = p.precio / p.m2, prom = D.config.alquilerPromedioM2;
    var dif = Math.round((m2mes - prom) / prom * 100);
    var comp = Math.abs(dif) < 5
      ? '<p class="veredicto neutro">$' + m2mes.toFixed(2) + "/m² al mes, en línea con el promedio de la ciudad ($" + prom.toFixed(2) + ").</p>"
      : dif < 0
        ? '<p class="veredicto">$' + m2mes.toFixed(2) + "/m² al mes, " + (-dif) + "% por debajo del promedio de la ciudad ($" + prom.toFixed(2) + ").</p>"
        : '<p class="veredicto caro">$' + m2mes.toFixed(2) + "/m² al mes, " + dif + "% por encima del promedio de la ciudad ($" + prom.toFixed(2) + ").</p>";
    var extras = [];
    if (p.amoblado) extras.push("Amoblado");
    if (p.mascotas) extras.push("Menciona mascotas");
    var sobre = pref.max && p.precio > pref.max ? " · " + usd(p.precio - pref.max) + " sobre tu presupuesto" : "";
    var msg = "Hola, me interesa alquilar este apartamento en " + p.zona + " (" + usd(p.precio) + " al mes):";
    return '<article class="tarjeta">' +
      cabezaTarjeta(p, hayPref ? '<span class="etiqueta afin">' + x.af + "% afín</span>" : "") +
      '<div class="tarjeta-cuerpo">' +
        "<h2>" + esc(p.titulo) + "</h2>" +
        '<p class="datos">' + datosLinea(p) + (extras.length ? " · " + extras.join(" · ") : "") + "</p>" +
        '<p class="precio">' + usd(p.precio) + " <small>al mes" + sobre + "</small></p>" + comp + cajaReco(x) +
        pieTarjeta(p, "Quiero verlo", msg) +
      "</div></article>";
  }

  /* ================= REMODELAR ================= */
  function partidasMarcadas() {
    return $$("#r-partidas input:checked").map(function (i) { return i.value; });
  }

  function pintarRemodelar() {
    var f = $("#f-remodelar");
    var m2 = Number(f.m2.value) || 0, rec = Number(f.rec.value) || 0, banos = Number(f.banos.value) || 0;
    var ids = partidasMarcadas();

    D.partidas.forEach(function (pa) {
      $("#monto-" + pa.id).textContent = usd(costoPartida(pa, m2, rec, banos));
    });
    var total = costoRemodelacion(ids, m2, rec, banos);
    $("#r-total").textContent = usd(total);

    // agrupar las partidas elegidas por especialidad de La Red
    var grupos = {}, sinCobertura = [];
    D.partidas.forEach(function (pa) {
      if (ids.indexOf(pa.id) === -1) return;
      var c = costoPartida(pa, m2, rec, banos);
      if (!pa.especialidad) { sinCobertura.push(pa.nombre); return; }
      if (!grupos[pa.especialidad]) grupos[pa.especialidad] = { nombres: [], presupuesto: 0 };
      grupos[pa.especialidad].nombres.push(pa.nombre);
      grupos[pa.especialidad].presupuesto += c;
    });

    var html = "";
    Object.keys(grupos).forEach(function (esp) {
      var g = grupos[esp];
      var r = Motor.seleccionar(talleres, { especialidad: esp, zona: ZONA_RED, presupuesto: g.presupuesto }, adyacentes);
      html += '<div class="bloque"><h3>' + esc(esp) + "</h3>" +
        '<p class="sub">' + esc(g.nombres.join(" + ")) + " · " + usd(g.presupuesto) + " · " + r.elig + " de " + talleres.length + " talleres elegibles</p>";
      html += r.sel.length ? r.sel.map(function (s) {
        var t = tallerPorId[s.id];
        return '<div class="taller"><b>' + esc(t.nombre) + '</b><span class="puntos">' + s.total + " pts</span>" +
          "<small>Nivel " + t.nivel + " · " + (t.calificacion ? t.calificacion + " de 5" : "sin calificaciones aún") +
          " · responde " + Math.round(t.tasaRespuesta * 100) + "% · " + esc(t.descripcion || "") + "</small></div>";
      }).join("") : '<p class="sub">Ningún taller pasó los filtros para este presupuesto.</p>';
      if (r.notas.length) html += '<p class="regla">' + esc(r.notas.join(" ")) + "</p>";
      html += "</div>";
    });
    if (sinCobertura.length) {
      html += '<div class="bloque sin"><h3>Fuera de La Red por ahora</h3><p class="sub">' + esc(sinCobertura.join(", ")) +
        ". La Red de Welconcept es de mobiliario y acabados; para estas partidas hay que sumar contratistas de obra (plomería, pisos, electricidad).</p></div>";
    }
    if (!ids.length) html = '<p class="vacio">Marca al menos una partida para ver qué talleres la harían.</p>';
    $("#r-talleres").innerHTML = html;

    var nombres = D.partidas.filter(function (pa) { return ids.indexOf(pa.id) !== -1; }).map(function (pa) { return pa.nombre; });
    var msg = "Hola, quiero propuestas para remodelar" + (origen ? " un apartamento en " + origen.zona : " mi apartamento") +
      ": " + m2 + " m², " + rec + " rec, " + pl(banos, "baño") + ". Partidas: " + (nombres.join(", ") || "por definir") +
      ". Estimado: " + usd(total) + "." + (origen && origen.url ? " " + origen.url : "");
    $("#r-enviar").href = wa(msg);
    $("#r-solicitar").dataset.detalle = msg;
  }

  function remodelarDesde(id) {
    var p = D.propiedades.filter(function (x) { return x.id === id; })[0];
    if (!p) return;
    origen = p;
    var f = $("#f-remodelar");
    f.m2.value = p.m2; f.rec.value = p.rec; f.banos.value = p.banos;
    var sug = D.sugeridas[p.estado] || [];
    $$("#r-partidas input").forEach(function (i) { i.checked = sug.indexOf(i.value) !== -1; });
    var o = $("#r-origen");
    o.hidden = false;
    o.textContent = "Remodelación para: " + p.titulo + " (" + p.zona + ").";
    pintarRemodelar();
    pintarVisualRemodelacion();
    abrir("remodelar");
  }

  /* ================= PERFIL ================= */
  function pintarPerfiles() {
    $("#perfiles").innerHTML = D.perfiles.map(function (pf) {
      var on = perfil && perfil.id === pf.id;
      return '<button type="button" data-perfil="' + pf.id + '" aria-pressed="' + !!on + '">' + esc(pf.nombre) + "</button>";
    }).join("");
    $("#perfil-desc").textContent = perfil ? perfil.desc + ". Las tres mejores opciones salen marcadas." : "Elige uno para ver recomendaciones.";
  }

  function elegirPerfil(id) {
    perfil = perfil && perfil.id === id ? null : D.perfiles.filter(function (pf) { return pf.id === id; })[0] || null;
    aplicarPerfil();
    if (usuario) {
      usuario.perfil = perfil ? perfil.id : null;
      api("PATCH", "/api/yo", { perfil: usuario.perfil }).catch(function () {});
    }
  }

  function pintarRecoRemodelar() {
    var caja = $("#r-reco");
    caja.hidden = !perfil;
    if (!perfil) return;
    var nombres = D.partidas.filter(function (pa) { return perfil.partidas.indexOf(pa.id) !== -1; })
      .map(function (pa) { return pa.nombre.toLowerCase(); });
    caja.innerHTML = "<b>Sugerido para " + esc(perfil.nombre.toLowerCase()) + ": " + esc(nombres.join(", ")) + "</b>" +
      "<span>" + esc(perfil.porque) + "</span>" +
      '<button class="enlace" type="button" id="r-aplicar">Aplicar estas partidas</button>';
  }

  /* ================= COMPARAR ================= */
  function porId(id) { return D.propiedades.filter(function (x) { return x.id === id; })[0]; }

  function alternarComparar(id) {
    var p = porId(id), i = comparar.indexOf(id);
    if (!p) return;
    if (i !== -1) comparar.splice(i, 1);
    else {
      if (comparar.length && porId(comparar[0]).op !== p.op) comparar = [];   // no se mezcla venta con alquiler
      if (comparar.length === 2) comparar.shift();
      comparar.push(id);
    }
    pintarComprar();
    pintarAlquilar();
    pintarBarra();
  }

  function pintarBarra() {
    $("#barra-comparar").hidden = comparar.length === 0;
    document.body.classList.toggle("con-barra", comparar.length > 0);
    if (!comparar.length) return;
    $("#bc-texto").textContent = comparar.length === 1
      ? "1 de 2 para comparar: " + porId(comparar[0]).titulo + ". Elige otra."
      : "2 propiedades listas para comparar.";
    $("#bc-ver").disabled = comparar.length < 2;
  }

  function abrirComparador() {
    if (comparar.length < 2) return;
    var a = porId(comparar[0]), b = porId(comparar[1]), venta = a.op === "venta";
    function calc(p) {
      var remo = venta ? costoRemodelacion(D.sugeridas[p.estado] || [], p.m2, p.rec, p.banos) : 0;
      return { p: p, remo: remo, total: p.precio + remo, en: encaje(p) };
    }
    var A = calc(a), B = calc(b);
    function vsNuevo(x) {
      var n = D.nuevoM2[x.p.corregimiento];
      if (!n) return "Sin dato";
      var dif = n * x.p.m2 - x.total;
      return usd(Math.abs(dif)) + (dif >= 0 ? " por debajo" : " por encima");
    }
    // [etiqueta, valor A, valor B, texto A, texto B, gana: "min" | "max" | null]
    var filas = [
      ["Zona", null, null, a.zona, b.zona, null],
      [venta ? "Precio" : "Precio al mes", a.precio, b.precio, usd(a.precio), usd(b.precio), "min"],
      ["Metros", a.m2, b.m2, a.m2 + " m²", b.m2 + " m²", "max"],
      [venta ? "Precio por m²" : "Precio por m² al mes", a.precio / a.m2, b.precio / b.m2,
        venta ? usd(a.precio / a.m2) : "$" + (a.precio / a.m2).toFixed(2), venta ? usd(b.precio / b.m2) : "$" + (b.precio / b.m2).toFixed(2), "min"],
      ["Recámaras", a.rec, b.rec, a.rec, b.rec, "max"],
      ["Baños", a.banos, b.banos, a.banos, b.banos, "max"],
      ["Parqueos", a.parqueos, b.parqueos, a.parqueos || "No indica", b.parqueos || "No indica", a.parqueos && b.parqueos ? "max" : null]
    ];
    if (venta) {
      filas.push(["Estado", null, null, ESTADOS[a.estado], ESTADOS[b.estado], null]);
      filas.push(["Remodelación estimada", A.remo, B.remo, A.remo ? usd(A.remo) : "No necesita", B.remo ? usd(B.remo) : "No necesita", "min"]);
      filas.push(["Costo total", A.total, B.total, usd(A.total), usd(B.total), "min"]);
      filas.push(["Frente a uno nuevo", null, null, vsNuevo(A), vsNuevo(B), null]);
    } else {
      filas.push(["Amoblado", null, null, a.amoblado ? "Sí" : "No indica", b.amoblado ? "Sí" : "No indica", null]);
      filas.push(["Mascotas", null, null, a.mascotas ? "Las menciona" : "No indica", b.mascotas ? "Las menciona" : "No indica", null]);
    }
    if (perfil) filas.push(["Encaje con " + perfil.nombre.toLowerCase(), A.en.pts, B.en.pts, A.en.pts + " de 100", B.en.pts + " de 100", "max"]);

    var ganaA = 0, ganaB = 0;
    var cuerpo = filas.map(function (f) {
      var ma = false, mb = false;
      if (f[5] && f[1] != null && f[2] != null && f[1] !== f[2]) {
        ma = f[5] === "min" ? f[1] < f[2] : f[1] > f[2]; mb = !ma;
        if (ma) ganaA++; else ganaB++;
      }
      return '<tr><th scope="row">' + esc(f[0]) + "</th><td" + (ma ? ' class="mejor"' : "") + ">" + esc(f[3]) +
        "</td><td" + (mb ? ' class="mejor"' : "") + ">" + esc(f[4]) + "</td></tr>";
    }).join("");

    var veredicto;
    if (perfil && A.en.pts !== B.en.pts) {
      var G = A.en.pts > B.en.pts ? A : B, P = G === A ? B : A;
      veredicto = "Para " + perfil.nombre.toLowerCase() + " encaja mejor <b>" + esc(G.p.titulo) + "</b> (" + G.en.pts + " frente a " + P.en.pts + " de 100)" +
        (G.en.raz.length ? ": " + esc(G.en.raz.join(", ")) + "." : ".");
    } else if (perfil) {
      veredicto = "Las dos encajan igual con el perfil " + esc(perfil.nombre.toLowerCase()) + " (" + A.en.pts + " de 100). Decide por zona y por la visita.";
    } else {
      veredicto = (ganaA === ganaB ? "Quedan parejas en los datos medibles" :
        "<b>" + esc((ganaA > ganaB ? a : b).titulo) + "</b> sale mejor en " + Math.max(ganaA, ganaB) + " de " + (ganaA + ganaB) + " datos medibles") +
        ". Elige un perfil arriba para una recomendación según lo que busca el cliente.";
    }

    $("#cmp-cuerpo").innerHTML =
      '<p class="cmp-veredicto">' + veredicto + "</p>" +
      '<div class="cmp-tabla"><table><thead><tr><td></td><th scope="col">' + esc(a.titulo) + '</th><th scope="col">' + esc(b.titulo) + "</th></tr></thead><tbody>" +
      cuerpo + "</tbody></table></div>" +
      '<p class="nota">En verde, el mejor dato de cada fila.</p>' +
      '<a class="boton" target="_blank" rel="noopener" href="' + esc(wa("Hola, estoy comparando estos dos apartamentos y quiero orientación: " +
        (a.url || a.titulo) + " y " + (b.url || b.titulo))) + '">Pedir orientación al corredor</a>';
    $("#comparador").showModal();
  }

  /* ================= FICHA: GALERÍA, 360°, RECORRIDO 3D, ANTES Y DESPUÉS ================= */
  var ficha = null;                  // propiedad abierta en la ficha, con fotos y comentarios
  var gal = { modo: "foto", i: 0 };  // qué muestra el visor
  var visor360 = null;

  function fotosDe(p, tipo) { return (p.fotos || []).filter(function (f) { return f.tipo === tipo; }); }
  function paresDe(p) {
    var a = fotosDe(p, "antes"), d = fotosDe(p, "despues"), pares = [];
    for (var i = 0; i < Math.min(a.length, d.length); i++) pares.push({ antes: a[i].url, despues: d[i].url });
    return pares;
  }

  // Convierte el enlace del recorrido en la dirección que se puede incrustar.
  function incrustar(u) {
    var x, v;
    try { x = new URL(u); } catch (e) { return null; }
    if (x.protocol !== "https:") return null;
    if (x.hostname === "my.matterport.com" || x.hostname === "kuula.co") return x.href;
    if (x.hostname === "youtu.be") v = x.pathname.slice(1);
    else if (x.hostname === "www.youtube.com") v = x.searchParams.get("v") || (x.pathname.match(/\/(?:embed|shorts)\/([\w-]+)/) || [])[1];
    return v && /^[\w-]{6,20}$/.test(v) ? "https://www.youtube-nocookie.com/embed/" + v : null;
  }

  function antesDespues(par) {
    return '<div class="ad"><img class="ad-base" src="' + esc(par.despues) + '" alt="Propuesta de remodelación">' +
      '<img class="ad-arriba" src="' + esc(par.antes) + '" alt="Estado actual">' +
      '<span class="ad-linea"></span><span class="ad-rot izq">Antes</span><span class="ad-rot der">Después</span>' +
      '<input type="range" min="0" max="100" value="50" aria-label="Desliza para comparar antes y después"></div>';
  }

  /* Visor de fotos 360° (equirectangulares) en WebGL, sin librerías. */
  function crearVisor360(canvas, url) {
    var gl = canvas.getContext("webgl");
    if (!gl) return null;
    function sh(tipo, src) { var s = gl.createShader(tipo); gl.shaderSource(s, src); gl.compileShader(s); return s; }
    var prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, "attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}"));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER,
      "precision highp float;varying vec2 v;uniform sampler2D t;uniform float yaw,pitch,fov,asp;" +
      "void main(){vec3 d=normalize(vec3(v.x*asp*fov,v.y*fov,-1.));" +
      "float cp=cos(pitch),sp=sin(pitch);d=vec3(d.x,d.y*cp-d.z*sp,d.y*sp+d.z*cp);" +
      "float cy=cos(yaw),sy=sin(yaw);d=vec3(d.x*cy-d.z*sy,d.y,d.x*sy+d.z*cy);" +
      "gl_FragColor=texture2D(t,vec2(atan(d.x,-d.z)/6.2831853+.5,.5-asin(clamp(d.y,-1.,1.))/3.14159265));}"));
    gl.linkProgram(prog); gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    var U = {}; ["yaw", "pitch", "fov", "asp"].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });
    var e = { yaw: 0, pitch: 0, fov: 0.75, lista: false, vivo: true };

    function pintar() {
      if (!e.vivo || !e.lista) return;
      var w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform1f(U.yaw, e.yaw); gl.uniform1f(U.pitch, e.pitch); gl.uniform1f(U.fov, e.fov); gl.uniform1f(U.asp, w / Math.max(h, 1));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    var img = new Image();
    img.onload = function () {
      if (!e.vivo) return;
      var max = gl.getParameter(gl.MAX_TEXTURE_SIZE), fuente = img;
      if (img.width > max) {   // equipos con poca gráfica: se reduce la imagen
        fuente = document.createElement("canvas"); fuente.width = max; fuente.height = Math.round(img.height * max / img.width);
        fuente.getContext("2d").drawImage(img, 0, 0, fuente.width, fuente.height);
      }
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, fuente);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      e.lista = true; pintar();
    };
    img.src = url;

    var ult = null;
    function mover(dx, dy) {
      e.yaw -= dx; e.pitch = Math.max(-1.45, Math.min(1.45, e.pitch + dy)); pintar();
    }
    canvas.addEventListener("pointerdown", function (ev) { ult = [ev.clientX, ev.clientY]; canvas.setPointerCapture(ev.pointerId); });
    canvas.addEventListener("pointermove", function (ev) {
      if (!ult) return;
      var k = 2 * e.fov / Math.max(canvas.clientHeight, 1);
      mover((ev.clientX - ult[0]) * k, (ev.clientY - ult[1]) * k); ult = [ev.clientX, ev.clientY];
    });
    canvas.addEventListener("pointerup", function () { ult = null; });
    canvas.addEventListener("pointercancel", function () { ult = null; });
    canvas.addEventListener("wheel", function (ev) { ev.preventDefault(); e.fov = Math.max(0.3, Math.min(1.2, e.fov * (ev.deltaY > 0 ? 1.1 : 0.9))); pintar(); }, { passive: false });
    canvas.addEventListener("keydown", function (ev) {
      var d = { ArrowLeft: [-0.12, 0], ArrowRight: [0.12, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[ev.key];
      if (d) { ev.preventDefault(); mover(-d[0], d[1]); }
    });
    window.addEventListener("resize", pintar);
    return { estado: e, pintar: pintar, cerrar: function () { e.vivo = false; window.removeEventListener("resize", pintar); } };
  }

  function pintarVisor() {
    var p = ficha, fotos = fotosDe(p, "foto"), f360 = fotosDe(p, "360"), pares = paresDe(p), rec = p.recorrido && incrustar(p.recorrido);
    if (visor360) { visor360.cerrar(); visor360 = null; }
    var modos = [];
    if (fotos.length) modos.push(["foto", "Fotos (" + fotos.length + ")"]);
    var videos = fotosDe(p, "video");
    if (videos.length) modos.push(["video", "Video" + (videos.length > 1 ? "s (" + videos.length + ")" : "")]);
    if (f360.length) modos.push(["360", "Vista 360°" + (f360.length > 1 ? " (" + f360.length + ")" : "")]);
    if (rec) modos.push(["recorrido", "Recorrido 3D"]);
    if (pares.length) modos.push(["ad", "Antes y después"]);
    if (!modos.some(function (m) { return m[0] === gal.modo; })) { gal.modo = modos.length ? modos[0][0] : "nada"; gal.i = 0; }
    var lista = gal.modo === "foto" ? fotos : gal.modo === "360" ? f360 : gal.modo === "ad" ? pares : gal.modo === "video" ? videos : [];
    gal.i = lista.length ? (gal.i + lista.length) % lista.length : 0;

    var cuerpo, flechas = lista.length > 1
      ? '<button class="visor-flecha izq" type="button" data-paso="-1" aria-label="Anterior">‹</button>' +
        '<button class="visor-flecha der" type="button" data-paso="1" aria-label="Siguiente">›</button>' +
        '<span class="visor-cuenta">' + (gal.i + 1) + " de " + lista.length + "</span>" : "";
    if (gal.modo === "foto") cuerpo = '<img class="visor-img" src="' + esc(fotos[gal.i].url) + '" alt="Foto ' + (gal.i + 1) + " de " + esc(p.titulo) + '">' + flechas;
    else if (gal.modo === "360") cuerpo = '<canvas class="visor-360" tabindex="0" aria-label="Vista 360 grados. Arrastra o usa las flechas para mirar alrededor."></canvas>' +
      '<span class="visor-pista">Arrastra para mirar alrededor · rueda para acercar</span>' + flechas;
    else if (gal.modo === "video") cuerpo = '<video class="visor-video" src="' + esc(videos[gal.i].url) + '" controls playsinline preload="metadata" aria-label="Video ' + (gal.i + 1) + " de " + esc(p.titulo) + '"></video>' +
      (videos.length > 1 ? '<span class="visor-cuenta">' + (gal.i + 1) + " de " + videos.length + "</span>" : "");
    else if (gal.modo === "recorrido") cuerpo = '<iframe class="visor-marco" src="' + esc(rec) + '" title="Recorrido 3D de ' + esc(p.titulo) + '" allow="fullscreen; xr-spatial-tracking; gyroscope; accelerometer" allowfullscreen loading="lazy" referrerpolicy="strict-origin"></iframe>';
    else if (gal.modo === "ad") cuerpo = antesDespues(pares[gal.i]) + flechas;
    else cuerpo = '<div class="visor-vacio" style="' + foto(p.zona) + '"><b>' + esc(p.zona) + "</b><span>" +
      (p.url ? "Este anuncio no tiene fotos cargadas aquí. Puedes verlas en el anuncio original." : "Aún no hay fotos de esta propiedad.") + "</span></div>";

    $("#ficha-visor").innerHTML =
      (modos.length > 1 ? '<div class="visor-modos" role="group" aria-label="Qué ver">' + modos.map(function (m) {
        return '<button type="button" data-modo="' + m[0] + '" aria-pressed="' + (m[0] === gal.modo) + '">' + m[1] + "</button>";
      }).join("") + "</div>" : "") +
      '<div class="visor" id="visor">' + cuerpo +
        (gal.modo === "video" && videos.length > 1 ? '<div class="visor-pasos"><button class="enlace" type="button" data-paso="-1">Video anterior</button><button class="enlace" type="button" data-paso="1">Video siguiente</button></div>' : "") +
        (gal.modo !== "nada" && gal.modo !== "recorrido" && gal.modo !== "video" && document.fullscreenEnabled ? '<button class="visor-pantalla" type="button" data-pantalla>Pantalla completa</button>' : "") +
      "</div>" +
      (gal.modo === "foto" && fotos.length > 1 ? '<div class="miniaturas">' + fotos.map(function (f, i) {
        return '<button type="button" data-foto="' + i + '" aria-label="Foto ' + (i + 1) + '" aria-current="' + (i === gal.i) + '"><img src="' + esc(f.url) + '" alt="" loading="lazy"></button>';
      }).join("") + "</div>" : "");

    if (gal.modo === "360") {
      visor360 = crearVisor360($("#visor canvas"), f360[gal.i].url);
      if (!visor360) $("#visor").innerHTML = '<div class="visor-vacio"><span>Este navegador no puede mostrar la vista 360°.</span></div>';
    }
  }

  function botonesSociales(p) {
    if (!conServidor) return "";
    var mia = reacciones[p.id] || 0;
    return '<div class="social">' +
      '<button type="button" data-reaccion="1" data-id="' + esc(p.id) + '" aria-pressed="' + (mia === 1) + '">Me gusta · ' + (p.likes || 0) + "</button>" +
      '<button type="button" data-reaccion="-1" data-id="' + esc(p.id) + '" aria-pressed="' + (mia === -1) + '">No me gusta · ' + (p.dislikes || 0) + "</button>" +
      '<button type="button" data-ficha="' + esc(p.id) + '" data-ir="comentarios">Comentarios · ' + (p.n_comentarios || 0) + "</button></div>";
  }

  function pintarFicha() {
    var p = ficha, venta = p.op === "venta";
    var remo = venta ? costoRemodelacion(D.sugeridas[p.estado] || [], p.m2, p.rec, p.banos) : 0;
    var coms = p.comentarios || [];
    $("#ficha-titulo").textContent = p.titulo;
    $("#ficha-datos").innerHTML =
      '<div class="ficha-cols"><div>' +
        '<p class="precio">' + usd(p.precio) + " <small>" + (venta ? usd(p.precio / p.m2) + "/m²" : "al mes · $" + (p.precio / p.m2).toFixed(2) + "/m²") + "</small></p>" +
        '<p class="datos">' + esc(p.zona) + (p.corregimiento !== p.zona ? ", " + esc(p.corregimiento) : "") + " · " + datosLinea(p) +
          (venta ? " · " + ESTADOS[p.estado] : "") + (p.amoblado ? " · Amoblado" : "") + "</p>" +
        (p.descripcion ? '<p class="descripcion">' + esc(p.descripcion) + "</p>" : "") +
        (venta ? '<dl class="cuenta"><div><dt>Precio</dt><dd>' + usd(p.precio) + "</dd></div>" +
          (remo ? "<div><dt>Si lo remodelas <small>(cocina, closets, acabados)</small></dt><dd>" + usd(remo) + "</dd></div>" : "<div><dt>Remodelación</dt><dd>No necesita</dd></div>") +
          '<div class="suma"><dt>Costo total</dt><dd>' + usd(p.precio + remo) + "</dd></div></dl>" : "") +
        '<p class="fuente">' + fuenteDe(p) + "</p>" +
      "</div><div>" + botonesSociales(p) +
        '<div class="acciones">' +
          '<a class="boton" target="_blank" rel="noopener" href="' + esc(wa("Hola, me interesa este apartamento en " + p.zona + " (" + usd(p.precio) + "): " + (p.url || p.titulo), p)) + '">Me interesa</a>' +
          (conServidor ? '<button class="enlace" type="button" data-visita="' + esc(p.id) + '">Agendar visita</button>' : "") +
        (admiteOferta(p) ? '<button class="enlace" type="button" data-oferta="' + esc(p.id) + '">Hacer oferta</button>' : "") +
          (conServidor ? '<button class="enlace' + (favoritos.indexOf(p.id) !== -1 ? " activo" : "") + '" type="button" data-fav="' + esc(p.id) + '">' + (favoritos.indexOf(p.id) !== -1 ? "Guardada" : "Guardar") + "</button>" : "") +
          (venta && p.estado === "desconocido" ? '<button class="enlace" type="button" data-remodelar="' + esc(p.id) + '">Ver remodelación</button>' : "") +
        "</div></div></div>" +
      (conServidor ? '<section class="comentarios" id="ficha-comentarios"><h3>Comentarios (' + coms.length + ")</h3>" +
        '<form class="formulario" id="f-comentario"><label>Tu comentario <textarea name="texto" rows="2" maxlength="1000" required placeholder="' +
          (usuario ? "¿Qué te parece esta propiedad?" : "Inicia sesión para comentar") + '"></textarea></label>' +
          '<button class="boton" type="submit">Publicar</button></form>' +
        (coms.length ? '<ul class="lista">' + coms.map(function (c) {
          return "<li><span><b>" + esc(c.nombre) + " <small>" + esc(c.creado.slice(0, 10)) + '</small></b><span class="com-texto">' + esc(c.texto) + "</span></span>" +
            (c.mio ? '<button class="enlace" type="button" data-borrar-com="' + c.id + '">Borrar</button>' : "") + "</li>";
        }).join("") + "</ul>" : '<p class="datos">Sé la primera persona en comentar.</p>') + "</section>" : "");
  }

  function abrirFicha(id, ir) {
    var base = porId(id);
    if (!base) return;
    var carga = conServidor ? api("GET", "/api/propiedades/" + encodeURIComponent(id))
      : Promise.resolve(Object.assign({ fotos: [], comentarios: [] }, base));
    carga.then(function (p) {
      var nueva = !ficha || ficha.id !== p.id || !$("#ficha").open;
      ficha = p;
      ["likes", "dislikes", "n_comentarios"].forEach(function (k) { if (p[k] != null) base[k] = p[k]; });
      if (nueva) { gal = { modo: "foto", i: 0 }; }
      if (nueva || !$("#ficha-visor").firstChild) pintarVisor();
      pintarFicha();
      if (!$("#ficha").open) $("#ficha").showModal();
      if (ir === "comentarios") { var c = $("#ficha-comentarios"); if (c) c.scrollIntoView({ block: "start" }); }
      else if (nueva) $("#ficha").scrollTop = 0;
    }).catch(function (e) { aviso(e.message); });
  }

  function reaccionar(id, valor) {
    if (!usuario) return pedirSesion("Inicia sesión para opinar sobre las propiedades.");
    var nuevo = reacciones[id] === valor ? 0 : valor;
    api("PUT", "/api/reacciones/" + encodeURIComponent(id), { valor: nuevo }).then(function (r) {
      if (nuevo) reacciones[id] = nuevo; else delete reacciones[id];
      var base = porId(id);
      if (base) { base.likes = r.likes; base.dislikes = r.dislikes; }
      repintarListas();
      if (ficha && ficha.id === id && $("#ficha").open) { ficha.likes = r.likes; ficha.dislikes = r.dislikes; pintarFicha(); }
    }).catch(function (e) { aviso(e.message); });
  }

  function iniciarFicha() {
    document.addEventListener("click", function (e) {
      var t = e.target, b;
      if ((b = t.closest("[data-reaccion]"))) reaccionar(b.dataset.id, Number(b.dataset.reaccion));
      else if ((b = t.closest("[data-ficha]"))) abrirFicha(b.dataset.ficha, b.dataset.ir);
      else if ((b = t.closest("#ficha-visor [data-modo]"))) { gal = { modo: b.dataset.modo, i: 0 }; pintarVisor(); }
      else if ((b = t.closest("#ficha-visor [data-paso]"))) { gal.i += Number(b.dataset.paso); pintarVisor(); }
      else if ((b = t.closest("#ficha-visor [data-foto]"))) { gal.i = Number(b.dataset.foto); pintarVisor(); }
      else if (t.closest("#ficha-visor [data-pantalla]")) {
        if (document.fullscreenElement) document.exitFullscreen(); else $("#visor").requestFullscreen().catch(function () {});
      }
      else if ((b = t.closest("[data-borrar-com]"))) {
        api("DELETE", "/api/comentarios/" + b.dataset.borrarCom).then(function () { abrirFicha(ficha.id); repintarListas(); })
          .catch(function (err) { aviso(err.message); });
      }
      else if ((b = t.closest("#ficha [data-remodelar]"))) { $("#ficha").close(); remodelarDesde(b.dataset.remodelar); }
    });
    document.addEventListener("input", function (e) {
      if (!e.target.matches(".ad input")) return;
      var caja = e.target.closest(".ad"), v = Number(e.target.value);
      $(".ad-arriba", caja).style.clipPath = "inset(0 " + (100 - v) + "% 0 0)";
      $(".ad-linea", caja).style.left = v + "%";
    });
    document.addEventListener("fullscreenchange", function () { if (visor360) visor360.pintar(); });
    document.addEventListener("submit", function (e) {
      if (e.target.id !== "f-comentario") return;
      e.preventDefault();
      if (!usuario) return pedirSesion("Inicia sesión para comentar.");
      api("POST", "/api/propiedades/" + encodeURIComponent(ficha.id) + "/comentarios", { texto: e.target.texto.value })
        .then(function () { abrirFicha(ficha.id, "comentarios"); repintarListas(); })
        .catch(function (err) { aviso(err.message); });
    });
    $("#ficha").addEventListener("keydown", function (e) {
      if (e.target.matches("textarea, input, canvas") || (gal.modo !== "foto" && gal.modo !== "ad")) return;
      if (e.key === "ArrowLeft") { gal.i--; pintarVisor(); } else if (e.key === "ArrowRight") { gal.i++; pintarVisor(); }
    });
    $("#ficha").addEventListener("close", function () { if (visor360) { visor360.cerrar(); visor360 = null; } $("#ficha-visor").innerHTML = ""; });
  }

  // En Remodelar: muestra la propuesta visual (antes y después) de la propiedad elegida, si existe.
  function pintarVisualRemodelacion() {
    var caja = $("#r-visual");
    if (!origen || !conServidor) { caja.hidden = true; return; }
    api("GET", "/api/propiedades/" + encodeURIComponent(origen.id)).then(function (p) {
      var pares = paresDe(p);
      caja.hidden = false;
      caja.innerHTML = "<h3>Cómo quedaría</h3>" + (pares.length
        ? pares.map(antesDespues).join("") + '<p class="sub">Propuesta visual del diseñador. Desliza para comparar el estado actual con la remodelación.</p>'
        : '<p class="sub">Aún no hay propuesta visual para esta propiedad. Al enviar la solicitud, el diseñador prepara la imagen de cómo quedaría y aparece aquí.</p>');
    }).catch(function () { caja.hidden = true; });
  }

  /* ================= CUENTA, FAVORITOS Y VISITAS (requiere el servidor) ================= */
  function api(metodo, ruta, cuerpo) {
    return fetch(ruta, {
      method: metodo, credentials: "same-origin",
      headers: cuerpo ? { "Content-Type": "application/json" } : {},
      body: cuerpo ? JSON.stringify(cuerpo) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) {
        if (!r.ok) throw new Error((d && d.error) || "No se pudo completar la acción.");
        return d;
      });
    });
  }

  function aviso(texto) {
    var a = $("#aviso");
    a.textContent = texto; a.hidden = false;
    clearTimeout(aviso.t);
    aviso.t = setTimeout(function () { a.hidden = true; }, 4000);
  }

  function pintarCuenta() {
    var c = $("#cuenta");
    if (!$("#publicar").hidden) cargarMias();
    if (!conServidor) { c.innerHTML = ""; return; }
    c.innerHTML = usuario
      ? (usuario.rol === "admin" ? '<a class="cuenta-enlace" href="/admin">Administrar</a>' : usuario.rol === "corredor" ? '<a class="cuenta-enlace" href="/corredor">Mi portal</a>' : usuario.rol === "proveedor" ? '<a class="cuenta-enlace" href="/proveedor">Mi portal</a>' : "") +
        '<button type="button" id="abrir-micuenta">' + esc(usuario.nombre.split(" ")[0]) + "</button>"
      : '<button type="button" id="abrir-entrar">Entrar</button>';
  }

  function repintarListas() { pintarComprar(); pintarAlquilar(); }

  function pedirSesion(motivo) {
    $("#acceso-motivo").textContent = motivo || "";
    $("#acceso-error").textContent = "";
    modoAcceso("entrar");
    $("#dlg-acceso").showModal();
  }

  function modoAcceso(modo) {
    var registro = modo === "registro", f = $("#f-acceso");
    f.dataset.modo = modo;
    $("#acceso-titulo").textContent = registro ? "Crear cuenta" : "Entrar";
    $$(".solo-registro", f).forEach(function (el) { el.hidden = !registro; });
    f.nombre.required = registro;
    f.clave.autocomplete = registro ? "new-password" : "current-password";
    $("#acceso-enviar").textContent = registro ? "Crear cuenta" : "Entrar";
    $("#acceso-cambiar").textContent = registro ? "Ya tengo cuenta" : "Crear una cuenta nueva";
  }

  function alEntrar(u) {
    usuario = u;
    if (u.perfil && (!perfil || perfil.id !== u.perfil)) {
      perfil = D.perfiles.filter(function (pf) { return pf.id === u.perfil; })[0] || null;
      aplicarPerfil();
    }
    return Promise.all([api("GET", "/api/favoritos"), api("GET", "/api/reacciones")]).then(function (r) {
      favoritos = r[0]; reacciones = r[1];
      pintarCuenta(); repintarListas();
    });
  }

  function alternarFavorito(id) {
    if (!usuario) return pedirSesion("Inicia sesión para guardar propiedades.");
    var i = favoritos.indexOf(id);
    api(i === -1 ? "PUT" : "DELETE", "/api/favoritos/" + encodeURIComponent(id)).then(function () {
      if (i === -1) favoritos.push(id); else favoritos.splice(i, 1);
      repintarListas();
      if ($("#dlg-micuenta").open) abrirMiCuenta();
    }).catch(function (e) { aviso(e.message); });
  }

  // Solo se oferta sobre inventario propio, de corredores o de dueños: no sobre anuncios de otros portales.
  function admiteOferta(p) { return conServidor && ["Propia", "Corredor", "Propietario"].indexOf(p.fuente) !== -1; }
  function pctOferta() {
    var f = $("#f-oferta"), p = porId(f.dataset.id), m = Number(f.monto.value);
    $("#oferta-pct").textContent = p && m > 0 ? Math.round(m / p.precio * 100) + "% del precio publicado (" + usd(p.precio) + (p.op === "alquiler" ? " al mes" : "") + ")" : "";
  }
  function abrirOferta(id) {
    if (!usuario) return pedirSesion("Inicia sesión para hacer una oferta.");
    var p = porId(id), f = $("#f-oferta");
    if (!p) return;
    f.dataset.id = id;
    f.monto.value = "";
    $("#oferta-propiedad").textContent = p.titulo + " (" + p.zona + ") · " + usd(p.precio) + (p.op === "alquiler" ? " al mes" : "");
    $("#oferta-error").textContent = "";
    pctOferta();
    $("#dlg-oferta").showModal();
  }
  var NOMBRE_RESP = { aceptada: "Aceptada", rechazada: "Rechazada", contraoferta: "Contraoferta", retirada: "Retirada" };
  var ACCION = { oferta: "ofrece", contraoferta: "contraoferta", aceptada: "acepta", rechazada: "rechaza", retirada: "retira la oferta" };
  function rondas(s) {
    var h = [];
    try { h = JSON.parse(s.historial || "[]"); } catch (e) { h = []; }
    return h.map(function (x) {
      return esc(String(x.fecha).slice(0, 10)) + " · " + (x.quien === "comprador" ? "Comprador" : "Corredor") + " " + (ACCION[x.accion] || "") + (x.monto ? " " + usd(x.monto) : "");
    });
  }
  // Lo que el comprador puede hacer con su oferta según cómo va la negociación.
  function accionesOferta(s) {
    if (s.tipo !== "oferta" || (s.respuesta && s.respuesta !== "contraoferta")) return "";
    return '<small class="pub-acciones">' + (s.respuesta === "contraoferta"
      ? '<button class="enlace" type="button" data-of-aceptar="' + s.id + '">Aceptar ' + usd(s.contra) + "</button>" +
        '<input type="number" min="1" placeholder="Otro monto" aria-label="Nueva oferta en USD" data-of-monto="' + s.id + '">' +
        '<button class="enlace" type="button" data-of-contra="' + s.id + '">Proponer</button>' : "") +
      '<button class="enlace" type="button" data-of-retirar="' + s.id + '">Retirar oferta</button></small>';
  }
  // Cotización del proveedor: el cliente la acepta o la rechaza; al cerrar ve la factura fiscal.
  function cotizacion(s) {
    if (!s.cot_estado) return "";
    if (s.factura_num) return "<small><b>Factura fiscal " + esc(s.factura_num) + " · " + usdc(s.factura_monto) + "</b> · servicio cerrado</small>";
    return "<small><b>Cotización: " + usdc(s.cot_monto) + "</b>" + (s.cot_estado === "aceptada" ? " · aceptada" : s.cot_estado === "rechazada" ? " · rechazada" : "") +
      (s.cot_detalle ? "<br>" + esc(s.cot_detalle) : "") + "</small>" +
      (s.cot_estado === "enviada" ? '<small class="pub-acciones"><button class="enlace" type="button" data-cot-aceptar="' + s.id + '">Aceptar cotización</button>' +
        '<button class="enlace" type="button" data-cot-rechazar="' + s.id + '">Rechazar</button></small><small>Sin ITBMS. Al terminar recibes factura fiscal del proveedor.</small>' : "");
  }
  function moverOferta(id, cuerpo, hecho) {
    api("PATCH", "/api/solicitudes/" + id, cuerpo).then(function () { aviso(hecho); abrirMiCuenta(); }).catch(function (e) { aviso(e.message); });
  }
  function textoOferta(o) {
    return usd(o.monto) + (o.respuesta ? " · " + NOMBRE_RESP[o.respuesta] + (o.contra ? " de " + usd(o.contra) : "") : " · sin respuesta aún");
  }

  function abrirVisita(id) {
    if (!usuario) return pedirSesion("Inicia sesión para agendar una visita.");
    var p = porId(id), f = $("#f-visita");
    if (!p) return;
    f.dataset.id = id;
    $("#visita-propiedad").textContent = p.titulo + " (" + p.zona + ")";
    $("#visita-error").textContent = "";
    var manana = new Date(Date.now() + 86400000);
    f.fecha.min = manana.toISOString().slice(0, 10);
    if (!f.fecha.value) f.fecha.value = f.fecha.min;
    $("#dlg-visita").showModal();
  }

  var NOMBRE_TIPO = { visita: "Visita", remodelacion: "Remodelación", decoracion: "Decoración", reparacion: "Reparación", mantenimiento: "Mantenimiento", seguro: "Seguro", avaluo: "Avalúo", legal: "Trámite legal", oferta: "Oferta", consulta: "Consulta" };

  function abrirMiCuenta() {
    api("GET", "/api/solicitudes").then(function (sols) {
      var favs = favoritos.map(porId).filter(Boolean);
      $("#micuenta-cuerpo").innerHTML =
        '<p class="datos">' + esc(usuario.nombre) + " · " + esc(usuario.correo) + "</p>" +
        "<h3>Propiedades guardadas</h3>" +
        (favs.length ? '<ul class="lista">' + favs.map(function (p) {
          return "<li><span><b>" + esc(p.titulo) + "</b><small>" + esc(p.zona) + " · " + usd(p.precio) + (p.op === "alquiler" ? " al mes" : "") + "</small></span>" +
            '<button class="enlace" type="button" data-fav="' + esc(p.id) + '">Quitar</button></li>';
        }).join("") + "</ul>" : '<p class="datos">Aún no has guardado ninguna. Usa el botón Guardar de cada propiedad.</p>') +
        "<h3>Mis solicitudes</h3>" +
        (sols.length ? '<ul class="lista">' + sols.map(function (s) {
          return "<li><span><b>" + NOMBRE_TIPO[s.tipo] + (s.propiedad ? ": " + esc(s.propiedad) : "") + "</b><small>" +
            (s.fecha ? "Para el " + esc(s.fecha.replace("T", " a las ")) + " · " : "") + "Enviada el " + esc(s.creado.slice(0, 10)) + "</small>" +
            (s.tipo === "oferta" ? "<small><b>" + textoOferta(s) + "</b></small>" + (rondas(s).length > 1 ? "<small>" + rondas(s).join("<br>") + "</small>" : "") + accionesOferta(s) : "") +
            cotizacion(s) +
            (s.proveedor ? "<small>Asignada a " + esc(s.proveedor) + (s.proveedor_empresa ? " (" + esc(s.proveedor_empresa) + ")" : "") +
              (String(s.proveedor_telefono || "").replace(/\D/g, "").length >= 7 ? ' · <a target="_blank" rel="noopener" href="https://wa.me/' + String(s.proveedor_telefono).replace(/\D/g, "") + '">WhatsApp</a>' : "") + "</small>" : "") + "</span>" +
            '<span class="estado estado-' + esc(s.estado.replace(" ", "-")) + '">' + esc(s.estado) + "</span></li>";
        }).join("") + "</ul>" : '<p class="datos">Aún no has enviado solicitudes.</p>');
      if (!$("#dlg-micuenta").open) $("#dlg-micuenta").showModal();
    }).catch(function (e) { aviso(e.message); });
  }

  function aplicarPerfil() {
    var orden = $("#f-comprar").orden;
    orden.options[0].hidden = !perfil;
    orden.value = perfil ? "rec" : (orden.value === "rec" ? "total" : orden.value);
    pintarPerfiles();
    repintarListas();
    pintarRecoRemodelar();
  }

  function iniciarCuenta() {
    document.addEventListener("click", function (e) {
      var t = e.target, b;
      if (t.id === "abrir-entrar") pedirSesion("");
      else if (t.id === "abrir-micuenta") abrirMiCuenta();
      else if ((b = t.closest("[data-fav]"))) alternarFavorito(b.dataset.fav);
      else if ((b = t.closest("[data-visita]"))) abrirVisita(b.dataset.visita);
      else if ((b = t.closest("[data-oferta]"))) abrirOferta(b.dataset.oferta);
      else if ((b = t.closest("[data-of-aceptar]"))) moverOferta(b.dataset.ofAceptar, { accion: "aceptar" }, "Contraoferta aceptada. El corredor te contactará para formalizar.");
      else if ((b = t.closest("[data-cot-aceptar]"))) moverOferta(b.dataset.cotAceptar, { accion: "aceptar-cotizacion" }, "Cotización aceptada. El proveedor coordina contigo el trabajo.");
      else if ((b = t.closest("[data-cot-rechazar]"))) moverOferta(b.dataset.cotRechazar, { accion: "rechazar-cotizacion" }, "Cotización rechazada. El proveedor puede enviarte otra.");
      else if ((b = t.closest("[data-of-retirar]"))) { if (confirm("¿Retirar tu oferta?")) moverOferta(b.dataset.ofRetirar, { accion: "retirar" }, "Oferta retirada."); }
      else if ((b = t.closest("[data-of-contra]"))) {
        var nuevo = Number($('[data-of-monto="' + b.dataset.ofContra + '"]').value);
        if (!(nuevo > 0)) aviso("Escribe el monto que propones.");
        else moverOferta(b.dataset.ofContra, { accion: "contraofertar", monto: nuevo }, "Nueva oferta enviada.");
      }
      else if ((b = t.closest("[data-cerrar]"))) b.closest("dialog").close();
    });

    $("#acceso-cambiar").addEventListener("click", function () {
      modoAcceso($("#f-acceso").dataset.modo === "registro" ? "entrar" : "registro");
    });
    $("#f-acceso").addEventListener("submit", function (e) {
      e.preventDefault();
      var f = e.target, registro = f.dataset.modo === "registro";
      var datos = registro
        ? { nombre: f.nombre.value, correo: f.correo.value, telefono: f.telefono.value, clave: f.clave.value }
        : { correo: f.correo.value, clave: f.clave.value };
      api("POST", registro ? "/api/registro" : "/api/entrar", datos).then(function (u) {
        f.reset(); $("#dlg-acceso").close();
        aviso(registro ? "Cuenta creada. Bienvenido, " + u.nombre.split(" ")[0] + "." : "Hola de nuevo, " + u.nombre.split(" ")[0] + ".");
        // si eligió perfil antes de entrar y la cuenta no tiene uno, se guarda
        if (perfil && !u.perfil) { u.perfil = perfil.id; api("PATCH", "/api/yo", { perfil: perfil.id }).catch(function () {}); }
        return alEntrar(u);
      }).catch(function (err) { $("#acceso-error").textContent = err.message; });
    });

    $("#f-oferta").monto.addEventListener("input", pctOferta);
    $("#f-oferta").addEventListener("submit", function (e) {
      e.preventDefault();
      var f = e.target;
      api("POST", "/api/solicitudes", { tipo: "oferta", propiedad_id: f.dataset.id, monto: Number(f.monto.value), detalle: f.detalle.value })
        .then(function () { f.detalle.value = ""; $("#dlg-oferta").close(); aviso("Oferta enviada. Verás la respuesta en tu cuenta."); })
        .catch(function (err) { $("#oferta-error").textContent = err.message; });
    });
    $("#f-visita").addEventListener("submit", function (e) {
      e.preventDefault();
      var f = e.target;
      api("POST", "/api/solicitudes", { tipo: "visita", propiedad_id: f.dataset.id, fecha: f.fecha.value + (f.hora.value ? "T" + f.hora.value : ""), detalle: f.detalle.value })
        .then(function () { f.detalle.value = ""; $("#dlg-visita").close(); aviso("Visita solicitada. El corredor te confirmará la hora."); })
        .catch(function (err) { $("#visita-error").textContent = err.message; });
    });

    $("#r-solicitar").addEventListener("click", function (e) {
      if (!usuario) return pedirSesion("Inicia sesión para enviar la solicitud de remodelación.");
      api("POST", "/api/solicitudes", { tipo: "remodelacion", propiedad_id: origen ? origen.id : null, detalle: e.target.dataset.detalle })
        .then(function () { aviso("Solicitud de remodelación enviada al corredor."); })
        .catch(function (err) { aviso(err.message); });
    });

    $("#salir").addEventListener("click", function () {
      api("POST", "/api/salir").then(function () {
        usuario = null; favoritos = []; reacciones = {};
        $("#dlg-micuenta").close(); pintarCuenta(); repintarListas();
      });
    });
    $("#eliminar-cuenta").addEventListener("click", function () {
      if (!window.confirm("¿Eliminar tu cuenta? Se borran tus propiedades guardadas y tus solicitudes. No se puede deshacer.")) return;
      api("DELETE", "/api/yo").then(function () {
        usuario = null; favoritos = []; reacciones = {};
        $("#dlg-micuenta").close(); pintarCuenta(); repintarListas(); aviso("Tu cuenta fue eliminada.");
      }).catch(function (err) { aviso(err.message); });
    });
  }

  /* ================= SERVICIOS: reparación, mantenimiento, decoración y seguros ================= */
  var NOMBRE_CAT = { remodelacion: "Remodelación", decoracion: "Decoración", mantenimiento: "Reparación y mantenimiento", seguros: "Seguros", avaluos: "Avalúos y peritajes", legal: "Abogados y trámites" };
  var proveedores = [], filtroDir = "";

  function pintarAreas() {
    var f = $("#f-servicio");
    var areas = D.areasServicio[f.tipo.value] || [];
    f.area.innerHTML = areas.map(function (a) { return "<option>" + esc(a) + "</option>"; }).join("");
    f.area.closest("label").hidden = !areas.length;
  }
  function pintarSeguros() {
    var s = D.seguros.filter(function (x) { return x.id === $("#seg-situacion").value; })[0] || D.seguros[0];
    $("#seg-lista").innerHTML = s.coberturas.map(function (c) { return "<li><span><b>" + esc(c[0]) + "</b><small>" + esc(c[1]) + "</small></span></li>"; }).join("");
  }
  function pintarDirectorio() {
    var cats = Object.keys(NOMBRE_CAT);
    $("#dir-filtros").innerHTML = [""].concat(cats).map(function (c) {
      return '<button type="button" data-dir="' + c + '" aria-pressed="' + (c === filtroDir) + '">' + (c ? NOMBRE_CAT[c] : "Todos") + "</button>";
    }).join("");
    var lista = proveedores.filter(function (v) { return !filtroDir || v.categorias.indexOf(filtroDir) !== -1; });
    $("#dir-lista").innerHTML = lista.length ? '<ul class="lista">' + lista.map(function (v) {
      return "<li><span><b>" + esc(v.nombre) + (v.empresa ? " · " + esc(v.empresa) : "") + "</b><small>" + v.categorias.map(function (c) { return NOMBRE_CAT[c]; }).join(", ") +
        (v.licencia ? " · Lic. " + esc(v.licencia) : "") + "</small>" + (v.especialidades ? "<small>" + esc(v.especialidades) + "</small>" : "") +
        (v.zonas ? "<small>Atiende: " + esc(v.zonas) + "</small>" : "") + (v.descripcion ? '<small class="com-texto">' + esc(v.descripcion) + "</small>" : "") + "</span></li>";
    }).join("") + "</ul>" : '<p class="sub">' + (conServidor
      ? "Aún no hay proveedores verificados" + (filtroDir ? " de " + NOMBRE_CAT[filtroDir].toLowerCase() : "") + ". Tu solicitud llega igual al corredor, que busca quién la atienda."
      : "El directorio necesita el servidor en marcha.") + "</p>";
  }
  function pedirServicio(tipo, detalle, hecho, propiedad) {
    if (!conServidor) return aviso("Esta función necesita el servidor en marcha.");
    if (!usuario) return pedirSesion("Inicia sesión para enviar tu solicitud.");
    api("POST", "/api/solicitudes", { tipo: tipo, detalle: detalle, propiedad_id: propiedad || undefined }).then(function () {
      aviso("Solicitud enviada. Verás a quién se asigna en tu cuenta.");
      if (hecho) hecho();
    }).catch(function (err) { $("#servicio-error").textContent = err.message; aviso(err.message); });
  }
  function iniciarServicios() {
    var f = $("#f-servicio");
    pintarAreas();
    f.tipo.addEventListener("change", pintarAreas);
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      $("#servicio-error").textContent = "";
      pedirServicio(f.tipo.value, (f.urgente.checked ? "URGENTE · " : "") + (f.area.value ? f.area.value + " · " : "") + f.zona.value.trim() + "\n" + f.detalle.value.trim(),
        function () { f.detalle.value = ""; f.urgente.checked = false; });
    });
    $("#seg-situacion").innerHTML = D.seguros.map(function (s) { return '<option value="' + s.id + '">' + esc(s.nombre) + "</option>"; }).join("");
    $("#seg-situacion").addEventListener("change", pintarSeguros);
    pintarSeguros();
    $("#seg-cotizar").addEventListener("click", function () {
      var s = D.seguros.filter(function (x) { return x.id === $("#seg-situacion").value; })[0];
      pedirServicio("seguro", "Situación: " + s.nombre + "\nCoberturas de interés: " + s.coberturas.map(function (c) { return c[0]; }).join(", "));
    });
    $("#dir-filtros").addEventListener("click", function (e) {
      var b = e.target.closest("[data-dir]");
      if (b) { filtroDir = b.dataset.dir; pintarDirectorio(); }
    });
    pintarDirectorio();
  }

  /* ================= PUBLICAR: el dueño ofrece su propiedad y elige corredor ================= */
  var corredoresPub = [];
  function casa() { return $("#cfg-nombre").textContent || "IA Brokers Homes"; }
  function opcionesCorredor(elegido) {
    return '<option value="">' + esc(casa()) + " (recomendado)</option>" + corredoresPub.map(function (k) {
      return '<option value="' + k.id + '"' + (k.id === elegido ? " selected" : "") + ">" + esc(k.nombre) + (k.empresa ? " · " + esc(k.empresa) : "") + " · lic. " + esc(k.licencia) + "</option>";
    }).join("");
  }
  function pintarCorredoresPub() { $("#f-publicar").corredor_id.innerHTML = opcionesCorredor(null); }
  function cargarMias() {
    var caja = $("#pub-mias");
    if (!conServidor) { caja.innerHTML = '<p class="sub">Publicar necesita el servidor en marcha.</p>'; return; }
    if (!usuario) { caja.innerHTML = '<p class="sub">Inicia sesión para ver las propiedades que has enviado.</p>'; return; }
    $("#f-publicar").telefono.closest("label").hidden = !!usuario.telefono;
    api("GET", "/api/mis-propiedades").then(function (l) {
      caja.innerHTML = l.length ? '<ul class="lista">' + l.map(function (p) {
        var id = esc(p.id);
        return "<li><span><b>" + esc(p.titulo) + "</b><small>" + (p.op === "venta" ? "Venta" : "Alquiler") + " · " + esc(p.zona) + " · " + usd(p.precio) + " · " + p.n_fotos + " fotos o videos</small>" +
          '<small><label>Corredor <select data-pub-corredor="' + id + '" aria-label="Corredor de ' + esc(p.titulo) + '">' + opcionesCorredor(p.corredor_id) + "</select></label></small>" +
          (p.ofertas.length ? "<small><b>Ofertas recibidas:</b> " + p.ofertas.map(function (o) { return textoOferta(o) + " (" + esc(o.creado.slice(0, 10)) + ")"; }).join("; ") + "</small>" : "") +
          '<small class="pub-acciones">' + (p.visible ? "" : '<label class="enlace">Añadir fotos o video<input type="file" accept="image/*,video/mp4,video/webm" multiple hidden data-pub-fotos="' + id + '"></label>') +
          '<button class="enlace" type="button" data-pub-avaluo="' + id + '">Pedir avalúo</button><button class="enlace" type="button" data-pub-retirar="' + id + '">Retirar</button></small></span>' +
          '<span class="estado estado-' + (p.visible ? "cerrada" : "nueva") + '">' + (p.visible ? "publicada" : "en revisión") + "</span></li>";
      }).join("") + "</ul>" : '<p class="sub">Aún no has enviado ninguna propiedad.</p>';
    }).catch(function (e) { caja.innerHTML = '<p class="sub">' + esc(e.message) + "</p>"; });
  }
  // Reduce la foto en el navegador antes de subirla.
  function achicar(archivo) {
    if (/^video\//.test(archivo.type)) return Promise.resolve(archivo);
    return createImageBitmap(archivo).catch(function () { throw new Error("Ese archivo no es una imagen que el navegador pueda abrir."); }).then(function (bm) {
      var k = Math.min(1, 2560 / Math.max(bm.width, bm.height));
      if (k === 1 && archivo.size < 6 * 1024 * 1024 && /^image\/(jpeg|png|webp)$/.test(archivo.type)) return archivo;
      var c = document.createElement("canvas");
      c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
      c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height);
      return new Promise(function (ok) { c.toBlob(ok, "image/jpeg", 0.88); });
    });
  }
  function subirMias(id, archivos) {
    var cola = Promise.resolve(), bien = 0;
    archivos.forEach(function (a) {
      cola = cola.then(function () { return achicar(a); }).then(function (cuerpo) {
        return fetch("/api/mis-propiedades/" + encodeURIComponent(id) + "/fotos?tipo=" + (/^video\//.test(a.type) ? "video" : "foto"), {
          method: "POST", credentials: "same-origin", headers: { "Content-Type": cuerpo.type || "application/octet-stream" }, body: cuerpo
        });
      }).then(function (r) {
        if (r.ok) { bien++; return; }
        return r.json().catch(function () { return null; }).then(function (d) { throw new Error((d && d.error) || "No se pudo subir " + a.name + "."); });
      });
    });
    aviso("Subiendo " + archivos.length + (archivos.length === 1 ? " archivo…" : " archivos…"));
    cola.then(function () { aviso(bien + (bien === 1 ? " archivo subido." : " archivos subidos.")); }, function (e) { aviso(e.message); }).then(cargarMias);
  }
  function iniciarPublicar() {
    var f = $("#f-publicar");
    pintarCorredoresPub();
    $("#guia-venta").innerHTML = D.guiaVenta.map(function (g) {
      return "<li><span><b>" + esc(g.titulo) + "</b><small>" + esc(g.texto) + "</small></span>" +
        (g.accion ? '<button class="enlace" type="button" data-guia="' + g.accion + '">' + esc(g.boton) + "</button>" : "") + "</li>";
    }).join("");
    f.op.addEventListener("change", function () { $("#pub-precio").firstChild.textContent = f.op.value === "venta" ? "Precio (USD) " : "Alquiler al mes (USD) "; });
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      $("#publicar-error").textContent = "";
      if (!conServidor) return aviso("Publicar necesita el servidor en marcha.");
      if (!usuario) return pedirSesion("Inicia sesión o crea tu cuenta para publicar tu propiedad.");
      api("POST", "/api/mis-propiedades", {
        op: f.op.value, titulo: f.titulo.value, zona: f.zona.value, precio: Number(f.precio.value), m2: Number(f.m2.value), rec: Number(f.rec.value), banos: Number(f.banos.value),
        parqueos: f.parqueos.value === "" ? null : Number(f.parqueos.value), amoblado: f.amoblado.checked, mascotas: f.mascotas.checked, descripcion: f.descripcion.value,
        telefono: f.telefono.value, corredor_id: f.corredor_id.value ? Number(f.corredor_id.value) : null
      }).then(function () {
        if (f.telefono.value) usuario.telefono = f.telefono.value;
        f.reset(); pintarCorredoresPub();
        aviso("Enviada a revisión. Añade fotos en Mis propiedades.");
        cargarMias();
      }).catch(function (err) { $("#publicar-error").textContent = err.message; });
    });
    $("#guia-venta").addEventListener("click", function (e) {
      var b = e.target.closest("[data-guia]");
      if (!b) return;
      var a = b.dataset.guia;
      if (a === "servicios") abrir("servicios");
      else if (a === "form") { f.scrollIntoView({ behavior: "smooth" }); f.titulo.focus({ preventScroll: true }); }
      else pedirServicio(a, a === "avaluo" ? "Avalúo para vender o alquilar mi propiedad (pedido desde la guía de venta)." : "Ayuda legal para vender mi propiedad (pedido desde la guía de venta).");
    });
    $("#pub-mias").addEventListener("click", function (e) {
      var b;
      if ((b = e.target.closest("[data-pub-avaluo]"))) pedirServicio("avaluo", "Avalúo de mi propiedad antes de publicarla.", null, b.dataset.pubAvaluo);
      else if ((b = e.target.closest("[data-pub-retirar]"))) {
        if (!confirm("¿Retirar esta propiedad? Se borra con sus fotos.")) return;
        api("DELETE", "/api/mis-propiedades/" + encodeURIComponent(b.dataset.pubRetirar)).then(function () { aviso("Propiedad retirada."); cargarMias(); }).catch(function (err) { aviso(err.message); });
      }
    });
    $("#pub-mias").addEventListener("change", function (e) {
      var s = e.target.closest("[data-pub-corredor]"), i = e.target.closest("[data-pub-fotos]");
      if (s) {
        api("PATCH", "/api/mis-propiedades/" + encodeURIComponent(s.dataset.pubCorredor), { corredor_id: s.value ? Number(s.value) : null })
          .then(function () { aviso("Corredor cambiado. La propiedad vuelve a revisión."); cargarMias(); }).catch(function (err) { aviso(err.message); cargarMias(); });
      } else if (i && i.files.length) subirMias(i.dataset.pubFotos, Array.prototype.slice.call(i.files));
    });
  }

  /* ================= ASISTENTE DE BÚSQUEDA CON IA ================= */
  var charla = [];   // { rol: "usuario" | "asistente", texto, ids }

  function pintarCharla(pensando) {
    var caja = $("#asis-mensajes");
    caja.innerHTML = '<div class="asis-msj rol-asistente"><p>Hola. Dime qué buscas con tus palabras: zona, presupuesto, recámaras, si es para comprar o alquilar, mascotas… y te propongo opciones del catálogo.</p></div>' +
      charla.map(function (m) {
        var props = (m.ids || []).map(porId).filter(Boolean);
        return '<div class="asis-msj rol-' + m.rol + '"><p>' + esc(m.texto) + "</p>" +
          (props.length ? '<div class="asis-props">' + props.map(function (p) {
            return '<button type="button" data-ficha="' + esc(p.id) + '"><b>' + esc(p.titulo) + "</b><span>" + esc(p.zona) + " · " + usd(p.precio) + (p.op === "alquiler" ? " al mes" : "") +
              " · " + p.rec + " rec · " + p.m2 + " m²</span></button>";
          }).join("") + (props.length === 2 ? '<button type="button" class="asis-comparar" data-asis-comparar="' + esc(props[0].id + "," + props[1].id) + '">Comparar estas dos</button>' : "") + "</div>" : "") + "</div>";
      }).join("") + (pensando ? '<div class="asis-msj rol-asistente pensando"><p>Buscando en el catálogo…</p></div>' : "");
    caja.scrollTop = caja.scrollHeight;
  }

  function iniciarAsistente() {
    $("#asis-abrir").hidden = false;
    $("#asis-abrir").addEventListener("click", function () {
      var a = $("#asistente");
      a.hidden = !a.hidden;
      $("#asis-abrir").setAttribute("aria-expanded", String(!a.hidden));
      if (!a.hidden) { pintarCharla(); $("#f-asistente").texto.focus(); }
    });
    $("#asis-cerrar").addEventListener("click", function () { $("#asistente").hidden = true; $("#asis-abrir").setAttribute("aria-expanded", "false"); $("#asis-abrir").focus(); });
    $("#asistente").addEventListener("click", function (e) {
      var b = e.target.closest("[data-asis-comparar]");
      if (!b) return;
      comparar = b.dataset.asisComparar.split(",");
      repintarListas(); pintarBarra(); abrirComparador();
    });
    $("#f-asistente").addEventListener("submit", function (e) {
      e.preventDefault();
      var f = e.target, texto = f.texto.value.trim();
      if (!texto || f.dataset.ocupado) return;
      charla.push({ rol: "usuario", texto: texto });
      f.texto.value = ""; f.dataset.ocupado = "1"; f.querySelector("button").disabled = true;
      pintarCharla(true);
      api("POST", "/api/asistente", {
        mensajes: charla.map(function (m) { return { rol: m.rol, texto: m.texto }; }),
        perfil: perfil ? perfil.nombre : ""
      }).then(function (r) {
        charla.push({ rol: "asistente", texto: r.respuesta, ids: r.propiedades });
      }).catch(function (err) {
        charla.pop();              // la pregunta no se respondió: vuelve al cuadro para reintentar
        f.texto.value = texto;
        aviso(err.message);
      }).then(function () {
        delete f.dataset.ocupado; f.querySelector("button").disabled = false;
        pintarCharla(); f.texto.focus();
      });
    });
  }

  // Carga propiedades y sesión del servidor. Si no hay servidor, el sitio sigue con datos/anuncios.js.
  function conectar() {
    if (location.protocol === "file:") return Promise.resolve();
    return api("GET", "/api/propiedades").then(function (props) {
      conServidor = true;
      D.propiedades = props;
      medianas = {};
      $("#r-solicitar").hidden = false;
      api("GET", "/api/config").then(function (c) { if (c.ia) iniciarAsistente(); }).catch(function () {});
      api("GET", "/api/proveedores").then(function (l) { proveedores = l; pintarDirectorio(); }).catch(function () {});
      api("GET", "/api/corredores").then(function (l) { corredoresPub = l; pintarCorredoresPub(); }).catch(function () {});
      return api("GET", "/api/yo");
    }).then(function (u) {
      if (u) return alEntrar(u);
    }).catch(function () { /* sin servidor: modo estático */ });
  }

  /* ---------- arranque ---------- */
  function iniciar() {
    iniciarCuenta();
    iniciarFicha();
    iniciarServicios();
    iniciarPublicar();
    pintarCuenta();
    pintarPerfiles();
    $("#perfiles").addEventListener("click", function (e) {
      var b = e.target.closest("[data-perfil]");
      if (b) elegirPerfil(b.dataset.perfil);
    });
    document.addEventListener("click", function (e) {
      var b = e.target.closest("[data-comparar]");
      if (b) alternarComparar(b.dataset.comparar);
      if (e.target.id === "r-aplicar" && perfil) {
        $$("#r-partidas input").forEach(function (i) { i.checked = perfil.partidas.indexOf(i.value) !== -1; });
        pintarRemodelar();
      }
    });
    $("#bc-ver").addEventListener("click", abrirComparador);
    $("#bc-limpiar").addEventListener("click", function () { comparar = []; pintarComprar(); pintarAlquilar(); pintarBarra(); });
    $("#cmp-cerrar").addEventListener("click", function () { $("#comparador").close(); });

    $("#cfg-nombre").textContent = D.config.nombre;
    $("#cfg-lema").textContent = D.config.lema;
    if (D.captura) $("#cfg-captura").textContent = D.captura;

    $("#f-comprar").zona.innerHTML = opcionesZona("venta");
    $("#f-alquilar").zona.innerHTML = opcionesZona("alquiler");

    $("#r-partidas").innerHTML = D.partidas.map(function (pa) {
      var marcada = ["cocina", "closets", "acabados"].indexOf(pa.id) !== -1;
      return '<label class="partida"><span><input type="checkbox" value="' + pa.id + '"' + (marcada ? " checked" : "") + "> " +
        esc(pa.nombre) + '</span><span class="monto" id="monto-' + pa.id + '"></span></label>';
    }).join("");

    $$(".puertas button").forEach(function (b) {
      b.addEventListener("click", function () { abrir(b.dataset.puerta); });
    });
    $("#f-comprar").addEventListener("input", pintarComprar);
    $("#f-alquilar").addEventListener("input", pintarAlquilar);
    $("#f-remodelar").addEventListener("input", pintarRemodelar);
    ["#f-comprar", "#f-alquilar", "#f-remodelar"].forEach(function (s) {
      $(s).addEventListener("submit", function (e) { e.preventDefault(); });
    });
    $("#l-comprar").addEventListener("click", function (e) {
      var b = e.target.closest("[data-remodelar]");
      if (b) remodelarDesde(b.dataset.remodelar);
    });

    pintarComprar();
    pintarAlquilar();
    pintarRemodelar();
  }

  conectar().then(iniciar);
})();
