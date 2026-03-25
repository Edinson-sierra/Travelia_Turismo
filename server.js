/**
 * ==========================================================
 * TRAVELAI - BACKEND PRINCIPAL
 * ==========================================================
 */

require("dotenv").config();

const express  = require("express");
const path     = require("path");
const cors     = require("cors");
const session  = require("express-session");

const { createClient } = require("@supabase/supabase-js");
const Groq             = require("groq-sdk");

const app = express();

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

app.use(cors());
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(session({
  secret: "travelai_secret_key",
  resave: false,
  saveUninitialized: false
}));

app.use(express.static(path.join(__dirname, "public")));
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

// ==========================
// LANDING
// ==========================
app.get("/", (req, res) => res.render("landing"));

// ==========================
// LOGIN
// ==========================
app.get("/login", (req, res) => res.render("login", { query: req.query }));

app.post("/login", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.redirect("/login?msg=campos_vacios");

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    if (error.code === "invalid_credentials") return res.redirect("/login?msg=credenciales");
    if (error.code === "email_not_confirmed") return res.redirect("/login?msg=no_confirmado");
    return res.redirect("/login?msg=error");
  }
  req.session.user = { id: data.user.id, email: data.user.email };
  res.redirect("/home");
});

// ==========================
// REGISTRO
// ==========================
app.get("/register", (req, res) => res.render("register", { query: req.query }));

app.post("/register", async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.redirect("/register?msg=campos_vacios");
  if (password.length < 6) return res.redirect("/register?msg=password_corta");

  const { data, error } = await supabase.auth.signUp({ email, password });
  if (error) return res.redirect("/register?msg=error&detalle=" + encodeURIComponent(error.message));

  if (data.user && data.session) {
    req.session.user = { id: data.user.id, email: data.user.email };
    return res.redirect("/home");
  }
  res.redirect("/login?msg=confirma_email");
});

// ==========================
// GOOGLE AUTH
// ==========================
app.get("/auth/google", async (req, res) => {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: "http://localhost:3000/auth/callback",
      queryParams: { access_type: "offline", prompt: "consent" }
    }
  });
  if (error) return res.send("Error Google OAuth: " + error.message);
  res.redirect(data.url);
});

app.get("/auth/callback", async (req, res) => {
  try {
    const { code, error: oauthError } = req.query;
    if (oauthError) return res.redirect("/login?msg=error");

    if (code) {
      const { data, error } = await supabase.auth.exchangeCodeForSession(code);
      if (error) return res.redirect("/login?msg=error");
      req.session.user = { id: data.user.id, email: data.user.email };
      return res.redirect("/home");
    }

    return res.send(`
      <!DOCTYPE html><html><body><p>Autenticando...</p>
      <script>
        const hash = window.location.hash;
        if (hash && hash.includes("access_token")) {
          const p = new URLSearchParams(hash.substring(1));
          fetch("/auth/session", {
            method:"POST", headers:{"Content-Type":"application/json"},
            body: JSON.stringify({ accessToken: p.get("access_token"), refreshToken: p.get("refresh_token") })
          }).then(r=>r.json()).then(d=>{ window.location.href = d.ok ? "/home" : "/login?msg=error"; });
        } else { window.location.href = "/login?msg=error"; }
      <\/script></body></html>
    `);
  } catch (err) {
    res.redirect("/login?msg=error");
  }
});

