const express = require('express');
const session = require('express-session');
const path = require('path');
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { pool, probarConexion } = require('./config/db');
const { requiereAutenticacion, requiereRol } = require('./middlewares/auth');
const authRoutes = require('./routes/authRoutes');
const adminRoutes = require('./routes/adminRoutes');
const clinicaRoutes = require('./routes/clinicaRoutes');
const pacienteRoutes = require('./routes/pacienteRoutes');
const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Configuración de vistas EJS
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Middlewares de lectura de datos y archivos estáticos
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Configuración de sesión
app.use(
  session({
    secret: process.env.SESSION_SECRET || 'secreto_temporal',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      maxAge: 1000 * 60 * 60 * 4 // 4 horas
    }
  })
);

// Redirección central según rol autenticado
app.get('/dashboard', requiereAutenticacion, async (req, res) => {
  const rol = String(req.session.usuario?.rol || '').toLowerCase();

  if (rol === 'admin') {
    return res.redirect('/admin/dashboard');
  }

  if (rol === 'paciente') {
    return res.redirect('/mi-expediente');
  }

  if (rol === 'paciente') {
  await pool.query(
    `INSERT INTO pacientes (id_usuario, telefono, fecha_nacimiento, contacto_emergencia)
     VALUES (?, ?, ?, ?)`,
    [nuevoUsuarioId, telefono, fechaNacimiento, 'No registrado']
  );
}

  try {
    const [[conteos]] = await pool.query(`
      SELECT
        (SELECT COUNT(*) FROM pacientes) AS total_pacientes,
        (SELECT COUNT(*) FROM citas WHERE estado IN ('programada', 'confirmada') AND fecha_hora >= NOW()) AS citas_pendientes,
        (SELECT COALESCE(SUM(costo_final), 0) FROM atenciones) AS ingresos_registrados,
        (SELECT COALESCE(AVG(costo_final), 0) FROM atenciones) AS ticket_promedio
    `);

    const [proximasCitas] = await pool.query(`
      SELECT *
      FROM vista_proximas_citas
      WHERE estado IN ('programada', 'confirmada')
      ORDER BY fecha_hora ASC
      LIMIT 10
    `);

    return res.render('panel_clinico', {
      usuario: req.session.usuario,
      conteos,
      proximasCitas
    });
  } catch (error) {
    console.error('Error en dashboard:', error);
    return res.status(500).render('error', {
      titulo: 'Error al cargar panel',
      mensaje: 'No se pudo consultar la información de la base de datos.'
    });
  }
});

