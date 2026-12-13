/* ============================================================
   IA Brokers Homes — portal de administración y portal del corredor
   La misma lógica sirve a las dos páginas (<body data-modo>):
   el administrador trabaja contra /api/admin/* y ve todo; el
   corredor contra /api/corredor/* y solo ve lo suyo. Los permisos
   los decide el servidor, no esta página.
   ============================================================ */
(function () {
  "use strict";

  var D = window.IAB, RED = window.RESPALDO || {};
  var propiedades = [];
  var CORREDOR = document.body.dataset.modo === "corredor";
  var BASE = CORREDOR ? "/api/corredor" : "/api/admin";
  var conIA = false;

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(t) {
    return String(t == null ? "" : t).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function usd(n) { return "$" + Math.round(n).toLocaleString("en-US"); }
  function usdc(n) { n = Number(n) || 0; return "$" + n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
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
  function tabla(sel, cabeza, filas, vacio) {
    $(sel).innerHTML = filas.length
      ? "<thead><tr>" + cabeza.map(function (c) { return c.charAt(0) === "#" ? '<th class="num">' + c.slice(1) + "</th>" : "<th>" + c + "</th>"; }).join("") + "</tr></thead><tbody>" + filas.join("") + "</tbody>"
      : '<tbody><tr><td class="sin-filas">' + vacio + "</td></tr></tbody>";
  }
  function nombrePerfil(id) {
    var pf = (D.perfiles || []).filter(function (x) { return x.id === id; })[0];
    return pf ? pf.nombre : "Sin perfil";
  }

  var NOMBRE_TIPO = { visita: "Visita", remodelacion: "Remodelación", decoracion: "Decoración", reparacion: "Reparación", mantenimiento: "Mantenimiento", seguro: "Seguro", avaluo: "Avalúo", legal: "Trámite legal", oferta: "Oferta", consulta: "Consulta" };
  var RESPUESTAS = { aceptada: "Aceptada", rechazada: "Rechazada", contraoferta: "Contraoferta" };
  var ACCION = { oferta: "ofrece", contraoferta: "contraoferta", aceptada: "acepta", rechazada: "rechaza", retirada: "retira la oferta" };
  function rondas(s) {
    var h = [];
    try { h = JSON.parse(s.historial || "[]"); } catch (e) { h = []; }
    return h.map(function (x) {
      return esc(String(x.fecha).slice(0, 10)) + " · " + (x.quien === "comprador" ? "Comprador" : "Corredor") + " " + (ACCION[x.accion] || "") + (x.monto ? " " + usd(x.monto) : "");
    });
  }

  var CATEGORIA_DE = { remodelacion: "remodelacion", decoracion: "decoracion", reparacion: "mantenimiento", mantenimiento: "mantenimiento", seguro: "seguros", avaluo: "avaluos", legal: "legal" };
  var NOMBRE_CAT = { remodelacion: "Remodelación", decoracion: "Decoración", mantenimiento: "Reparación y mantenimiento", seguros: "Seguros", avaluos: "Avalúos y peritajes", legal: "Abogados y trámites" };
  var ESTADOS_SOL = ["nueva", "en curso", "cerrada"];
  var MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  function nombreMes(ym) { return MESES[Number(ym.slice(5, 7)) - 1] + " " + ym.slice(0, 4); }
  var NOMBRE_COT = { enviada: "esperando al cliente", aceptada: "aceptada por el cliente", rechazada: "rechazada por el cliente" };
  function cobro(s) {
    return (s.cot_estado ? "<small><b>Cotización " + usdc(s.cot_monto) + "</b> · " + NOMBRE_COT[s.cot_estado] + "</small>" : "") +
      (s.factura_num ? "<small><b>Factura " + esc(s.factura_num) + " · " + usdc(s.factura_monto) + "</b> · comisión " + usdc(s.comision) + "</small>" : "");
  }

  /* ---------- Comisiones (solo administrador) ---------- */
  var comisiones = [];
  function cargarComisiones() {
    return api("GET", "/api/admin/comisiones").then(function (lista) {
      comisiones = lista;
      var meses = [], provs = {}, selM = $("#cx-mes"), selP = $("#cx-prov"), m0 = selM.value, p0 = selP.value;
      lista.forEach(function (x) { var ym = x.factura_fecha.slice(0, 7); if (meses.indexOf(ym) === -1) meses.push(ym); provs[x.proveedor_id] = x.proveedor || "Proveedor eliminado"; });
      selM.innerHTML = '<option value="">Todos</option>' + meses.map(function (ym) { return '<option value="' + ym + '">' + nombreMes(ym) + "</option>"; }).join("");
      selP.innerHTML = '<option value="">Todos</option>' + Object.keys(provs).map(function (id) { return '<option value="' + id + '">' + esc(provs[id]) + "</option>"; }).join("");
      selM.value = m0; selP.value = p0;
      pintarComisiones();
    });
  }
  function pintarComisiones() {
    var ym = $("#cx-mes").value, pv = $("#cx-prov").value, fact = 0, com = 0, pend = 0;
    var lista = comisiones.filter(function (x) { return (!ym || x.factura_fecha.slice(0, 7) === ym) && (!pv || String(x.proveedor_id) === pv); });
    lista.forEach(function (x) { fact += x.factura_monto; com += x.comision; if (!x.comision_cobrada) pend += x.comision; });
    $("#cx-datos").innerHTML = [[usdc(fact), "facturado por proveedores"], [usdc(com), "comisión de la plataforma"], [usdc(pend), "comisión por cobrar"]].map(function (d) {
      return '<div class="dato"><b>' + d[0] + "</b><span>" + d[1] + "</span></div>";
    }).join("");
    tabla("#t-comisiones", ["Fecha", "Proveedor", "Servicio", "Factura fiscal", "#Facturado", "#Comisión", "Cobrada", "Acciones"], lista.map(function (x) {
      return "<tr><td>" + esc(x.factura_fecha) + "</td><td>" + esc(x.proveedor || "—") + (x.proveedor_empresa ? "<small>" + esc(x.proveedor_empresa) + "</small>" : "") + "</td>" +
        "<td>" + NOMBRE_TIPO[x.tipo] + "<small>" + esc(x.cliente) + "</small></td><td>" + esc(x.factura_num) + '</td><td class="num">' + usdc(x.factura_monto) + '</td><td class="num">' + usdc(x.comision) + "<small>" + x.comision_pct + "%</small></td>" +
        '<td><label class="check"><input type="checkbox" data-cobrada="' + x.id + '"' + (x.comision_cobrada ? " checked" : "") + "> " + (x.comision_cobrada ? "Sí" : "No") + "</label></td>" +
        '<td><button class="enlace peligro" type="button" data-anular="' + x.id + '">Anular factura</button></td></tr>';
    }), "Aún no hay servicios facturados.");
  }

  /* ---------- Resumen ---------- */
  function cargarResumen() {
    return api("GET", "/api/admin/resumen").then(function (r) {
      var d = [
        [r.solicitudesNuevas, "solicitudes nuevas"], [usdc(r.porCobrar), "comisiones por cobrar"], [r.sinAsignar, "servicios sin asignar"], [r.deDuenos, "propiedades de dueños por revisar"], [r.corredoresPendientes, "corredores por aprobar"], [r.proveedoresPendientes, "proveedores por aprobar"], [r.clientes, "clientes registrados"],
        [r.propiedades, "propiedades publicadas"]
      ];
      $("#res-datos").innerHTML = d.map(function (x) { return '<div class="dato"><b>' + x[0] + "</b><span>" + x[1] + "</span></div>"; }).join("");
      tabla("#res-guardadas", ["Propiedad", "Zona", "#Guardada"], r.masGuardadas.map(function (p) {
        return "<tr><td>" + esc(p.titulo) + "</td><td>" + esc(p.zona) + '</td><td class="num">' + p.veces + "</td></tr>";
      }), "Todavía nadie ha guardado propiedades.");
    });
  }

  /* ---------- Solicitudes ---------- */
  function cargarSolicitudes() {
    return Promise.all([api("GET", BASE + "/solicitudes"), CORREDOR ? [] : api("GET", "/api/admin/proveedores")]).then(function (r) {
      var lista = r[0], aprobados = r[1].filter(function (v) { return v.estado === "aprobado"; });
      // El administrador reparte las solicitudes de servicio entre los proveedores aprobados de esa categoría.
      function asignar(s) {
        var cat = CATEGORIA_DE[s.tipo];
        if (!cat) return "<td>—</td>";
        var ops = aprobados.filter(function (v) { return v.categorias.indexOf(cat) !== -1; });
        return '<td><select data-asignar="' + s.id + '" aria-label="Proveedor asignado"><option value="">Sin asignar</option>' + ops.map(function (v) {
          return '<option value="' + v.id + '"' + (v.id === s.proveedor_id ? " selected" : "") + ">" + esc(v.nombre) + (v.empresa ? " · " + esc(v.empresa) : "") + " (" + v.abiertas + " abiertas)</option>";
        }).join("") + "</select>" + (ops.length ? "" : "<small>No hay proveedores aprobados de " + NOMBRE_CAT[cat].toLowerCase() + "</small>") + "</td>";
      }
      tabla("#t-solicitudes", ["Tipo", "Cliente", "Propiedad", "Detalle", "Recibida"].concat(CORREDOR ? [] : ["Proveedor"], ["Estado"]), lista.map(function (s) {
        var tel = (s.telefono || "").replace(/\D/g, "");
        return "<tr><td><b>" + NOMBRE_TIPO[s.tipo] + "</b>" + (s.fecha ? "<small>" + esc(s.fecha.replace("T", " · ")) + "</small>" : "") + "</td>" +
          "<td>" + esc(s.nombre) + "<small>" + esc(s.correo) + "</small>" +
            (s.telefono ? "<small>" + (tel.length >= 7 ? '<a target="_blank" rel="noopener" href="https://wa.me/' + tel + '">' + esc(s.telefono) + "</a>" : esc(s.telefono)) + "</small>" : "") +
            "<small>" + esc(nombrePerfil(s.perfil)) + "</small></td>" +
          "<td>" + (s.propiedad ? esc(s.propiedad) + (s.propiedad_url ? '<small><a target="_blank" rel="noopener" href="' + esc(s.propiedad_url) + '">ver anuncio</a></small>' : "") +
            (s.corredor ? "<small>Corredor: " + esc(s.corredor) + "</small>" : "") : "—") + "</td>" +
          '<td class="detalle">' + (s.tipo === "oferta" ? "<b>Ofrece " + usd(s.monto) + "</b><small>" + Math.round(s.monto / s.propiedad_precio * 100) + "% del precio publicado (" + usd(s.propiedad_precio) + ")</small>" +
            (s.respuesta === "retirada" ? "<small><b>Retirada por el comprador</b></small>" :
            '<select data-oferta="' + s.id + '" aria-label="Respuesta a la oferta"><option value="">Sin responder</option>' + Object.keys(RESPUESTAS).map(function (k) {
              return '<option value="' + k + '"' + (k === s.respuesta ? " selected" : "") + ">" + RESPUESTAS[k] + (k === "contraoferta" && s.contra ? " " + usd(s.contra) : "") + "</option>";
            }).join("") + "</select> ") + (rondas(s).length > 1 ? "<small>" + rondas(s).join("<br>") + "</small>" : "") : "") + (esc(s.detalle) || (s.tipo === "oferta" ? "" : "—")) + (CORREDOR ? "" : cobro(s)) + "</td>" +
          "<td>" + esc(s.creado.slice(0, 16)) + "</td>" + (CORREDOR ? "" : asignar(s)) +
          '<td><select data-sol="' + s.id + '" aria-label="Estado de la solicitud">' + ESTADOS_SOL.map(function (e) {
            return "<option" + (e === s.estado ? " selected" : "") + ">" + e + "</option>";
          }).join("") + "</select></td></tr>";
      }), "Aún no hay solicitudes.");
    });
  }

  /* ---------- Propiedades ---------- */
  function cargarPropiedades() {
    return api("GET", BASE + "/propiedades").then(function (lista) { propiedades = lista; pintarPropiedades(); });
  }
  function pintarPropiedades() {
    var f = $("#f-buscar"), q = f.q.value.trim().toLowerCase(), op = f.op.value, fu = f.fuente.value;
    var lista = propiedades.filter(function (p) {
      if (op && p.op !== op) return false;
      if (fu === "otros" ? ["Propia", "Corredor", "Propietario"].indexOf(p.fuente) !== -1 : fu && p.fuente !== fu) return false;
      return !q || (p.titulo + " " + p.zona).toLowerCase().indexOf(q) !== -1;
    });
    $("#n-propiedades").textContent = lista.length + " de " + propiedades.length + " propiedades";
    tabla("#t-propiedades", ["Propiedad", "Operación", "Datos", "#Precio (USD)", CORREDOR ? "Colaboración" : "Origen", "Acciones"], lista.map(function (p) {
      return '<tr class="' + (p.visible ? "" : "oculta") + '"><td>' + esc(p.titulo) + "<small>" + esc(p.zona) + (p.corregimiento !== p.zona ? ", " + esc(p.corregimiento) : "") + "</small>" +
          (p.dueno_nombre ? "<small><b>Propietario:</b> " + esc(p.dueno_nombre) + " · " + esc(p.dueno_telefono || "") + " · " + esc(p.dueno_correo) + (p.visible ? "" : " · <b>por revisar</b>") + "</small>" : "") + "</td>" +
        "<td>" + (p.op === "venta" ? "Venta" : "Alquiler") + "</td>" +
        "<td>" + p.m2 + " m² · " + p.rec + " rec · " + p.banos + " baños<small>" + p.likes + " me gusta · " + p.dislikes + " no me gusta · " + p.n_comentarios + " comentarios</small></td>" +
        '<td class="num"><input type="number" min="1" value="' + p.precio + '" data-precio="' + esc(p.id) + '" aria-label="Precio de ' + esc(p.titulo) + '"></td>' +
        "<td>" + (CORREDOR ? (p.colaboracion ? "Comparte " + p.colaboracion + "% de la comisión" : "Sin colaboración")
          : esc(p.corredor_nombre || p.fuente) + (p.corredor_nombre ? "<small>Corredor · lic. " + esc(p.corredor_licencia) + (p.colaboracion ? " · comparte " + p.colaboracion + "%" : "") + "</small>" : "")) +
          (p.url ? '<small><a target="_blank" rel="noopener" href="' + esc(p.url) + '">ver anuncio</a></small>' : "") + "</td>" +
        '<td><div class="celda-acciones"><button class="enlace" type="button" data-medios="' + esc(p.id) + '">Fotos y video (' + (p.n_fotos + p.n_videos + p.n_360 + p.n_despues) + ")</button>" +
          '<button class="enlace" type="button" data-visible="' + esc(p.id) + '">' + (p.visible ? "Ocultar" : "Publicar") + "</button>" +
          '<button class="enlace peligro" type="button" data-borrar="' + esc(p.id) + '">Eliminar</button></div></td></tr>';
    }), "Ninguna propiedad coincide.");
  }

  /* ---------- Fotos, video y 3D de una propiedad ---------- */
  var medioId = null;
  var NOMBRE_MEDIO = { foto: "Fotos", video: "Videos", "360": "Fotos 360°", antes: "Remodelación: antes", despues: "Remodelación: después" };

  function abrirMedios(id) {
    medioId = id;
    return api("GET", "/api/propiedades/" + encodeURIComponent(id)).then(function (p) {
      $("#medios-propiedad").textContent = p.titulo + " · " + p.zona;
      var f = $("#f-ficha");
      f.recorrido.value = p.recorrido || ""; f.descripcion.value = p.descripcion || "";
      $("#ficha-error").textContent = "";
      $("#ia-caja").hidden = !conIA; $("#ia-resultado").hidden = true; f.notas.value = "";
      var antes = 0, despues = 0;
      $("#medios-lista").innerHTML = Object.keys(NOMBRE_MEDIO).map(function (tipo) {
        var lista = p.fotos.filter(function (x) { return x.tipo === tipo; });
        if (tipo === "antes") antes = lista.length;
        if (tipo === "despues") despues = lista.length;
        if (!lista.length) return "";
        return "<h3>" + NOMBRE_MEDIO[tipo] + " (" + lista.length + ')</h3><div class="medios">' + lista.map(function (x) {
          return '<div class="medio">' + (tipo === "video" ? '<video src="' + esc(x.url) + '" preload="metadata" muted></video>' : '<img src="' + esc(x.url) + '" alt="" loading="lazy">') +
            '<button class="enlace peligro" type="button" data-quitar="' + x.id + '">Quitar</button></div>';
        }).join("") + "</div>";
      }).join("") || '<p class="datos">Esta propiedad aún no tiene fotos ni videos.</p>';
      if (antes !== despues) $("#medios-lista").insertAdjacentHTML("beforeend",
        '<p class="nota">El antes y después se arma por parejas en el orden de subida: hay ' + antes + " de antes y " + despues + " de después.</p>");
      if (!$("#dlg-medios").open) $("#dlg-medios").showModal();
    });
  }

  // Reduce la foto en el navegador antes de subirla: buena calidad sin archivos enormes.
  function prepararImagen(archivo, ladoMax) {
    return createImageBitmap(archivo).catch(function () {
      throw new Error("no es una imagen que el navegador pueda abrir");
    }).then(function (bm) {
      var k = Math.min(1, ladoMax / Math.max(bm.width, bm.height));
      if (k === 1 && archivo.size < 6 * 1024 * 1024 && /^image\/(jpeg|png|webp)$/.test(archivo.type)) return archivo;   // ya sirve tal cual
      var c = document.createElement("canvas");
      c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
      c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height);
      function aBlob(q) { return new Promise(function (ok) { c.toBlob(ok, "image/jpeg", q); }); }
      return aBlob(0.9).then(function (b) { return b.size > 7.5 * 1024 * 1024 ? aBlob(0.75) : b; });
    });
  }

  function subir(tipo, archivo) {
    var listo = tipo === "video" ? Promise.resolve(archivo) : prepararImagen(archivo, tipo === "360" ? 6144 : 2560);
    return listo.then(function (cuerpo) {
      return fetch(BASE + "/propiedades/" + encodeURIComponent(medioId) + "/fotos?tipo=" + encodeURIComponent(tipo), {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": cuerpo.type || "application/octet-stream" }, body: cuerpo
      });
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) { if (!r.ok) throw new Error((d && d.error) || "No se pudo subir."); });
    });
  }

  /* ---------- Comentarios ---------- */
  function cargarComentarios() {
    return api("GET", "/api/admin/comentarios").then(function (lista) {
      tabla("#t-comentarios", ["Comentario", "Propiedad", "Cliente", "Fecha", "Acciones"], lista.map(function (c) {
        return '<tr><td class="detalle">' + esc(c.texto) + "</td><td>" + esc(c.propiedad) + "</td><td>" + esc(c.nombre) + "<small>" + esc(c.correo) + "</small></td>" +
          "<td>" + esc(c.creado.slice(0, 16)) + '</td><td><button class="enlace peligro" type="button" data-borrar-com="' + c.id + '">Borrar</button></td></tr>';
      }), "Aún no hay comentarios.");
    });
  }

  /* ---------- Proveedores de servicios (solo administrador) ---------- */
  function cargarProveedores() {
    return api("GET", "/api/admin/proveedores").then(function (lista) {
      tabla("#t-proveedores", ["Proveedor", "Servicios", "Zonas", "Contacto", "#Asignadas", "Estado", "Acciones"], lista.map(function (c) {
        return "<tr><td>" + esc(c.nombre) + (c.empresa ? "<small>" + esc(c.empresa) + "</small>" : "") + (c.licencia ? "<small>Lic. " + esc(c.licencia) + "</small>" : "") + "</td>" +
          '<td class="detalle">' + c.categorias.map(function (k) { return NOMBRE_CAT[k]; }).join(", ") + (c.especialidades ? "<small>" + esc(c.especialidades) + "</small>" : "") +
            (c.descripcion ? "<small>" + esc(c.descripcion) + "</small>" : "") + "</td>" +
          "<td>" + (esc(c.zonas) || "—") + "</td><td>" + esc(c.correo) + "<small>" + esc(c.telefono || "") + "</small></td>" + '<td class="num">' + c.asignadas + "</td>" +
          '<td><span class="estado estado-' + (c.estado === "aprobado" ? "cerrada" : c.estado === "pendiente" ? "nueva" : "en-curso") + '">' + ESTADO_COR[c.estado] + "</span></td>" +
          '<td><div class="celda-acciones">' + (c.estado !== "aprobado" ? '<button class="enlace" type="button" data-prov="' + c.id + '" data-estado="aprobado">Aprobar</button>' : "") +
            (c.estado !== "rechazado" ? '<button class="enlace peligro" type="button" data-prov="' + c.id + '" data-estado="rechazado">' + (c.estado === "aprobado" ? "Suspender" : "Rechazar") + "</button>" : "") + "</div></td></tr>";
      }), "Aún no se ha registrado ningún proveedor.");
    });
  }

  /* ---------- Corredores (solo administrador) ---------- */
  var ESTADO_COR = { pendiente: "Pendiente", aprobado: "Aprobado", rechazado: "Rechazado" };
  function cargarCorredores() {
    return api("GET", "/api/admin/corredores").then(function (lista) {
      tabla("#t-corredores", ["Corredor", "Licencia", "Contacto", "#Propiedades", "Registro", "Estado", "Acciones"], lista.map(function (c) {
        return "<tr><td>" + esc(c.nombre) + (c.empresa ? "<small>" + esc(c.empresa) + "</small>" : "") + "</td><td>" + esc(c.licencia) + "</td>" +
          "<td>" + esc(c.correo) + "<small>" + esc(c.telefono || "") + "</small></td>" + '<td class="num">' + c.propiedades + "</td><td>" + esc(c.creado.slice(0, 10)) + "</td>" +
          '<td><span class="estado estado-' + (c.estado === "aprobado" ? "cerrada" : c.estado === "pendiente" ? "nueva" : "en-curso") + '">' + ESTADO_COR[c.estado] + "</span></td>" +
          '<td><div class="celda-acciones">' + (c.estado !== "aprobado" ? '<button class="enlace" type="button" data-cor="' + c.id + '" data-estado="aprobado">Aprobar</button>' : "") +
            (c.estado !== "rechazado" ? '<button class="enlace peligro" type="button" data-cor="' + c.id + '" data-estado="rechazado">' + (c.estado === "aprobado" ? "Suspender" : "Rechazar") + "</button>" : "") + "</div></td></tr>";
      }), "Aún no se ha registrado ningún corredor.");
    });
  }

  /* ---------- Bolsa de colaboración (solo corredor) ---------- */
  function cargarColaboracion() {
    return api("GET", "/api/corredor/colaboracion").then(function (lista) {
      tabla("#t-colaboracion", ["Propiedad", "Operación", "Datos", "#Precio (USD)", "#Comparte", "Corredor"], lista.map(function (p) {
        var tel = (p.corredor_telefono || "").replace(/\D/g, "");
        return "<tr><td>" + esc(p.titulo) + "<small>" + esc(p.zona) + "</small></td><td>" + (p.op === "venta" ? "Venta" : "Alquiler") + "</td>" +
          "<td>" + p.m2 + " m² · " + p.rec + " rec · " + p.banos + " baños</td>" + '<td class="num">' + usd(p.precio) + '</td><td class="num">' + p.colaboracion + "%</td>" +
          "<td>" + esc(p.corredor_nombre || (D.config && D.config.nombre) || "IA Brokers Homes") + (p.corredor_licencia ? "<small>Lic. " + esc(p.corredor_licencia) + "</small>" : "") +
            (tel.length >= 7 ? '<small><a target="_blank" rel="noopener" href="https://wa.me/' + tel + "?text=" + encodeURIComponent("Hola, tengo un cliente para: " + p.titulo) + '">WhatsApp</a></small>' : "") +
            (p.corredor_correo ? "<small>" + esc(p.corredor_correo) + "</small>" : "") + "</td></tr>";
      }), "Todavía ningún otro corredor ofrece colaboración.");
    });
  }

  /* ---------- Clientes ---------- */
  function cargarClientes() {
    return api("GET", "/api/admin/usuarios").then(function (lista) {
      tabla("#t-clientes", ["Nombre", "Contacto", "Perfil", "#Guardadas", "#Solicitudes", "Registro"], lista.map(function (u) {
        return "<tr><td>" + esc(u.nombre) + (u.rol === "admin" ? "<small>Administrador</small>" : u.rol === "corredor" ? "<small>Corredor</small>" : u.rol === "proveedor" ? "<small>Proveedor</small>" : "") + "</td>" +
          "<td>" + esc(u.correo) + (u.telefono ? "<small>" + esc(u.telefono) + "</small>" : "") + "</td>" +
          "<td>" + esc(nombrePerfil(u.perfil)) + '</td><td class="num">' + u.favoritos + '</td><td class="num">' + u.solicitudes + "</td>" +
          "<td>" + esc(u.creado.slice(0, 10)) + "</td></tr>";
      }), "Aún no hay cuentas.");
    });
  }

  /* ---------- Talleres (solo lectura) ---------- */
  function pintarTalleres() {
    tabla("#t-talleres", ["Taller", "Especialidades", "Zonas", "#Nivel", "#Calificación"], (RED.Talleres || []).map(function (t) {
      return "<tr><td>" + esc(t.nombre) + "<small>" + esc(t.tipo) + "</small></td><td>" + esc(String(t.especialidades).replace(/;/g, ", ")) + "</td>" +
        "<td>" + esc(String(t.zonas).replace(/;/g, ", ")) + '</td><td class="num">' + esc(t.nivel) + '</td><td class="num">' + (t.calificacion || "—") + "</td></tr>";
    }), "No hay talleres cargados.");
  }

  /* ---------- eventos ---------- */
  var CARGAR = { comisiones: cargarComisiones, proveedores: cargarProveedores, corredores: cargarCorredores, colaboracion: cargarColaboracion, comentarios: cargarComentarios, resumen: cargarResumen, solicitudes: cargarSolicitudes, propiedades: cargarPropiedades, clientes: cargarClientes, talleres: function () { pintarTalleres(); return Promise.resolve(); } };

  function abrir(sec) {
    $$(".sec").forEach(function (s) { s.hidden = s.id !== sec; });
    $$("[data-sec]").forEach(function (b) { b.setAttribute("aria-selected", String(b.dataset.sec === sec)); });
    CARGAR[sec]().catch(function (e) { aviso(e.message); });
  }

  function iniciar() {
    $$("[data-sec]").forEach(function (b) { b.addEventListener("click", function () { abrir(b.dataset.sec); }); });

    if ($("#t-comisiones")) {
      $("#cx-mes").addEventListener("change", pintarComisiones);
      $("#cx-prov").addEventListener("change", pintarComisiones);
      $("#cx-imprimir").addEventListener("click", function () { window.print(); });
      $("#t-comisiones").addEventListener("change", function (e) {
        var c = e.target.closest("[data-cobrada]");
        if (!c) return;
        api("PATCH", "/api/admin/solicitudes/" + c.dataset.cobrada, { comision_cobrada: c.checked })
          .then(function () { aviso(c.checked ? "Comisión marcada como cobrada." : "Comisión marcada como pendiente."); return cargarComisiones(); })
          .catch(function (err) { aviso(err.message); cargarComisiones(); });
      });
      $("#t-comisiones").addEventListener("click", function (e) {
        var b = e.target.closest("[data-anular]");
        if (!b || !confirm("¿Anular esta factura? El servicio vuelve a estar en curso y el proveedor podrá registrarla de nuevo.")) return;
        api("PATCH", "/api/admin/solicitudes/" + b.dataset.anular, { anular_factura: true })
          .then(function () { aviso("Factura anulada."); return cargarComisiones(); }).catch(function (err) { aviso(err.message); });
      });
    }

    $("#t-solicitudes").addEventListener("change", function (e) {
      var a = e.target.closest("[data-asignar]");
      if (a) {
        return api("PATCH", "/api/admin/solicitudes/" + a.dataset.asignar, { proveedor_id: a.value ? Number(a.value) : null })
          .then(function () { aviso(a.value ? "Solicitud asignada: el proveedor ya la ve en su portal." : "Solicitud sin asignar."); })
          .catch(function (err) { aviso(err.message); cargarSolicitudes(); });
      }
      var o = e.target.closest("[data-oferta]");
      if (o) {
        if (!o.value) return cargarSolicitudes();
        var cuerpo = { respuesta: o.value };
        if (o.value === "contraoferta") {
          cuerpo.contra = Number(String(prompt("Monto de la contraoferta (USD):") || "").replace(/[^\d.]/g, ""));
          if (!cuerpo.contra) return cargarSolicitudes();
        }
        return api("PATCH", BASE + "/solicitudes/" + o.dataset.oferta, cuerpo)
          .then(function () { aviso("Respuesta guardada: el comprador la ve en su cuenta."); return cargarSolicitudes(); })
          .catch(function (err) { aviso(err.message); cargarSolicitudes(); });
      }
      var s = e.target.closest("[data-sol]");
      if (!s) return;
      api("PATCH", BASE + "/solicitudes/" + s.dataset.sol, { estado: s.value })
        .then(function () { aviso("Solicitud marcada como " + s.value + "."); })
        .catch(function (err) { aviso(err.message); cargarSolicitudes(); });
    });

    $("#f-buscar").addEventListener("input", pintarPropiedades);
    $("#f-buscar").addEventListener("submit", function (e) { e.preventDefault(); });

    $("#t-propiedades").addEventListener("change", function (e) {
      var i = e.target.closest("[data-precio]");
      if (!i) return;
      api("PATCH", BASE + "/propiedades/" + encodeURIComponent(i.dataset.precio), { precio: Number(i.value) })
        .then(function () { aviso("Precio actualizado."); return cargarPropiedades(); })
        .catch(function (err) { aviso(err.message); cargarPropiedades(); });
    });
    $("#t-propiedades").addEventListener("click", function (e) {
      var b;
      if ((b = e.target.closest("[data-medios]"))) abrirMedios(b.dataset.medios).catch(function (err) { aviso(err.message); });
      else if ((b = e.target.closest("[data-visible]"))) {
        var p = propiedades.filter(function (x) { return x.id === b.dataset.visible; })[0];
        api("PATCH", BASE + "/propiedades/" + encodeURIComponent(p.id), { visible: !p.visible })
          .then(function () { aviso(p.visible ? "Propiedad oculta del sitio." : "Propiedad publicada."); return cargarPropiedades(); })
          .catch(function (err) { aviso(err.message); });
      } else if ((b = e.target.closest("[data-borrar]"))) {
        if (!window.confirm("¿Eliminar esta propiedad? También se quita de los favoritos de los clientes. No se puede deshacer.")) return;
        api("DELETE", BASE + "/propiedades/" + encodeURIComponent(b.dataset.borrar))
          .then(function () { aviso("Propiedad eliminada."); return cargarPropiedades(); })
          .catch(function (err) { aviso(err.message); });
      }
    });

    $("#medios-cerrar").addEventListener("click", function () { $("#dlg-medios").close(); cargarPropiedades(); });
    $("#f-subir").tipo.addEventListener("change", function (e) {
      $("#f-subir").archivos.accept = e.target.value === "video" ? "video/mp4,video/webm" : "image/*";
    });
    $("#f-subir").archivos.accept = "image/*";
    $("#f-subir").addEventListener("submit", function (e) {
      e.preventDefault();
      var f = e.target, tipo = f.tipo.value, archivos = Array.prototype.slice.call(f.archivos.files), estado = $("#subir-estado"), hechos = 0, fallos = [];
      f.querySelector("button").disabled = true;
      // uno por uno, para no saturar la conexión
      archivos.reduce(function (cadena, a) {
        return cadena.then(function () {
          estado.textContent = "Subiendo " + (hechos + fallos.length + 1) + " de " + archivos.length + ": " + a.name;
          return subir(tipo, a).then(function () { hechos++; }, function (err) { fallos.push(a.name + " (" + err.message + ")"); });
        });
      }, Promise.resolve()).then(function () {
        f.querySelector("button").disabled = false; f.archivos.value = "";
        estado.textContent = hechos + " subido(s)." + (fallos.length ? " No se pudo: " + fallos.join("; ") : "");
        return abrirMedios(medioId);
      });
    });
    $("#medios-lista").addEventListener("click", function (e) {
      var b = e.target.closest("[data-quitar]");
      if (!b) return;
      api("DELETE", BASE + "/fotos/" + b.dataset.quitar).then(function () { return abrirMedios(medioId); }).catch(function (err) { aviso(err.message); });
    });
    $("#f-ficha").addEventListener("submit", function (e) {
      e.preventDefault();
      api("PATCH", BASE + "/propiedades/" + encodeURIComponent(medioId), { recorrido: e.target.recorrido.value, descripcion: e.target.descripcion.value })
        .then(function () { $("#ficha-error").textContent = ""; $("#subir-estado").textContent = "Enlace y descripción guardados."; })
        .catch(function (err) { $("#ficha-error").textContent = err.message; });
    });
    if (CORREDOR) return iniciarComun();
    $("#t-proveedores").addEventListener("click", function (e) {
      var b = e.target.closest("[data-prov]");
      if (!b) return;
      api("PATCH", "/api/admin/proveedores/" + b.dataset.prov, { estado: b.dataset.estado })
        .then(function () { aviso(b.dataset.estado === "aprobado" ? "Proveedor aprobado: ya aparece en el directorio." : "Proveedor fuera del directorio."); return cargarProveedores(); })
        .catch(function (err) { aviso(err.message); });
    });
    $("#t-corredores").addEventListener("click", function (e) {
      var b = e.target.closest("[data-cor]");
      if (!b) return;
      api("PATCH", "/api/admin/corredores/" + b.dataset.cor, { estado: b.dataset.estado })
        .then(function () { aviso(b.dataset.estado === "aprobado" ? "Corredor aprobado: ya puede publicar." : "Corredor sin permiso para publicar."); return cargarCorredores(); })
        .catch(function (err) { aviso(err.message); });
    });
    $("#t-comentarios").addEventListener("click", function (e) {
      var b = e.target.closest("[data-borrar-com]");
      if (!b) return;
      api("DELETE", "/api/comentarios/" + b.dataset.borrarCom).then(function () { aviso("Comentario borrado."); return cargarComentarios(); })
        .catch(function (err) { aviso(err.message); });
    });
    iniciarComun();
  }

  function iniciarComun() {
    // Redactor con IA: propone título y descripción; el corredor decide si los usa.
    $("#ia-redactar").addEventListener("click", function (e) {
      var b = e.target, f = $("#f-ficha");
      b.disabled = true; b.textContent = "Redactando…"; $("#ficha-error").textContent = "";
      api("POST", BASE + "/redactar/" + encodeURIComponent(medioId), { notas: f.notas.value }).then(function (r) {
        $("#ia-resultado").hidden = false;
        $("#ia-titulo").textContent = r.titulo;
        $("#ia-ingles").textContent = r.titulo_en + "\n\n" + r.descripcion_en;
        $("#ia-resultado").dataset.titulo = r.titulo;
        f.descripcion.value = r.descripcion;
        $("#subir-estado").textContent = "Descripción propuesta por la IA. Revísala y pulsa Guardar.";
      }).catch(function (err) { $("#ficha-error").textContent = err.message; })
        .then(function () { b.disabled = false; b.textContent = "Redactar con IA"; });
    });
    $("#ia-usar-titulo").addEventListener("click", function () {
      api("PATCH", BASE + "/propiedades/" + encodeURIComponent(medioId), { titulo: $("#ia-resultado").dataset.titulo })
        .then(function () { $("#medios-propiedad").textContent = $("#ia-resultado").dataset.titulo; aviso("Título actualizado."); })
        .catch(function (err) { aviso(err.message); });
    });

    $("#f-propiedad").addEventListener("submit", function (e) {
      e.preventDefault();
      var f = e.target;
      api("POST", BASE + "/propiedades", {
        op: f.op.value, titulo: f.titulo.value, zona: f.zona.value, corregimiento: f.corregimiento.value,
        precio: f.precio.value, m2: f.m2.value, rec: f.rec.value, banos: f.banos.value, parqueos: f.parqueos.value,
        estado: f.estado.value, amoblado: f.amoblado.checked, mascotas: f.mascotas.checked, colaboracion: f.colaboracion.value
      }).then(function () {
        f.reset(); $("#prop-error").textContent = ""; $("#nueva-caja").open = false;
        aviso("Propiedad guardada y publicada.");
        return cargarPropiedades();
      }).catch(function (err) { $("#prop-error").textContent = err.message; });
    });
  }

  function bloquear(texto) {
    $$(".sec").forEach(function (s) { s.hidden = true; });
    $(".puertas").hidden = true;
    var b = $("#adm-bloqueo");
    b.hidden = false;
    b.innerHTML = esc(texto) + ' <a href="/">Volver al sitio</a>';
  }

  /* ---------- acceso del corredor: entrar o registrarse con su licencia ---------- */
  function mostrarAcceso() {
    $$(".sec").forEach(function (x) { x.hidden = true; });
    $(".puertas").hidden = true;
    $("#cor-acceso").hidden = false;
    $("#f-cor-entrar").addEventListener("submit", function (e) {
      e.preventDefault();
      var f = e.target;
      api("POST", "/api/entrar", { correo: f.correo.value, clave: f.clave.value }).then(function () { location.reload(); })
        .catch(function (err) { $("#cor-entrar-error").textContent = err.message; });
    });
    $("#f-cor-registro").addEventListener("submit", function (e) {
      e.preventDefault();
      var f = e.target;
      api("POST", "/api/registro", { nombre: f.nombre.value, correo: f.correo.value, telefono: f.telefono.value, clave: f.clave.value,
        corredor: { licencia: f.licencia.value, empresa: f.empresa.value } }).then(function () { location.reload(); })
        .catch(function (err) { $("#cor-registro-error").textContent = err.message; });
    });
  }

  function entrar(u) {
    $("#adm-quien").textContent = u.nombre + (CORREDOR ? " · lic. " + u.licencia : "");
    iniciar();
    if (CORREDOR && u.corredor_estado !== "aprobado") {
      $("#cor-pendiente").hidden = false;
      $("#cor-pendiente").textContent = u.corredor_estado === "rechazado"
        ? "Tu cuenta de corredor no está habilitada para publicar. Escribe al administrador si crees que es un error."
        : "Tu cuenta está pendiente de aprobación. Verificamos tu licencia (" + u.licencia + ") y te habilitamos para publicar; mientras tanto puedes conocer el portal.";
      $("#nueva-caja").hidden = true;
      $$('[data-sec="solicitudes"], [data-sec="colaboracion"]').forEach(function (b) { b.hidden = true; });
    }
    abrir(CORREDOR ? "propiedades" : "resumen");
  }

  Promise.all([api("GET", "/api/yo"), api("GET", "/api/config")]).then(function (r) {
    var u = r[0];
    conIA = !!r[1].ia;
    if (CORREDOR) {
      if (!u) return mostrarAcceso();
      if (u.rol !== "corredor") return bloquear(u.rol === "admin" ? "Tu cuenta es de administrador: usa el portal de administración." : "Esta cuenta es de cliente. Para publicar propiedades, cierra sesión en el sitio y regístrate aquí como corredor con otro correo.");
      return entrar(u);
    }
    if (!u) return bloquear("Inicia sesión en el sitio con tu cuenta de administrador para entrar aquí.");
    if (u.rol !== "admin") return bloquear("Tu cuenta no tiene permiso de administrador.");
    entrar(u);
  }).catch(function () { bloquear("Este portal necesita el servidor en marcha."); });
})();