app.post("/auth/session", async (req, res) => {
  try {
    const { accessToken, refreshToken } = req.body;
    if (!accessToken) return res.json({ ok: false });
    const { data, error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    if (error || !data.user) return res.json({ ok: false });
    req.session.user = { id: data.user.id, email: data.user.email };
    res.json({ ok: true });
  } catch (err) {
    res.json({ ok: false });
  }
});

// ==========================
// HOME
// ==========================
app.get("/home", async (req, res) => {
  if (!req.session.user) return res.redirect("/login");
  const userId = req.session.user.id;

  // ⚠️ Columnas reales en Supabase: user_id, id
  const { count: totalReservas }    = await supabase.from("reservas").select("*", { count: "exact", head: true }).eq("user_id", userId);
  const { count: totalItinerarios } = await supabase.from("itinerarios").select("*", { count: "exact", head: true }).eq("user_id", userId);
  const { data: destinos }          = await supabase.from("destinos").select("*");

  res.render("home", {
    query: req.query,
    user:  req.session.user,
    stats: {
      reservas:    totalReservas    || 0,
      itinerarios: totalItinerarios || 0,
    },
    destinos: destinos || []
  });
});

// ==========================
// EXPLORAR
// ==========================
app.get("/explorar", async (req, res) => {
  try {
    const { data, error } = await supabase.from("destinos").select("*");
    if (error) return res.send("Error cargando destinos");
    res.render("explorar", { destinos: data || [] });
  } catch (err) {
    res.send("Error en explorar");
  }
});

// ==========================
// RESERVA — GET
// ⚠️ Usa user_id e id (nombres estándar en Supabase)
// ==========================
app.get("/reserva", async (req, res) => {
  if (!req.session.user) return res.redirect("/login");
  const userId = req.session.user.id;

  const { data: reservas, error } = await supabase
    .from("reservas")
    .select("*")
    .eq("user_id", userId)
    .order("fecha_inicio", { ascending: false });

  if (error) console.log("❌ Error cargando reservas:", error.message);

  res.render("reserva", {
    lugar:       req.query.nombre       || "",
    lat:         req.query.lat          || "",
    lng:         req.query.lng          || "",
    msg:         req.query.msg          || "",
    fechaInicio: req.query.fecha_inicio || "",
    fechaFin:    req.query.fecha_fin    || "",
    reservas:    reservas || []
  });
});

// ==========================
// RESERVA — POST guardar
// ==========================
app.post("/guardar-reserva", async (req, res) => {
  if (!req.session.user) return res.redirect("/login");

  const { lugar, fecha_inicio, fecha_fin, lat, lng } = req.body;
  const userId = req.session.user.id;

  // Base para preservar el lugar en errores
  const base = `?nombre=${encodeURIComponent(lugar)}&lat=${lat}&lng=${lng}`;

  const hoy    = new Date(); hoy.setHours(0, 0, 0, 0);
  const inicio = new Date(fecha_inicio);
  const fin    = new Date(fecha_fin);

  if (inicio < hoy)  return res.redirect(`/reserva${base}&msg=fecha_error`);
  if (fin <= inicio) return res.redirect(`/reserva${base}&msg=fin_error`);

  const dias = (fin - inicio) / (1000 * 60 * 60 * 24);
  if (dias > 3) return res.redirect(`/reserva${base}&msg=max_dias`);

  // Insertar usando columnas estándar para evitar errores de esquema
  const { error } = await supabase.from("reservas").insert([{
    user_id: userId,
    lugar,
    lat,
    lng,
    fecha_inicio,
    fecha_fin
  }]);

  if (error) {
    console.log("❌ Error guardando reserva:", error.message);
    return res.redirect(`/reserva${base}&msg=error`);
  }

  return res.redirect(`/reserva?nombre=${encodeURIComponent(lugar)}&msg=ok`);
});

// ==========================
// CANCELAR RESERVA — DELETE
// ⚠️ Usa "identificación" como PK y "ID de usuario" para seguridad
// ==========================
app.delete("/cancelar-reserva/:id", async (req, res) => {
  if (!req.session.user) return res.status(401).json({ ok: false });

  const reservaId = req.params.id;
  const userId    = req.session.user.id;

  console.log("🗑️ Cancelando reserva:", reservaId, "usuario:", userId);

  // Verificar que la reserva pertenece al usuario antes de borrar
  const { data: check } = await supabase
    .from("reservas")
    .select("id")
    .eq("id", reservaId)
    .eq("user_id", userId)
    .single();

  if (!check) {
    console.log("❌ Reserva no encontrada o no pertenece al usuario");
    return res.status(404).json({ ok: false, msg: "Reserva no encontrada" });
  }

  const { error } = await supabase
    .from("reservas")
    .delete()
    .eq("id", reservaId)
    .eq("user_id", userId);

  if (error) {
    console.log("❌ Error cancelando:", error.message);
    return res.status(500).json({ ok: false });
  }

  console.log("✅ Reserva cancelada:", reservaId);
  res.json({ ok: true });
});

// ==========================
// MIS RESERVAS
// ==========================
app.get("/mis-reservas", async (req, res) => {
  if (!req.session.user) return res.redirect("/login");
  const userId = req.session.user.id;
  const { data, error } = await supabase.from("reservas").select("*").eq("user_id", userId);
  if (error) return res.send("Error cargando reservas");
  res.render("mis-reservas", { reservas: data || [] });
});

// ==========================
// ITINERARIO
// ==========================
app.get("/itinerario", async (req, res) => {
  if (!req.session.user) return res.redirect("/login");
  const userId = req.session.user.id;

  const { data: itinerarios } = await supabase
    .from("itinerarios")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  res.render("itinerario", {
    user:        req.session.user,
    itinerarios: itinerarios || []
  });
});

app.post("/guardar-itinerario", async (req, res) => {
  if (!req.session.user) return res.redirect("/login");
  const userId = req.session.user.id;
  const { titulo, destino, descripcion, fecha_inicio, fecha_fin, actividades } = req.body;

  if (!titulo || !destino || !fecha_inicio || !fecha_fin) {
    return res.redirect("/itinerario?msg=campos_vacios");
  }

  const { error } = await supabase.from("itinerarios").insert([{
    user_id: userId,
    titulo,
    destino,
    descripcion: descripcion || "",
    fecha_inicio,
    fecha_fin,
    actividades: actividades || ""
  }]);

  if (error) {
    console.log("❌ Error guardando itinerario:", error.message);
    return res.redirect("/itinerario?msg=error");
  }

  return res.redirect("/itinerario?msg=ok");
});

app.delete("/eliminar-itinerario/:id", async (req, res) => {
  if (!req.session.user) return res.status(401).json({ ok: false });
  const userId = req.session.user.id;
  const { id } = req.params;

  const { error } = await supabase
    .from("itinerarios")
    .delete()
    .eq("id", id)
    .eq("user_id", userId);

  if (error) {
    console.log("❌ Error eliminando itinerario:", error.message);
    return res.status(500).json({ ok: false });
  }
  res.json({ ok: true });
});

// ==========================
// OTRAS VISTAS
// ==========================
app.get("/perfil",  (req, res) => res.render("perfil"));
app.get("/chatbot", (req, res) => res.render("chatbot"));
app.get("/mapa",    async (req, res) => {
  try {
    const { data } = await supabase.from("destinos").select("*");
    res.render("mapa", { destinos: data || [] });
  } catch (err) { res.send("Error en mapa"); }
});

// ==========================
// LOGOUT
// ==========================
app.get("/logout", async (req, res) => {
  await supabase.auth.signOut();
  req.session.destroy(() => res.redirect("/"));
});

// ==========================
// IA — HISTORIAL
// ==========================
async function cargarHistorial(userId) {
  const { data, error } = await supabase
    .from("mensajes_chat")
    .select("role, content")
    .eq("user_id", userId)
    .order("created_at", { ascending: true })
    .limit(20);
  if (error) return [];
  return data || [];
}

async function guardarMensaje(userId, role, content) {
  const { error } = await supabase.from("mensajes_chat").insert([{ user_id: userId, role, content }]);
  if (error) console.log("❌ guardarMensaje:", error.message);
}

// ==========================
// IA — GROQ
// ==========================
async function detectarIntencion(mensaje) {
  const r = await groq.chat.completions.create({
    model: "llama-3.3-70b-versatile", max_tokens: 20,
    messages: [
      { role: "system", content: `Eres un clasificador de intenciones para una app de turismo. Responde ÚNICAMENTE con: BUSCAR_DESTINO, VER_ESTADISTICAS, CREAR_ITINERARIO, HACER_RESERVA, PREGUNTA_SISTEMA, GENERAL` },
      { role: "user", content: mensaje }
    ]
  });
  return r.choices[0].message.content.trim().toUpperCase();
}

async function respuestaGeneral(historial) {
  const r = await groq.chat.completions.create({
    model: "llama-3.3-70b-versatile",
    messages: [
      { role: "system", content: `Eres TravelBot, asistente inteligente de TravelAI. Ayudas a planificar viajes, crear itinerarios, hacer reservas y explorar destinos. Responde en español, de forma amigable y concisa. Usa emojis ocasionalmente.` },
      ...historial
    ]
  });
  return r.choices[0].message.content;
}

async function respuestaBuscarDestino(mensaje, historial) {
  const r = await groq.chat.completions.create({
    model: "llama-3.3-70b-versatile",
    messages: [
      { role: "system", content: `Eres TravelBot, experto en turismo mundial. Responde con:\n1. 🌍 Descripción del destino (2-3 líneas)\n2. 🏖️ Top 3 lugares que visitar\n3. 🍽️ Gastronomía típica\n4. 📅 Mejor época para visitar\n5. 💡 Un consejo práctico\n\nAl final incluye SIEMPRE:\n👉 ¿Quieres que te lo busque en el mapa? Escribe: *explorar [nombre del destino]*` },
      ...historial
    ]
  });
  return r.choices[0].message.content;
}

async function respuestaEstadisticas(userId) {
  try {
    const { count: totalReservas }     = await supabase.from("reservas").select("*", { count: "exact", head: true }).eq("ID de usuario", userId);
    const { count: totalItinerarios }  = await supabase.from("itinerarios").select("*", { count: "exact", head: true }).eq("ID de usuario", userId);
    const { data: ultimasReservas }    = await supabase.from("reservas").select("lugar, fecha_inicio, fecha_fin, estado").eq("ID de usuario", userId).order("created_at", { ascending: false }).limit(5);
    const { data: todosLugares }       = await supabase.from("reservas").select("lugar").eq("ID de usuario", userId);

    const conteoPorLugar = {};
    todosLugares?.forEach(r => { conteoPorLugar[r.lugar] = (conteoPorLugar[r.lugar] || 0) + 1; });
    const destinoFavorito = Object.entries(conteoPorLugar).sort((a, b) => b[1] - a[1])[0];

    const hoy = new Date().toISOString().split("T")[0];
    const { data: proximaReserva } = await supabase.from("reservas").select("lugar, fecha_inicio, fecha_fin").eq("ID de usuario", userId).gte("fecha_inicio", hoy).order("fecha_inicio", { ascending: true }).limit(1);

    const resumen = `
ESTADÍSTICAS:
- Reservas totales: ${totalReservas || 0}
- Itinerarios creados: ${totalItinerarios || 0}
- Próximo viaje: ${proximaReserva?.[0] ? `${proximaReserva[0].lugar} (${proximaReserva[0].fecha_inicio} → ${proximaReserva[0].fecha_fin})` : "ninguno"}
- Destino favorito: ${destinoFavorito ? `${destinoFavorito[0]} (${destinoFavorito[1]} veces)` : "sin datos"}
- Últimas reservas: ${ultimasReservas?.map(r => `${r.lugar}`).join(", ") || "ninguna"}
    `;

    const r = await groq.chat.completions.create({
      model: "llama-3.3-70b-versatile",
      messages: [
        { role: "system", content: `Eres TravelBot. Presenta estas estadísticas de viaje de forma visual y amigable con emojis. Máximo 250 palabras.` },
        { role: "user", content: resumen }
      ]
    });
    return r.choices[0].message.content;
  } catch (err) {
    return "Hubo un error obteniendo tus estadísticas. Intenta de nuevo.";
  }
}

async function respuestaSistema(historial) {
  const r = await groq.chat.completions.create({
    model: "llama-3.3-70b-versatile",
    messages: [
      { role: "system", content: `Eres TravelBot, asistente de soporte de TravelAI.\nFunciones:\n- 🗺️ EXPLORAR: Mapa interactivo\n- 📅 ITINERARIO: Crear planes de viaje\n- 🏨 RESERVAS: Reservar destinos (máx 3 días)\n- 🤖 CHATBOT: Buscar destinos y ayuda\n- 👤 PERFIL: Información personal` },
      ...historial
    ]
  });
  return r.choices[0].message.content;
}

// ==========================
// GOOGLE PLACES
// ==========================
const fetch = require("node-fetch");

async function buscarInfoLugar(destino) {
  try {
    const key = process.env.GOOGLE_MAPS_KEY;
    const searchUrl  = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(destino + " turismo")}&key=${key}&language=es`;
    const searchRes  = await fetch(searchUrl);
    const searchData = await searchRes.json();
    if (!searchData.results || searchData.results.length === 0) return null;

    const lugar   = searchData.results[0];
    const placeId = lugar.place_id;

    const detailsUrl  = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${placeId}&fields=name,rating,formatted_address,opening_hours,photos,reviews,geometry,user_ratings_total&key=${key}&language=es`;
    const detailsRes  = await fetch(detailsUrl);
    const detailsData = await detailsRes.json();
    const detalles    = detailsData.result;

    let clima = null;
    if (detalles?.geometry?.location) {
      const { lat, lng } = detalles.geometry.location;
      const climaRes  = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current_weather=true&timezone=auto`);
      const climaData = await climaRes.json();
      if (climaData.current_weather) {
        const descripciones = { 0:"☀️ Despejado", 1:"🌤️ Mayormente despejado", 2:"⛅ Parcialmente nublado", 3:"☁️ Nublado", 61:"🌧️ Lluvia ligera", 80:"🌦️ Chubascos", 95:"⛈️ Tormenta" };
        clima = { temperatura: climaData.current_weather.temperature, descripcion: descripciones[climaData.current_weather.weathercode] || "🌡️ Variable" };
      }
    }

    let fotoUrl = null;
    if (detalles?.photos?.length > 0) {
      fotoUrl = `https://maps.googleapis.com/maps/api/place/photo?maxwidth=600&photo_reference=${detalles.photos[0].photo_reference}&key=${key}`;
    }

    return {
      nombre:       detalles?.name || destino,
      direccion:    detalles?.formatted_address || "No disponible",
      rating:       detalles?.rating || null,
      totalReseñas: detalles?.user_ratings_total || 0,
      fotoUrl, placeId,
      lat: detalles?.geometry?.location?.lat,
      lng: detalles?.geometry?.location?.lng,
      clima,
      reseña: detalles?.reviews?.[0]?.text || null
    };
  } catch (err) {
    console.log("❌ Error Google Places:", err);
    return null;
  }
}

