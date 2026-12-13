/* ============================================================
   IA Brokers Homes — configuración del prototipo
   ------------------------------------------------------------
   Las propiedades están en datos/anuncios.js (generado por
   datos/generar_anuncios.py). Aquí va lo que se ajusta a mano.
   ============================================================ */
window.IAB = {

  config: {
    nombre: "IA Brokers Homes",
    lema: "Propiedades, diseño e interiores en Panamá",
    // Tu número de WhatsApp con código de país, sin + ni espacios (ej. 5076XXXXXXX).
    // Vacío = WhatsApp te deja elegir el contacto al enviar.
    whatsapp: "",
    // Promedio de alquiler en Ciudad de Panamá, USD por m² al mes (estudio citado en prensa, 2026).
    alquilerPromedioM2: 12.57
  },

  /* Precio de apartamento NUEVO por m², por corregimiento, según estudio de vivienda
     vertical citado por La Prensa (2026). Si un corregimiento no está aquí, la
     comparación con nuevo no se muestra. */
  nuevoM2: {
    "San Francisco": 3673,
    "Bella Vista": 3782,
    "Santa Ana": 4626,
    "Ancón": 4275,
    "Pedregal": 2045
  },

  /* SUPUESTOS de costo de remodelación. NO son datos de mercado:
     son cifras de partida para que el prototipo calcule. Ajústalas
     con cotizaciones reales de los talleres.
     especialidad = nombre exacto en La Red de Welconcept (null = La Red aún no la cubre). */
  partidas: [
    { id: "cocina",   nombre: "Cocina nueva",              base: 8000, porM2: 0,  porRec: 0,    porBano: 0,    especialidad: "Cocina y closet" },
    { id: "closets",  nombre: "Closets a medida",          base: 0,    porM2: 0,  porRec: 1500, porBano: 0,    especialidad: "Cocina y closet" },
    { id: "acabados", nombre: "Pintura y acabados",        base: 0,    porM2: 25, porRec: 0,    porBano: 0,    especialidad: "Acabados" },
    { id: "muebles",  nombre: "Muebles de autor a medida", base: 4000, porM2: 0,  porRec: 0,    porBano: 0,    especialidad: "Ebanistería fina" },
    { id: "banos",    nombre: "Baños",                     base: 0,    porM2: 0,  porRec: 0,    porBano: 3500, especialidad: null },
    { id: "pisos",    nombre: "Pisos",                     base: 0,    porM2: 45, porRec: 0,    porBano: 0,    especialidad: null }
  ],

  /* Qué partidas se cuentan según el estado que indica el anuncio.
     desconocido = el anuncio no dice si está remodelado; se muestra un escenario. */
  sugeridas: {
    desconocido: ["cocina", "closets", "acabados"],
    remodelado: [],
    nuevo: []
  },

  /* PERFILES de cliente. Cada uno reparte 100 puntos entre criterios (w):
       rec      = recámaras dentro del rango [mín, máx]
       valor    = precio por m² frente a la mediana de la muestra (más bajo, más puntos)
       espacio  = metros frente al tamaño objetivo (m2)
       parqueos = dos o más parqueos
       amoblado = el anuncio dice que está amoblado
       listo    = remodelado o a estrenar
     partidas / porque = remodelación que se sugiere a ese perfil.
     Son criterios de partida para orientar al cliente; ajústalos a tu experiencia. */
  perfiles: [
    { id: "familia", nombre: "Familia", desc: "Espacio, recámaras y parqueos",
      rec: [3, 5], m2: 110, w: { rec: 30, valor: 25, espacio: 25, parqueos: 20 },
      partidas: ["cocina", "closets", "banos"],
      porque: "Una familia usa a diario la cocina, el almacenamiento y los baños; ahí se nota más la remodelación." },
    { id: "pareja", nombre: "Pareja o persona sola", desc: "Buen precio en una o dos recámaras",
      rec: [1, 2], m2: 60, w: { rec: 30, valor: 40, espacio: 10, listo: 20 },
      partidas: ["cocina", "acabados"],
      porque: "En un apartamento pequeño, cocina y acabados cambian todo el ambiente con poca obra." },
    { id: "renta", nombre: "Compra para alquilar", desc: "Precio por m² bajo y fácil de alquilar",
      rec: [1, 2], m2: 50, w: { rec: 25, valor: 50, amoblado: 15, listo: 10 },
      partidas: ["acabados", "closets"],
      porque: "Pintura, acabados y closets dejan el apartamento presentable para alquilar con la menor inversión. No es asesoría financiera." },
    { id: "llegada", nombre: "Recién llegado", desc: "Amoblado y listo para mudarse",
      rec: [1, 3], m2: 60, w: { rec: 15, valor: 25, amoblado: 35, listo: 25 },
      partidas: ["acabados"],
      porque: "Si necesitas mudarte pronto, conviene una intervención corta: pintura y acabados." }
  ],

  propiedades: []   // las llena datos/anuncios.js
};

