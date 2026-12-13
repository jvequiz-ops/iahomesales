/* ============================================================
   Motor de matching — Blueprint del MVP, sección 6
   ------------------------------------------------------------
   Paso 1: filtros duros de elegibilidad
   Paso 2: puntuación con seis señales ponderadas
   Paso 3: selección de tres con regla antimonopolio
   Las adyacencias entre zonas vienen de la hoja Zonas del Excel.
   ============================================================ */
(function (global) {
  "use strict";

  var PESOS = { especialidad: 30, historial: 20, nivel: 20, respuesta: 15, calificacion: 10, proximidad: 5 };

  function elegibles(pros, py) {
    return pros.filter(function (p) {
      if (p.nivel < 2) return false;
      if (p.suspendido || p.fueraDeRotacion) return false;
      if (p.especialidades.indexOf(py.especialidad) === -1) return false;
      if (p.zonas.indexOf(py.zona) === -1) return false;
      if (py.presupuesto < p.ticketMinimo) return false;
      if (p.abiertas >= p.limite) return false;
      return true;
    });
  }

  function motivosExclusion(p, py) {
    var m = [];
    if (p.nivel < 2) m.push("nivel 1, aún no verificado");
    if (p.suspendido || p.fueraDeRotacion) m.push("fuera de rotación");
    if (p.especialidades.indexOf(py.especialidad) === -1) m.push("no declara esa especialidad");
    if (p.zonas.indexOf(py.zona) === -1) m.push("no opera en esa zona");
    if (py.presupuesto < p.ticketMinimo) m.push("presupuesto bajo su mínimo");
    if (p.abiertas >= p.limite) m.push("sin cupo en su plan");
    return m;
  }

  function puntuar(p, py, adyacentes) {
    var esPrim = p.especialidades[0] === py.especialidad, d = {};
    d.especialidad = PESOS.especialidad * (esPrim ? 1 : 0.6);
    var hechos = (p.historial && p.historial[py.especialidad]) || 0;
    d.historial = PESOS.historial * Math.min(hechos / 5, 1);
    d.nivel = PESOS.nivel * ((p.nivel - 1) / 3);
    d.respuesta = PESOS.respuesta * p.tasaRespuesta;
    d.calificacion = p.calificacion > 0 ? PESOS.calificacion * (p.calificacion / 5) : PESOS.calificacion * 0.5;
    var ady = (adyacentes && adyacentes[py.zona]) || [];
    if (p.zonaBase === py.zona) d.proximidad = PESOS.proximidad;
    else if (ady.indexOf(p.zonaBase) !== -1) d.proximidad = PESOS.proximidad * 0.5;
    else d.proximidad = 0;
    var t = 0; for (var k in d) t += d[k];
    return { id: p.id, total: Math.round(t * 10) / 10, d: d, esPrim: esPrim };
  }

  function seleccionar(pros, py, adyacentes) {
    var elig = elegibles(pros, py);
    var rank = elig.map(function (p) { return puntuar(p, py, adyacentes); })
                   .sort(function (a, b) { return b.total - a.total; });
    var sel = [], notas = [], byId = {};
    pros.forEach(function (p) { byId[p.id] = p; });
    for (var i = 0; i < rank.length && sel.length < 2; i++) sel.push(rank[i]);
    var ya = function (id) { return sel.some(function (e) { return e.id === id; }); };
    var reservado = null;
    for (var j = 0; j < rank.length; j++) {
      if (ya(rank[j].id)) continue;
      var lv = byId[rank[j].id].nivel;
      if (lv === 2 || lv === 3) { reservado = rank[j]; break; }
    }
    if (reservado) {
      sel.push(reservado);
      notas.push("El tercer espacio se reservó para un profesional de nivel " + byId[reservado.id].nivel + " en crecimiento (regla antimonopolio).");
    } else {
      for (var k = 0; k < rank.length && sel.length < 3; k++) if (!ya(rank[k].id)) sel.push(rank[k]);
    }
    if (elig.length === 0) notas.push("Ningún profesional pasó los filtros duros. Habría que ampliar zona o revisar el presupuesto mínimo.");
    else if (elig.length < 3) notas.push("Solo " + elig.length + " elegible(s). En operación real se ampliaría el radio o se relajaría el ticket mínimo.");
    return { sel: sel, rank: rank, elig: elig.length, notas: notas };
  }

  global.Motor = { PESOS: PESOS, elegibles: elegibles, puntuar: puntuar, seleccionar: seleccionar, motivosExclusion: motivosExclusion };
})(window);