// ==========================
// ENDPOINT CHAT
// ==========================
app.post("/api/chat", async (req, res) => {
  try {
    const { mensaje } = req.body;
    const userId      = req.session?.user?.id || "anonimo";
    const historial   = await cargarHistorial(userId);
    await guardarMensaje(userId, "user", mensaje);

    const intencion = await detectarIntencion(mensaje);
    const historialConMensaje = [...historial, { role: "user", content: mensaje }];

    let textoRespuesta = "";
    let accion         = null;

    switch (intencion) {
      case "BUSCAR_DESTINO": {
        textoRespuesta = await respuestaBuscarDestino(mensaje, historialConMensaje);
        const lugarInfo = await buscarInfoLugar(mensaje);
        accion = lugarInfo ? { tipo: "INFO_DESTINO", datos: lugarInfo } : { tipo: "BUSCAR_DESTINO" };
        break;
      }
      case "VER_ESTADISTICAS":
        textoRespuesta = userId === "anonimo" ? "Para ver tus estadísticas necesitas iniciar sesión 🔐" : await respuestaEstadisticas(userId);
        accion = { tipo: "VER_ESTADISTICAS" };
        break;
      case "CREAR_ITINERARIO":
        textoRespuesta = await respuestaGeneral(historialConMensaje);
        accion = { tipo: "REDIRIGIR", url: "/itinerario" };
        break;
      case "HACER_RESERVA":
        textoRespuesta = await respuestaGeneral(historialConMensaje);
        accion = { tipo: "REDIRIGIR", url: "/reserva" };
        break;
      case "PREGUNTA_SISTEMA":
        textoRespuesta = await respuestaSistema(historialConMensaje);
        break;
      default:
        textoRespuesta = await respuestaGeneral(historialConMensaje);
    }

    const matchExplorar = mensaje.toLowerCase().match(/explorar (.+)/);
    if (matchExplorar) {
      accion = { tipo: "EXPLORAR_DESTINO", destino: matchExplorar[1].trim() };
      textoRespuesta = `🗺️ ¡Perfecto! Buscando **${matchExplorar[1].trim()}** en el mapa...`;
    }

    await guardarMensaje(userId, "assistant", textoRespuesta);
    res.json({ respuesta: textoRespuesta, accion });
  } catch (err) {
    console.log("❌ Error /api/chat:", err);
    res.status(500).json({ respuesta: "Error conectando con la IA. Intenta de nuevo." });
  }
});