// Ver fotos, radiografías y archivos clínicos guardados en contenido_blob
app.get('/archivos-clinicos/:id_archivo', requiereAutenticacion, async (req, res) => {
  const idArchivo = Number(req.params.id_archivo);
  const idUsuario = req.session.usuario?.id_usuario ?? req.session.usuario?.id;
  const rol = String(req.session.usuario?.rol || '').toLowerCase();

  if (!Number.isInteger(idArchivo) || idArchivo <= 0) {
    return res.status(400).send('ID de archivo inválido.');
  }

  try {
    const [[archivo]] = await pool.query(
      `SELECT ac.id_archivo, ac.id_paciente, ac.nombre_original, ac.tipo_mime, ac.contenido_blob,
              p.id_usuario AS id_usuario_paciente
       FROM archivos_clinicos ac
       INNER JOIN pacientes p ON p.id_paciente = ac.id_paciente
       WHERE ac.id_archivo = ?
       LIMIT 1`,
      [idArchivo]
    );

    // Ver el detalle / expediente de UNA consulta específica (doctor, admin, recepcionista o el propio paciente)
app.get('/consultas/:id_cita', requiereAutenticacion, async (req, res) => {
  const idCita = Number(req.params.id_cita);
  const idUsuario = req.session.usuario?.id_usuario ?? req.session.usuario?.id;
  const rol = String(req.session.usuario?.rol || '').toLowerCase();

  if (!Number.isInteger(idCita) || idCita <= 0) {
    return res.status(400).render('error', {
      titulo: 'Consulta inválida',
      mensaje: 'El identificador de la consulta no es válido.'
    });
  }

  try {
    const [[cita]] = await pool.query(
      `SELECT c.*,
              t.nombre AS nombre_tratamiento,
              uo.nombre_completo AS nombre_odontologo,
              p.id_paciente, p.id_usuario AS id_usuario_paciente, p.fecha_nacimiento,
              p.telefono, p.contacto_emergencia, p.alergias, p.antecedentes_medicos,
              p.fecha_inicio_ortodoncia,
              up.nombre_completo AS nombre_paciente, up.correo AS correo_paciente
       FROM citas c
       INNER JOIN pacientes p ON p.id_paciente = c.id_paciente
       INNER JOIN usuarios up ON up.id_usuario = p.id_usuario
       LEFT JOIN tratamientos t ON t.id_tratamiento = c.id_tratamiento
       LEFT JOIN odontologos o ON o.id_odontologo = c.id_odontologo
       LEFT JOIN usuarios uo ON uo.id_usuario = o.id_usuario
       WHERE c.id_cita = ?
       LIMIT 1`,
      [idCita]
    );

    if (!cita) {
      return res.status(404).render('error', {
        titulo: 'Consulta no encontrada',
        mensaje: 'No se encontró la consulta solicitada.'
      });
    }

    const esPersonal = ['admin', 'odontologo', 'recepcionista'].includes(rol);
    const esDuenioPaciente = Number(cita.id_usuario_paciente) === Number(idUsuario);

    if (!esPersonal && !esDuenioPaciente) {
      return res.status(403).render('error', {
        titulo: 'Acceso denegado',
        mensaje: 'No tienes permiso para ver esta consulta.'
      });
    }

    const [[atencion]] = await pool.query(
      `SELECT *
       FROM atenciones
       WHERE id_cita = ?
       ORDER BY fecha_atencion DESC
       LIMIT 1`,
      [idCita]
    );

    // Archivos clínicos del paciente (marcando los subidos el mismo día de la cita/atención)
    const [archivos] = await pool.query(
      `SELECT id_archivo, id_paciente, nombre_original, tipo_mime,
              tamano_bytes, descripcion, subido_en,
              CASE
                WHEN DATE(subido_en) = DATE(?) THEN 1
                ELSE 0
              END AS es_de_esta_fecha
       FROM archivos_clinicos
       WHERE id_paciente = ?
       ORDER BY es_de_esta_fecha DESC, subido_en DESC`,
      [cita.fecha_hora, cita.id_paciente]
    );

    const volverUrl = esPersonal
      ? `/pacientes/${cita.id_paciente}/expediente`
      : '/mi-expediente';

    return res.render('detalle_consulta', {
      titulo: `Consulta #${cita.id_cita} — ${cita.nombre_paciente}`,
      usuario: req.session.usuario,
      cita,
      atencion: atencion || null,
      archivos,
      volverUrl,
      esPersonal
    });
  } catch (err) {
    console.error('Error en GET /consultas/:id_cita:', err);
    return res.status(500).render('error', {
      titulo: 'Error al cargar consulta',
      mensaje: 'Ocurrió un error al obtener el expediente de esta consulta.'
    });
  }
});

    if (!archivo) {
      return res.status(404).send('Archivo no encontrado.');
    }

    const esPersonal = ['admin', 'odontologo', 'recepcionista'].includes(rol);
    const esDuenioPaciente = Number(archivo.id_usuario_paciente) === Number(idUsuario);

    if (!esPersonal && !esDuenioPaciente) {
      return res.status(403).send('No tienes permiso para ver este archivo.');
    }

    res.setHeader('Content-Disposition', `inline; filename="${archivo.nombre_original}"`);
    return res.type(archivo.tipo_mime || 'application/octet-stream').send(archivo.contenido_blob);
  } catch (err) {
    console.error('Error en GET /archivos-clinicos/:id_archivo:', err);
    return res.status(500).send('Error al cargar el archivo clínico.');
  }
});