/* ---------- Servicios: reparación, mantenimiento, decoración y seguros ---------- */
window.IAB.areasServicio = {
  reparacion: ["Plomería", "Electricidad", "Aire acondicionado", "Cerrajería", "Electrodomésticos", "Filtraciones y humedad", "Carpintería", "Otro"],
  mantenimiento: ["Aire acondicionado", "Pintura", "Limpieza profunda", "Fumigación", "Plomería preventiva", "Revisión eléctrica", "Otro"],
  decoracion: ["Decoración de interiores", "Mobiliario a medida", "Iluminación", "Cortinas y textiles", "Preparar para vender o alquilar (home staging)", "Otro"]
};
// Orientación general sobre coberturas. No es asesoría de seguros: la póliza la recomienda y cotiza un corredor de seguros con licencia.
window.IAB.seguros = [
  { id: "hipoteca", nombre: "Voy a comprar con hipoteca", coberturas: [
    ["Incendio y líneas aliadas", "Cubre la estructura del apartamento. Los bancos suelen exigirlo y pedir que la póliza quede cedida a su favor."],
    ["Vida del deudor", "Salda el préstamo si falta el titular. También suele ser requisito del banco."],
    ["Contenido del hogar", "Muebles, equipos y pertenencias. Es opcional y el banco no lo pide."]
  ] },
  { id: "propietario", nombre: "Soy propietario y vivo en el apartamento", coberturas: [
    ["Incendio y líneas aliadas", "Estructura y acabados del apartamento. La póliza del edificio suele cubrir las áreas comunes, no el interior de cada unidad."],
    ["Contenido del hogar", "Muebles, electrodomésticos y pertenencias, incluido robo según la póliza."],
    ["Responsabilidad civil", "Daños que tu apartamento cause a vecinos o terceros, como una fuga de agua."]
  ] },
  { id: "arrendador", nombre: "Soy propietario y lo alquilo", coberturas: [
    ["Incendio y líneas aliadas", "Estructura y acabados, aunque no vivas allí."],
    ["Responsabilidad civil del arrendador", "Daños a terceros o al inquilino originados en la propiedad."],
    ["Pérdida de rentas", "Compensa el alquiler que dejas de recibir si un siniestro deja el apartamento inhabitable."]
  ] },
  { id: "inquilino", nombre: "Soy inquilino", coberturas: [
    ["Contenido del hogar", "Tus muebles y pertenencias. La póliza del dueño no las cubre."],
    ["Responsabilidad civil del inquilino", "Daños que causes al apartamento alquilado o a los vecinos."]
  ] },
  { id: "obra", nombre: "Voy a remodelar", coberturas: [
    ["Todo riesgo de construcción", "Daños a la obra y a los materiales mientras dura la remodelación."],
    ["Responsabilidad civil del contratista", "Daños a vecinos, áreas comunes o terceros durante los trabajos. Pídele la póliza a quien remodela."]
  ] }
];

/* ---------- Publicar: guía para vender tu propiedad ---------- */
// Orientación general. No es asesoría legal ni fiscal: los documentos e impuestos exactos los confirma un abogado.
window.IAB.guiaVenta = [
  { titulo: "Reúne los documentos", texto: "Escritura o certificado del Registro Público, y los paz y salvo de la propiedad (impuesto de inmueble, agua y cuotas de mantenimiento del edificio). Un abogado te dice cuáles aplican a tu caso.", accion: "legal", boton: "Pedir ayuda legal" },
  { titulo: "Conoce cuánto vale", texto: "Un avalúo profesional te da un valor defendible ante compradores y bancos, y evita publicar muy alto o muy bajo.", accion: "avaluo", boton: "Pedir avalúo" },
  { titulo: "Prepara la propiedad", texto: "Reparaciones pequeñas, pintura y una buena presentación suelen acortar el tiempo de venta. Compara el costo con lo que esperas ganar.", accion: "servicios", boton: "Ver servicios" },
  { titulo: "Publica y elige tu corredor", texto: "Llena la ficha con datos reales y buenas fotos. Tu corredor la revisa, la completa y la publica.", accion: "form", boton: "Ir a la ficha" },
  { titulo: "Visitas y ofertas", texto: "El corredor filtra a los interesados, coordina las visitas y negocia contigo cada oferta." },
  { titulo: "Promesa de compraventa", texto: "Se firma un contrato con el precio, el abono y los plazos. Hazlo revisar por un abogado antes de firmar.", accion: "legal", boton: "Pedir ayuda legal" },
  { titulo: "Escritura y traspaso", texto: "Se firma la escritura ante notario y se inscribe en el Registro Público. Tu abogado calcula los impuestos de la venta y gestiona el traspaso." }
];