app.get("/api/chat/historial", async (req, res) => {
  if (!req.session.user) return res.json([]);
  res.json(await cargarHistorial(req.session.user.id));
});

app.delete("/api/chat/historial", async (req, res) => {
  if (!req.session.user) return res.status(401).json({ ok: false });
  const { error } = await supabase.from("mensajes_chat").delete().eq("user_id", req.session.user.id);
  if (error) return res.status(500).json({ ok: false });
  res.json({ ok: true });
});

// ==========================
// REPORTE
// ==========================
app.get("/api/reporte", async (req, res) => {
  if (!req.session.user) return res.status(401).json({ error: "No autenticado" });
  const userId = req.session.user.id;
  try {
    const { data: reservas }    = await supabase.from("reservas").select("*").eq("ID de usuario", userId).order("created_at", { ascending: false });
    const { data: itinerarios } = await supabase.from("itinerarios").select("*").eq("ID de usuario", userId).order("created_at", { ascending: false });
    const { data: destinos }    = await supabase.from("destinos").select("nombre, pais, precio, categoria");

    const diasViajados = reservas?.reduce((acc, r) => acc + Math.ceil((new Date(r.fecha_fin) - new Date(r.fecha_inicio)) / (1000 * 60 * 60 * 24)), 0);
    const lugaresFrecuentes = reservas?.reduce((acc, r) => { acc[r.lugar] = (acc[r.lugar] || 0) + 1; return acc; }, {});

    res.json({
      resumen: { totalReservas: reservas?.length || 0, totalItinerarios: itinerarios?.length || 0, totalDestinos: destinos?.length || 0, diasViajados: diasViajados || 0 },
      lugaresFrecuentes: lugaresFrecuentes || {},
      ultimasReservas:    reservas?.slice(0, 5) || [],
      ultimosItinerarios: itinerarios?.slice(0, 5) || [],
      destinosDisponibles: destinos || []
    });
  } catch (err) {
    res.status(500).json({ error: "Error generando reporte" });
  }
});

// ==========================
// SERVIDOR
// ==========================
app.listen(3000, () => {
  console.log("🔥 TravelAI corriendo en http://localhost:3000");
});
