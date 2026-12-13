/* ============================================================
   IA Brokers Homes — portal del proveedor de servicios
   (remodelación, decoración, reparación y mantenimiento, seguros)
   El servidor decide los permisos: aquí solo se muestran.
   ============================================================ */
(function () {
  "use strict";

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function esc(t) {
    return String(t == null ? "" : t).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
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

  var NOMBRE_TIPO = { remodelacion: "Remodelación", decoracion: "Decoración", reparacion: "Reparación", mantenimiento: "Mantenimiento", seguro: "Seguro", avaluo: "Avalúo", legal: "Trámite legal", visita: "Visita", consulta: "Consulta" };
  var ESTADOS = ["nueva", "en curso", "cerrada"];
  var aprobado = false, PCT = 10;

  function usd(n) { return "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  var MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  function nombreMes(ym) { return MESES[Number(ym.slice(5, 7)) - 1] + " " + ym.slice(0, 4); }

  // Cotización → aceptación del cliente → factura fiscal: cada solicitud muestra el paso en el que está.
  function cobro(s) {
    if (s.factura_num) {
      return "<b>Factura " + esc(s.factura_num) + "</b><small>" + usd(s.factura_monto) + " facturado el " + esc(s.factura_fecha) + "</small><small>Comisión de la plataforma (" + s.comision_pct + "%): " + usd(s.comision) + "</small>";
    }
    if (s.cot_estado === "aceptada") {
      return "<b>Cotización aceptada: " + usd(s.cot_monto) + '</b><small>Al terminar el trabajo, registra tu factura fiscal.</small><span class="cobro-form">' +
        '<input type="text" maxlength="60" placeholder="N.º de factura fiscal" aria-label="Número de factura fiscal" data-fac-num="' + s.id + '">' +
        '<input type="number" min="1" step="0.01" value="' + s.cot_monto + '" aria-label="Monto facturado sin ITBMS" data-fac-monto="' + s.id + '">' +
        '<button class="enlace" type="button" data-facturar="' + s.id + '">Registrar factura</button></span><small>Monto sin ITBMS. Comisión de la plataforma: ' + PCT + "%.</small>";
    }
    return (s.cot_estado === "enviada" ? "<b>Cotización enviada: " + usd(s.cot_monto) + "</b><small>Esperando la respuesta del cliente. Puedes corregirla.</small>"
      : s.cot_estado === "rechazada" ? "<b>El cliente rechazó " + usd(s.cot_monto) + "</b><small>Puedes enviar una nueva.</small>" : "") +
      (s.estado === "cerrada" ? (s.cot_estado ? "" : "—") : '<span class="cobro-form">' +
        '<input type="number" min="1" step="0.01" placeholder="Monto (USD)" aria-label="Monto de la cotización en USD" data-cot-monto="' + s.id + '">' +
        '<input type="text" maxlength="1000" placeholder="Qué incluye" aria-label="Qué incluye la cotización" data-cot-detalle="' + s.id + '"' + (s.cot_detalle ? ' value="' + esc(s.cot_detalle) + '"' : "") + ">" +
        '<button class="enlace" type="button" data-cotizar="' + s.id + '">' + (s.cot_estado ? "Enviar nueva cotización" : "Enviar cotización") + "</button></span>");
  }
  function cargarComisiones() {
    if (!aprobado) { $("#t-comisiones").innerHTML = ""; return Promise.resolve(); }
    return api("GET", "/api/proveedor/comisiones").then(function (lista) {
      var fact = 0, com = 0, pend = 0, mes = "";
      lista.forEach(function (x) { fact += x.factura_monto; com += x.comision; if (!x.comision_cobrada) pend += x.comision; });
      $("#cx-datos").innerHTML = [[usd(fact), "facturado por la plataforma"], [usd(com), "comisión total"], [usd(pend), "comisión por pagar"]].map(function (d) {
        return '<div class="dato"><b>' + d[0] + "</b><span>" + d[1] + "</span></div>";
      }).join("");
      $("#t-comisiones").innerHTML = lista.length
        ? '<thead><tr><th>Fecha</th><th>Servicio</th><th>Factura fiscal</th><th class="num">Facturado</th><th class="num">Comisión</th><th>Estado</th></tr></thead><tbody>' + lista.map(function (x) {
          var ym = x.factura_fecha.slice(0, 7), cab = ym !== mes ? '<tr class="mes"><td colspan="6">' + nombreMes(ym) + "</td></tr>" : "";
          mes = ym;
          return cab + "<tr><td>" + esc(x.factura_fecha) + "</td><td>" + NOMBRE_TIPO[x.tipo] + "<small>" + esc(x.cliente) + "</small></td><td>" + esc(x.factura_num) + '</td><td class="num">' + usd(x.factura_monto) +
            '</td><td class="num">' + usd(x.comision) + "<small>" + x.comision_pct + "%</small></td><td>" + (x.comision_cobrada ? "Pagada" : "Por pagar") + "</td></tr>";
        }).join("") + "</tbody>"
        : '<tbody><tr><td class="sin-filas">Aún no has registrado facturas.</td></tr></tbody>';
    });
  }

  function marcadas(f) { return $$('[name="categorias"]:checked', f).map(function (i) { return i.value; }); }
  function datosFicha(f) {
    return { categorias: marcadas(f), empresa: f.empresa.value, licencia: f.licencia.value, especialidades: f.especialidades.value, zonas: f.zonas.value, descripcion: f.descripcion.value };
  }

  function cargarTrabajos() {
    if (!aprobado) { $("#t-trabajos").innerHTML = ""; return Promise.resolve(); }
    return api("GET", "/api/proveedor/solicitudes").then(function (lista) {
      $("#t-trabajos").innerHTML = lista.length
        ? "<thead><tr><th>Servicio</th><th>Cliente</th><th>Detalle</th><th>Cotización y factura</th><th>Recibida</th><th>Estado</th></tr></thead><tbody>" + lista.map(function (s) {
          var tel = (s.telefono || "").replace(/\D/g, "");
          return "<tr><td><b>" + NOMBRE_TIPO[s.tipo] + "</b>" + (s.propiedad ? "<small>" + esc(s.propiedad) + " · " + esc(s.propiedad_zona) + "</small>" : "") + "</td>" +
            "<td>" + esc(s.nombre) + "<small>" + esc(s.correo) + "</small>" +
              (s.telefono ? "<small>" + (tel.length >= 7 ? '<a target="_blank" rel="noopener" href="https://wa.me/' + tel + '">' + esc(s.telefono) + "</a>" : esc(s.telefono)) + "</small>" : "") + "</td>" +
            '<td class="detalle">' + (esc(s.detalle) || "—") + '</td><td class="detalle cobro">' + cobro(s) + "</td><td>" + esc(s.creado.slice(0, 10)) + "</td>" +
            '<td><select data-sol="' + s.id + '" aria-label="Estado de la solicitud">' + ESTADOS.map(function (e) {
              return "<option" + (e === s.estado ? " selected" : "") + ">" + e + "</option>";
            }).join("") + "</select></td></tr>";
        }).join("") + "</tbody>"
        : '<tbody><tr><td class="sin-filas">Aún no tienes solicitudes asignadas.</td></tr></tbody>';
    });
  }

  function cargarPerfil() {
    return api("GET", "/api/proveedor/perfil").then(function (p) {
      var f = $("#f-pv-perfil");
      $$('[name="categorias"]', f).forEach(function (i) { i.checked = p.categorias.indexOf(i.value) !== -1; });
      f.empresa.value = p.empresa || ""; f.licencia.value = p.licencia || "";
      f.especialidades.value = p.especialidades || ""; f.zonas.value = p.zonas || ""; f.descripcion.value = p.descripcion || "";
    });
  }

  var CARGAR = { trabajos: cargarTrabajos, comisiones: cargarComisiones, perfil: cargarPerfil };
  function abrir(sec) {
    $$(".sec").forEach(function (s) { s.hidden = s.id !== sec; });
    $$("[data-sec]").forEach(function (b) { b.setAttribute("aria-selected", String(b.dataset.sec === sec)); });
    CARGAR[sec]().catch(function (e) { aviso(e.message); });
  }

  function bloquear(texto) {
    var b = $("#pv-bloqueo");
    b.hidden = false;
    b.innerHTML = esc(texto) + ' <a href="/">Volver al sitio</a>';
  }

  function mostrarAcceso() {
    $("#pv-acceso").hidden = false;
    $("#f-pv-entrar").addEventListener("submit", function (e) {
      e.preventDefault();
      var f = e.target;
      api("POST", "/api/entrar", { correo: f.correo.value, clave: f.clave.value }).then(function () { location.reload(); })
        .catch(function (err) { $("#pv-entrar-error").textContent = err.message; });
    });
    $("#f-pv-registro").addEventListener("submit", function (e) {
      e.preventDefault();
      var f = e.target;
      api("POST", "/api/registro", { nombre: f.nombre.value, correo: f.correo.value, telefono: f.telefono.value, clave: f.clave.value, proveedor: datosFicha(f) })
        .then(function () { location.reload(); })
        .catch(function (err) { $("#pv-registro-error").textContent = err.message; });
    });
  }

  function entrar(u) {
    aprobado = u.corredor_estado === "aprobado";
    $("#pv-quien").textContent = u.nombre + (u.empresa ? " · " + u.empresa : "");
    $(".puertas").hidden = false;
    if (!aprobado) {
      $("#pv-pendiente").hidden = false; $("#pv-bajada").hidden = true;
      $("#pv-pendiente").textContent = u.corredor_estado === "rechazado"
        ? "Tu cuenta de proveedor no está habilitada. Escribe al administrador si crees que es un error."
        : "Tu cuenta está pendiente de aprobación. Revisamos tu ficha y te habilitamos para recibir solicitudes; mientras tanto puedes completarla en Mi ficha.";
    }
    $$("[data-sec]").forEach(function (b) { b.addEventListener("click", function () { abrir(b.dataset.sec); }); });
    $("#t-trabajos").addEventListener("change", function (e) {
      var s = e.target.closest("[data-sol]");
      if (!s) return;
      api("PATCH", "/api/proveedor/solicitudes/" + s.dataset.sol, { estado: s.value })
        .then(function () { aviso("Solicitud marcada como " + s.value + "."); })
        .catch(function (err) { aviso(err.message); cargarTrabajos(); });
    });
    $("#t-trabajos").addEventListener("click", function (e) {
      var b, id, cuerpo, hecho;
      if ((b = e.target.closest("[data-cotizar]"))) {
        id = b.dataset.cotizar;
        cuerpo = { cotizacion: { monto: Number($('[data-cot-monto="' + id + '"]').value), detalle: $('[data-cot-detalle="' + id + '"]').value } };
        hecho = "Cotización enviada: el cliente la ve en su cuenta.";
      } else if ((b = e.target.closest("[data-facturar]"))) {
        id = b.dataset.facturar;
        cuerpo = { factura: { numero: $('[data-fac-num="' + id + '"]').value, monto: Number($('[data-fac-monto="' + id + '"]').value) } };
        if (!confirm("¿Registrar la factura " + cuerpo.factura.numero + " por " + usd(cuerpo.factura.monto) + "? El servicio quedará cerrado.")) return;
        hecho = "Factura registrada. El servicio quedó cerrado.";
      } else return;
      api("PATCH", "/api/proveedor/solicitudes/" + id, cuerpo).then(function () { aviso(hecho); return cargarTrabajos(); }).catch(function (err) { aviso(err.message); });
    });
    $("#f-pv-perfil").addEventListener("submit", function (e) {
      e.preventDefault();
      api("PATCH", "/api/proveedor/perfil", datosFicha(e.target))
        .then(function () { $("#pv-perfil-error").textContent = ""; aviso("Ficha guardada."); })
        .catch(function (err) { $("#pv-perfil-error").textContent = err.message; });
    });
    api("GET", "/api/config").then(function (c) { PCT = c.comision_pct; }).catch(function () {}).then(function () { abrir("trabajos"); });
  }

  api("GET", "/api/yo").then(function (u) {
    if (!u) return mostrarAcceso();
    if (u.rol !== "proveedor") return bloquear("Esta cuenta no es de proveedor. Para ofrecer servicios, cierra sesión en el sitio y regístrate aquí con otro correo.");
    entrar(u);
  }).catch(function () { bloquear("Este portal necesita el servidor en marcha."); });
})();