// Expediente completo de un paciente para odontólogo / admin / recepcionista
app.get(
  '/pacientes/:id_paciente/expediente',
  requiereAutenticacion,
  requiereRol('admin', 'odontologo', 'recepcionista'),
  async (req, res) => {
    const idPaciente = Number(req.params.id_paciente);
    if (!Number.isInteger(idPaciente) || idPaciente <= 0) {
      return res.status(400).render('error', {
        titulo: 'Paciente inválido',
        mensaje: 'El identificador del paciente no es válido.'
      });
    }

    try {
      const [[paciente]] = await pool.query(
        `SELECT p.*, u.nombre_completo, u.correo
         FROM pacientes p
         INNER JOIN usuarios u ON u.id_usuario = p.id_usuario
         WHERE p.id_paciente = ?
         LIMIT 1`,
        [idPaciente]
      );

      if (!paciente) {
        return res.status(404).render('error', {
          titulo: 'Paciente no encontrado',
          mensaje: 'No existe un paciente con ese ID.'
        });
      }

      const [citas] = await pool.query(
        `SELECT c.*,
                t.nombre AS nombre_tratamiento,
                uo.nombre_completo AS nombre_odontologo
         FROM citas c
         LEFT JOIN tratamientos t ON t.id_tratamiento = c.id_tratamiento
         LEFT JOIN odontologos o ON o.id_odontologo = c.id_odontologo
         LEFT JOIN usuarios uo ON uo.id_usuario = o.id_usuario
         WHERE c.id_paciente = ?
         ORDER BY c.fecha_hora DESC`,
        [idPaciente]
      );

      const [atenciones] = await pool.query(
        `SELECT a.*,
                t.nombre AS nombre_tratamiento,
                uo.nombre_completo AS nombre_odontologo
         FROM atenciones a
         LEFT JOIN tratamientos t ON t.id_tratamiento = a.id_tratamiento
         LEFT JOIN odontologos o ON o.id_odontologo = a.id_odontologo
         LEFT JOIN usuarios uo ON uo.id_usuario = o.id_usuario
         WHERE a.id_paciente = ?
         ORDER BY a.fecha_atencion DESC`,
        [idPaciente]
      );

      const [archivos] = await pool.query(
        `SELECT ac.id_archivo, ac.id_paciente, ac.subido_por, ac.nombre_original,
                ac.tipo_mime, ac.tamano_bytes, ac.descripcion, ac.subido_en,
                us.nombre_completo AS subido_por_nombre
         FROM archivos_clinicos ac
         LEFT JOIN usuarios us ON us.id_usuario = ac.subido_por
         WHERE ac.id_paciente = ?
         ORDER BY ac.subido_en DESC`,
        [idPaciente]
      );

      return res.render('mi_expediente', {
        titulo: `Expediente — ${paciente.nombre_completo}`,
        usuario: req.session.usuario,
        paciente,
        proximaCita: null,
        citas,
        atenciones,
        archivos,
        volverUrl: '/operacion',
        esVistaPaciente: false
      });
    } catch (err) {
      console.error('Error en GET /pacientes/:id_paciente/expediente:', err);
      return res.status(500).render('error', {
        titulo: 'Error al cargar expediente',
        mensaje: 'Ocurrió un error al consultar el historial del paciente.'
      });
    }
  }
);

// Expediente completo + próxima cita para el paciente autenticado
app.get('/mi-expediente', requiereAutenticacion, async (req, res) => {
  const idUsuario = req.session.usuario?.id_usuario ?? req.session.usuario?.id;

  try {
    const [[paciente]] = await pool.query(
      `SELECT p.*, u.nombre_completo, u.correo
       FROM pacientes p
       INNER JOIN usuarios u ON u.id_usuario = p.id_usuario
       WHERE p.id_usuario = ?
       LIMIT 1`,
      [idUsuario]
    );

    if (!paciente) {
      return res.render('mi_expediente', {
        titulo: 'Mi expediente — Aldentista',
        usuario: req.session.usuario,
        paciente: null,
        proximaCita: null,
        citas: [],
        atenciones: [],
        archivos: [],
        volverUrl: '/mi-expediente',
        esVistaPaciente: true
      });
    }

    const [[proximaCita]] = await pool.query(
      `SELECT c.*,
              t.nombre AS nombre_tratamiento,
              uo.nombre_completo AS nombre_odontologo
       FROM citas c
       LEFT JOIN tratamientos t ON t.id_tratamiento = c.id_tratamiento
       LEFT JOIN odontologos o ON o.id_odontologo = c.id_odontologo
       LEFT JOIN usuarios uo ON uo.id_usuario = o.id_usuario
       WHERE c.id_paciente = ?
         AND c.fecha_hora >= NOW()
         AND c.estado IN ('programada', 'confirmada')
       ORDER BY c.fecha_hora ASC
       LIMIT 1`,
      [paciente.id_paciente]
    );

    const [citas] = await pool.query(
      `SELECT c.*,
              t.nombre AS nombre_tratamiento,
              uo.nombre_completo AS nombre_odontologo
       FROM citas c
       LEFT JOIN tratamientos t ON t.id_tratamiento = c.id_tratamiento
       LEFT JOIN odontologos o ON o.id_odontologo = c.id_odontologo
       LEFT JOIN usuarios uo ON uo.id_usuario = o.id_usuario
       WHERE c.id_paciente = ?
       ORDER BY c.fecha_hora DESC`,
      [paciente.id_paciente]
    );

    const [atenciones] = await pool.query(
      `SELECT a.*,
              t.nombre AS nombre_tratamiento,
              uo.nombre_completo AS nombre_odontologo
       FROM atenciones a
       LEFT JOIN tratamientos t ON t.id_tratamiento = a.id_tratamiento
       LEFT JOIN odontologos o ON o.id_odontologo = a.id_odontologo
       LEFT JOIN usuarios uo ON uo.id_usuario = o.id_usuario
       WHERE a.id_paciente = ?
       ORDER BY a.fecha_atencion DESC`,
      [paciente.id_paciente]
    );

    const [archivos] = await pool.query(
      `SELECT id_archivo, id_paciente, nombre_original, tipo_mime,
              tamano_bytes, descripcion, subido_en
       FROM archivos_clinicos
       WHERE id_paciente = ?
       ORDER BY subido_en DESC`,
      [paciente.id_paciente]
    );

    return res.render('mi_expediente', {
      titulo: 'Mi expediente — Aldentista',
      usuario: req.session.usuario,
      paciente,
      proximaCita: proximaCita || null,
      citas,
      atenciones,
      archivos,
      volverUrl: '/mi-expediente',
      esVistaPaciente: true
    });
  } catch (err) {
    console.error('Error en GET /mi-expediente:', err);
    return res.status(500).render('error', {
      titulo: 'Error',
      mensaje: 'No se pudo cargar tu expediente.'
    });
  }
});

