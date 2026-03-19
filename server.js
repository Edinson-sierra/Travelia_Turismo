require("dotenv").config();

const express = require("express");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");
const session = require("express-session");

const app = express();

// ==========================
// CONFIGURACIÓN
// ==========================

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(session({
  secret: "travelai_secret_key",
  resave: false,
  saveUninitialized: false
}));

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(express.static(path.join(__dirname, "public")));

// ==========================
// SUPABASE
// ==========================

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

// ==========================
// LANDING
// ==========================

app.get("/", (req, res) => {
  res.render("landing");
});

// ==========================
// LOGIN
// ==========================

app.get("/login", (req, res) => {
  res.render("login");
});

app.post("/login", async (req, res) => {

  const { email, password } = req.body;

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password
  });

  if (error) {
    return res.send("Error al iniciar sesión: " + error.message);
  }

  req.session.user = {
    id: data.user.id,
    email: data.user.email
  };

  res.redirect("/home");

});

// ==========================
// GOOGLE LOGIN / REGISTRO
// ==========================

app.get("/auth/google", async (req, res) => {

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: "http://localhost:3000/auth/callback"
    }
  });

  if (error) {
    return res.send("Error Google OAuth: " + error.message);
  }

  res.redirect(data.url);

});

// ==========================
// CALLBACK OAUTH
// ==========================

app.get("/auth/callback", async (req, res) => {

  try {

    const { code } = req.query;

    if (!code) {
      console.log("❌ No llegó el code de OAuth");
      return res.redirect("/login");
    }

    const { data, error } = await supabase.auth.exchangeCodeForSession(code);

    if (error) {
      console.log(error);
      return res.send("Error OAuth: " + error.message);
    }

    const user = data.user;

    req.session.user = {
      id: user.id,
      email: user.email
    };

    console.log("✅ Usuario logueado:", user.email);

    res.redirect("/home");

  } catch (err) {

    console.log("Error callback:", err);
    res.redirect("/login");

  }

});

// ==========================
// REGISTRO
// ==========================

app.get("/register", (req, res) => {
  res.render("register");
});

app.post("/register", async (req, res) => {

  const { email, password } = req.body;

  const { error } = await supabase.auth.signUp({
    email,
    password
  });

  if (error) {
    return res.send("Error al registrar: " + error.message);
  }

  res.redirect("/login");

});

// ==========================
// HOME PROTEGIDO
// ==========================

app.get("/home", async (req, res) => {

  if (!req.session.user) {
    return res.redirect("/login");
  }

  const userId = req.session.user.id;

  const { count: totalDestinos } = await supabase
    .from("destinos")
    .select("*", { count: "exact", head: true });

  const { count: totalReservas } = await supabase
    .from("reservas")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId);

  const { count: totalItinerarios } = await supabase
    .from("itinerarios")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId);

  const { data: destinos } = await supabase
    .from("destinos")
    .select("*");

  res.render("home", {
    query: req.query,
    user: req.session.user,
    stats: {
      destinos: totalDestinos || 0,
      reservas: totalReservas || 0,
      itinerarios: totalItinerarios || 0,
      recomendaciones: 0
    },
    destinos: destinos || []
  });

});

// ==========================
// EXPLORAR DESTINOS
// ==========================

app.get("/explorar", async (req, res) => {

  try {

    const { data: destinos, error } = await supabase
      .from("destinos")
      .select("*");

    if (error) {
      console.log(error);
      return res.send("Error cargando destinos");
    }

    res.render("explorar", {
      destinos: destinos || []
    });

  } catch (err) {

    console.log(err);
    res.send("Error cargando explorar");

  }

});

// ==========================
// RESERVA (EDITADO)
// ==========================

app.get("/reserva", (req, res) => {

  if (!req.session.user) {
    return res.redirect("/login");
  }

  res.render("reserva", {
    lugar: req.query.nombre || "",
    lat: req.query.lat || "",
    lng: req.query.lng || "",
    msg: req.query.msg || ""
  });

});

// ==========================
// GUARDAR RESERVA (EDITADO 🔥)
// ==========================

app.post("/guardar-reserva", async (req, res) => {

  const { lugar, fecha_inicio, fecha_fin, lat, lng } = req.body;
  const userId = req.session.user.id;

  const hoy = new Date();
  hoy.setHours(0,0,0,0);

  const inicio = new Date(fecha_inicio);
  const fin = new Date(fecha_fin);

  if (inicio < hoy) {
    return res.redirect("/reserva?msg=fecha_error");
  }

  if (fin <= inicio) {
    return res.redirect("/reserva?msg=fin_error");
  }

  const dias = (fin - inicio) / (1000 * 60 * 60 * 24);

  if (dias > 3) {
    return res.redirect("/reserva?msg=max_dias");
  }

  const { error } = await supabase
    .from("reservas")
    .insert([
      {
        user_id: userId,
        lugar: lugar,
        lat: lat,
        lng: lng,
        fecha_inicio,
        fecha_fin
      }
    ]);

  if (error) {
    console.log(error);
    return res.redirect("/reserva?msg=error");
  }

  return res.redirect("/reserva?msg=ok");

});

// ==========================
// MIS RESERVAS (NUEVO 🔥)
// ==========================

app.get("/mis-reservas", async (req, res) => {

  if (!req.session.user) {
    return res.redirect("/login");
  }

  const userId = req.session.user.id;

  const { data, error } = await supabase
    .from("reservas")
    .select("*")
    .eq("user_id", userId);

  if (error) {
    console.log(error);
    return res.send("Error cargando reservas");
  }

  res.render("mis-reservas", {
    reservas: data || []
  });

});

// ==========================
// OTRAS VISTAS
// ==========================

app.get("/itinerario",(req,res)=>{
res.render("itinerario")
})

app.get("/perfil",(req,res)=>{
res.render("perfil")
})

app.get("/chatbot",(req,res)=>{
res.render("chatbot")
})

// ==========================
// HOME (SEGUNDA RUTA)
// ==========================

app.get("/home", async (req, res) => {

  if (!req.session.user) {
    return res.redirect("/login");
  }

  const userId = req.session.user.id;

  const { count: totalDestinos } = await supabase
    .from("destinos")
    .select("*", { count: "exact", head: true });

  const { count: totalReservas } = await supabase
    .from("reservas")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId);

  const { count: totalItinerarios } = await supabase
    .from("itinerarios")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId);

  res.render("home", {
    query: req.query,
    user: req.session.user,
    stats: {
      destinos: totalDestinos || 0,
      reservas: totalReservas || 0,
      itinerarios: totalItinerarios || 0,
      recomendaciones: 0
    }
  });

});

// ==========================
// LOGOUT
// ==========================

app.get("/logout", async (req, res) => {

  await supabase.auth.signOut();

  req.session.destroy(() => {
    res.redirect("/");
  });

});

// ==========================
// SERVIDOR
// ==========================

app.listen(3000, () => {
  console.log("🔥 TravelAI corriendo en http://localhost:3000");
});