app.post('/cambiar-password', requiereAutenticacion, async (req, res) => {
  const idUsuario = req.session.usuario?.id_usuario ?? req.session.usuario?.id;
  const passwordActual = String(req.body.password_actual || '');
  const passwordNueva = String(req.body.password_nueva || '');
  const passwordConfirmar = String(req.body.password_confirmar || '');

  try {
    if (!passwordActual || !passwordNueva) {
      throw new Error('Completa tu contraseña actual y la nueva.');
    }
    if (passwordNueva.length < 6) {
      throw new Error('La nueva contraseña debe tener al menos 6 caracteres.');
    }
    if (passwordNueva !== passwordConfirmar) {
      throw new Error('La nueva contraseña y su confirmación no coinciden.');
    }

    const [[usuarioDb]] = await pool.query(
      'SELECT id_usuario, password_hash FROM usuarios WHERE id_usuario = ? LIMIT 1',
      [idUsuario]
    );

    if (!usuarioDb) {
      return res.status(404).send('Usuario no encontrado.');
    }

    const valida = await bcrypt.compare(passwordActual, usuarioDb.password_hash);
    if (!valida) {
      return res.status(400).send('La contraseña actual es incorrecta.');
    }

    const nuevoHash = await bcrypt.hash(passwordNueva, 10);
    await pool.query(
      'UPDATE usuarios SET password_hash = ? WHERE id_usuario = ?',
      [nuevoHash, idUsuario]
    );

    return res.send('Contraseña actualizada correctamente.');
  } catch (err) {
    console.error('Error al cambiar contraseña:', err);
    return res.status(400).send(err.message || 'No se pudo cambiar la contraseña.');
  }
});

// Routers modulares
app.use('/', authRoutes);
app.use('/admin', adminRoutes);
app.use('/', clinicaRoutes);
app.use('/', pacienteRoutes);

app.get('/consultas/:id_cita', requiereAutenticacion, async (req, res) => {
  const idCita = Number(req.params.id_cita);
  const idUsuario = req.session.usuario?.id_usuario ?? req.session.usuario?.id;
  const rol = String(req.session.usuario?.rol || '').toLowerCase();

  if (!Number.isInteger(idCita) || idCita <= 0) {
    return res.status(400).send('ID de consulta inválido.');
  }

  try {
    const [[cita]] = await pool.query(
      `SELECT c.*,
              t.nombre AS nombre_tratamiento,
              uo.nombre_completo AS nombre_odontologo,
              p.id_paciente, p.id_usuario AS id_usuario_paciente, p.fecha_nacimiento,
              p.telefono, p.contacto_emergencia, p.alergias, p.antecedentes_medicos,
              p.fecha_inicio_ortodoncia,
              up.nombre_completo AS nombre_paciente, up.correo AS correo_paciente
       FROM citas c
       INNER JOIN pacientes p ON p.id_paciente = c.id_paciente
       INNER JOIN usuarios up ON up.id_usuario = p.id_usuario
       LEFT JOIN tratamientos t ON t.id_tratamiento = c.id_tratamiento
       LEFT JOIN odontologos o ON o.id_odontologo = c.id_odontologo
       LEFT JOIN usuarios uo ON uo.id_usuario = o.id_usuario
       WHERE c.id_cita = ?
       LIMIT 1`,
      [idCita]
    );

    if (!cita) {
      return res.status(404).send('Consulta no encontrada.');
    }

    const esPersonal = ['admin', 'odontologo', 'recepcionista'].includes(rol);
    const esDuenioPaciente = Number(cita.id_usuario_paciente) === Number(idUsuario);

    if (!esPersonal && !esDuenioPaciente) {
      return res.status(403).send('No tienes permiso para ver esta consulta.');
    }

    const [[atencion]] = await pool.query(
      `SELECT *
       FROM atenciones
       WHERE id_cita = ?
       ORDER BY fecha_atencion DESC
       LIMIT 1`,
      [idCita]
    );

    const [archivos] = await pool.query(
      `SELECT id_archivo, id_paciente, nombre_original, tipo_mime,
              tamano_bytes, descripcion, subido_en,
              CASE
                WHEN DATE(subido_en) = DATE(?) THEN 1
                ELSE 0
              END AS es_de_esta_fecha
       FROM archivos_clinicos
       WHERE id_paciente = ?
       ORDER BY es_de_esta_fecha DESC, subido_en DESC`,
      [cita.fecha_hora, cita.id_paciente]
    );

    const volverUrl = esPersonal
      ? `/pacientes/${cita.id_paciente}/expediente`
      : '/mi-expediente';

    return res.render('detalle_consulta', {
      titulo: `Consulta #${cita.id_cita} — ${cita.nombre_paciente}`,
      usuario: req.session.usuario,
      cita,
      atencion: atencion || null,
      archivos,
      volverUrl,
      esPersonal
    });
  } catch (err) {
    console.error('Error en GET /consultas/:id_cita:', err);
    return res.status(500).send('Error al cargar el detalle de la consulta.');
  }
});

app.post('/admin/usuarios', requiereAutenticacion, requiereRol('admin'), async (req, res) => {
  try {
    const telefono = String(req.body.telefono || '').trim() || null;
    const fechaNacimiento = req.body.fecha_nacimiento
      ? String(req.body.fecha_nacimiento).trim()
      : null;

    // ... resto de tu lógica para crear el usuario y el paciente ...
  } catch (err) {
    console.error(err);
    return res.status(500).send('Error al crear usuario.');
  }
});

app.post('/pacientes/:id_paciente/ficha-clinica', requiereAutenticacion, async (req, res) => {
  const idPaciente = Number(req.params.id_paciente);
  const idUsuario = req.session.usuario?.id_usuario ?? req.session.usuario?.id;
  const rol = String(req.session.usuario?.rol || '').toLowerCase();

  if (!Number.isInteger(idPaciente) || idPaciente <= 0) {
    return res.status(400).send('ID de paciente inválido.');
  }

  try {
    const [[pac]] = await pool.query(
      'SELECT id_paciente, id_usuario FROM pacientes WHERE id_paciente = ? LIMIT 1',
      [idPaciente]
    );

    if (!pac) {
      return res.status(404).send('Paciente no encontrado.');
    }

    const esPersonal = ['admin', 'odontologo', 'recepcionista'].includes(rol);
    const esDuenio = Number(pac.id_usuario) === Number(idUsuario);
    if (!esPersonal && !esDuenio) {
      return res.status(403).send('No tienes permiso para actualizar esta ficha.');
    }

    const telefono = String(req.body.telefono || '').trim();
    const contactoEmergencia = String(req.body.contacto_emergencia || '').trim() || 'No registrado';
    const alergias = String(req.body.alergias || '').trim() || null;
    const antecedentesMedicos = String(req.body.antecedentes_medicos || '').trim() || null;
    const fechaInicioOrtodoncia = req.body.fecha_inicio_ortodoncia ? String(req.body.fecha_inicio_ortodoncia).trim() : null;

    await pool.query(
      `UPDATE pacientes
       SET telefono = COALESCE(NULLIF(?, ''), telefono),
           contacto_emergencia = ?,
           alergias = ?,
           antecedentes_medicos = ?,
           fecha_inicio_ortodoncia = ?
       WHERE id_paciente = ?`,
      [telefono, contactoEmergencia, alergias, antecedentesMedicos, fechaInicioOrtodoncia, idPaciente]
    );

    return res.redirect(esPersonal ? `/pacientes/${idPaciente}/expediente` : '/mi-expediente');
  } catch (err) {
    console.error('Error en POST /pacientes/:id_paciente/ficha-clinica:', err);
    return res.status(500).send('No se pudo guardar la ficha clínica.');
  }
});

// Manejo básico de rutas no encontradas (404)
app.use((req, res) => {
  res.status(404).send(`No se puede obtener ${req.originalUrl}`);
});

// Arranque del servidor tras validar conexión a MySQL
probarConexion()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Servidor Aldentista corriendo en http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('No se pudo conectar a MySQL. Revisa tu .env y el servicio MySQL:', err.message);
  });