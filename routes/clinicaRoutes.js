const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');
const { requiereAutenticacion } = require('../middlewares/auth');

const router = express.Router();

const uploadDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 } // 15 MB
});

function requiereOperacionClinica(req, res, next) {
  const rol = String(req.session?.usuario?.rol || '').toLowerCase();
  if (['admin', 'odontologo', 'recepcionista'].includes(rol)) {
    return next();
  }
  return res.status(403).send('Acceso restringido a personal clínico, recepción o administración.');
}

function getUserId(req) {
  return Number(req.session?.usuario?.id_usuario ?? req.session?.usuario?.id);
}

function limpiarFechaNacimiento(valor) {
  if (!valor) return null;
  const texto = String(valor).trim();
  if (!texto || texto.startsWith('0000-00-00')) return null;

  const isoDia = texto.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDia)) return null;

  const anio = Number(isoDia.slice(0, 4));
  if (anio < 1910 || anio > 2100) return null;

  const fecha = new Date(`${isoDia}T12:00:00`);
  if (Number.isNaN(fecha.getTime())) return null;

  return isoDia;
}

// Vista principal operativa (citas, avances, archivos e inventario)
router.get('/operacion', requiereAutenticacion, requiereOperacionClinica, async (req, res) => {
  try {
    const [rowsPacientes] = await pool.query(`
      SELECT p.id_paciente,
             u.nombre_completo,
             u.correo,
             p.telefono,
             p.fecha_nacimiento
      FROM pacientes p
      JOIN usuarios u ON u.id_usuario = p.id_usuario
      ORDER BY u.nombre_completo ASC
    `);

    const pacientes = rowsPacientes.map((p) => ({
      ...p,
      fecha_nacimiento: limpiarFechaNacimiento(p.fecha_nacimiento)
    }));

    const [odontologos] = await pool.query(`
      SELECT o.id_odontologo, u.nombre_completo, o.especialidad, u.puesto
      FROM odontologos o
      JOIN usuarios u ON u.id_usuario = o.id_usuario
      ORDER BY u.nombre_completo ASC
    `);

    const [tratamientos] = await pool.query(`
      SELECT * FROM tratamientos ORDER BY nombre ASC
    `);

    const [citas] = await pool.query(`
      SELECT c.*,
             up.nombre_completo AS nombre_paciente,
             uo.nombre_completo AS nombre_odontologo,
             t.nombre AS nombre_tratamiento
      FROM citas c
      JOIN pacientes p ON p.id_paciente = c.id_paciente
      JOIN usuarios up ON up.id_usuario = p.id_usuario
      JOIN odontologos o ON o.id_odontologo = c.id_odontologo
      JOIN usuarios uo ON uo.id_usuario = o.id_usuario
      JOIN tratamientos t ON t.id_tratamiento = c.id_tratamiento
      ORDER BY c.fecha_hora DESC
      LIMIT 30
    `);

    const [archivos] = await pool.query(`
      SELECT a.id_archivo, a.id_paciente, a.nombre_original, a.tipo_mime,
             a.tamano_bytes, a.descripcion, a.subido_en,
             up.nombre_completo AS nombre_paciente
      FROM archivos_clinicos a
      JOIN pacientes p ON p.id_paciente = a.id_paciente
      JOIN usuarios up ON up.id_usuario = p.id_usuario
      ORDER BY a.subido_en DESC
      LIMIT 30
    `);

    const [inventario] = await pool.query(`
      SELECT * FROM inventario ORDER BY nombre_insumo ASC
    `);

    return res.render('operacion_clinica', {
      usuario: req.session.usuario,
      pacientes,
      odontologos,
      tratamientos,
      citas,
      archivos,
      inventario
    });
  } catch (err) {
    console.error('Error en GET /operacion:', err);
    return res.status(500).send('Error al cargar el módulo operativo.');
  }
});

// Búsqueda en tiempo real (keyup) de pacientes
router.get('/api/pacientes/buscar', requiereAutenticacion, async (req, res) => {
  const q = `%${String(req.query.q || '').trim()}%`;
  try {
    const [rows] = await pool.query(
      `SELECT p.id_paciente,
              u.nombre_completo,
              u.correo,
              p.telefono,
              p.fecha_nacimiento
       FROM pacientes p
       INNER JOIN usuarios u ON u.id_usuario = p.id_usuario
       WHERE u.nombre_completo LIKE ?
          OR u.correo LIKE ?
          OR p.telefono LIKE ?
       ORDER BY u.nombre_completo ASC
       LIMIT 30`,
      [q, q, q]
    );

    const limpios = rows.map((p) => ({
      ...p,
      fecha_nacimiento: limpiarFechaNacimiento(p.fecha_nacimiento)
    }));

    return res.json(limpios);
  } catch (err) {
    console.error('Error en GET /api/pacientes/buscar:', err);
    return res.status(500).json([]);
  }
});

// Guardar cita
router.post('/citas', requiereAutenticacion, requiereOperacionClinica, async (req, res) => {
  const id_paciente = Number(req.body.id_paciente);
  const id_odontologo = Number(req.body.id_odontologo);
  const id_tratamiento = Number(req.body.id_tratamiento);
  const fecha_hora = String(req.body.fecha_hora || '').trim();
  const duracion_min = Number(req.body.duracion_min) || 45;
  const motivo_consulta = String(req.body.motivo_consulta || '').trim() || null;

  try {
    if (!id_paciente || !id_odontologo || !id_tratamiento || !fecha_hora) {
      return res.status(400).send('Faltan datos obligatorios para guardar la cita.');
    }

    await pool.query(
      `INSERT INTO citas
        (id_paciente, id_odontologo, id_tratamiento, fecha_hora, duracion_min, estado, motivo_consulta)
       VALUES (?, ?, ?, ?, ?, 'programada', ?)`,
      [id_paciente, id_odontologo, id_tratamiento, fecha_hora, duracion_min, motivo_consulta]
    );

    return res.redirect('/operacion');
  } catch (err) {
    console.error('Error al guardar cita:', err);
    return res.status(500).send('No se pudo guardar la cita.');
  }
});

// Actualizar estado de cita
router.post('/citas/:id/estado', requiereAutenticacion, requiereOperacionClinica, async (req, res) => {
  const idCita = Number(req.params.id);
  const estado = String(req.body.estado || '').trim();
  const permitidos = ['programada', 'confirmada', 'completada', 'cancelada'];

  if (!permitidos.includes(estado)) {
    return res.status(400).send('Estado de cita no válido.');
  }

  try {
    await pool.query('UPDATE citas SET estado = ? WHERE id_cita = ?', [estado, idCita]);
    return res.redirect('/operacion');
  } catch (err) {
    console.error('Error al actualizar cita:', err);
    return res.status(500).send('No se pudo actualizar el estado de la cita.');
  }
});

// Registrar avance / atención de sesión con observaciones
router.post('/atenciones', requiereAutenticacion, requiereOperacionClinica, async (req, res) => {
  const id_cita = req.body.id_cita ? Number(req.body.id_cita) : null;
  const id_paciente = Number(req.body.id_paciente);
  const id_odontologo = Number(req.body.id_odontologo);
  const id_tratamiento = Number(req.body.id_tratamiento);
  const diagnostico = String(req.body.diagnostico || '').trim();
  const notas_seguimiento = String(req.body.notas_seguimiento || '').trim();
  const indicaciones_paciente = String(req.body.indicaciones_paciente || '').trim() || null;
  const costo_final = Number(req.body.costo_final) || 0;

  try {
    if (!id_paciente || !id_odontologo || !id_tratamiento || !diagnostico || !notas_seguimiento) {
      return res.status(400).send('Completa paciente, odontólogo, tratamiento, diagnóstico y observaciones.');
    }

    await pool.query(
      `INSERT INTO atenciones
        (id_cita, id_paciente, id_odontologo, id_tratamiento, diagnostico, notas_seguimiento, indicaciones_paciente, costo_final)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id_cita,
        id_paciente,
        id_odontologo,
        id_tratamiento,
        diagnostico,
        notas_seguimiento,
        indicaciones_paciente,
        costo_final
      ]
    );

    if (id_cita) {
      await pool.query("UPDATE citas SET estado = 'completada' WHERE id_cita = ?", [id_cita]);
    }

    return res.redirect('/operacion');
  } catch (err) {
    console.error('Error al registrar atención:', err);
    return res.status(500).send('No se pudo guardar el avance/atención.');
  }
});

// Subir foto, radiografía o documento (PDF, Excel, etc.) a archivos_clinicos
router.post(
  '/archivos',
  requiereAutenticacion,
  requiereOperacionClinica,
  upload.single('archivo'),
  async (req, res) => {
    const id_paciente = Number(req.body.id_paciente);
    const descripcion = String(req.body.descripcion || '').trim() || null;
    const subido_por = getUserId(req);

    if (!id_paciente || !req.file) {
      return res.status(400).send('Selecciona un paciente y un archivo.');
    }

    try {
      const nombreSeguro = `${Date.now()}_${req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
      const rutaCompleta = path.join(uploadDir, nombreSeguro);
      fs.writeFileSync(rutaCompleta, req.file.buffer);
      const rutaRelativa = `uploads/${nombreSeguro}`;

      await pool.query(
        `INSERT INTO archivos_clinicos
          (id_paciente, subido_por, nombre_original, ruta_servidor, tipo_mime, tamano_bytes, contenido_blob, descripcion)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id_paciente,
          subido_por,
          req.file.originalname,
          rutaRelativa,
          req.file.mimetype || 'application/octet-stream',
          req.file.size,
          req.file.buffer,
          descripcion
        ]
      );

      return res.redirect('/operacion');
    } catch (err) {
      console.error('Error al subir archivo:', err);
      return res.status(500).send('No se pudo guardar el archivo clínico.');
    }
  }
);

// Descargar archivo clínico (paciente dueño o personal autorizado)
router.get('/archivos/:id/descargar', requiereAutenticacion, async (req, res) => {
  const idArchivo = Number(req.params.id);
  const rol = String(req.session?.usuario?.rol || '').toLowerCase();
  const idUsuario = getUserId(req);

  try {
    const [rows] = await pool.query(
      `SELECT a.*, p.id_usuario AS id_usuario_paciente
       FROM archivos_clinicos a
       JOIN pacientes p ON p.id_paciente = a.id_paciente
       WHERE a.id_archivo = ?
       LIMIT 1`,
      [idArchivo]
    );

    const archivo = rows[0];
    if (!archivo) {
      return res.status(404).send('Archivo no encontrado.');
    }

    const esPersonal = ['admin', 'odontologo', 'recepcionista'].includes(rol);
    const esDueno = rol === 'paciente' && Number(archivo.id_usuario_paciente) === idUsuario;

    if (!esPersonal && !esDueno) {
      return res.status(403).send('No tienes permiso para descargar este archivo.');
    }

    res.setHeader('Content-Type', archivo.tipo_mime || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${archivo.nombre_original}"`);
    return res.send(archivo.contenido_blob);
  } catch (err) {
    console.error('Error al descargar archivo:', err);
    return res.status(500).send('Error al descargar el archivo.');
  }
});

// Agregar o acomodar inventario
router.post('/inventario', requiereAutenticacion, requiereOperacionClinica, async (req, res) => {
  const nombre_insumo = String(req.body.nombre_insumo || '').trim();
  const categoria = String(req.body.categoria || 'General').trim();
  const cantidad = Number(req.body.cantidad) || 0;
  const unidad = String(req.body.unidad || 'pieza').trim();
  const notas = String(req.body.notas || '').trim() || null;

  try {
    if (!nombre_insumo) {
      return res.status(400).send('Ingresa el nombre del insumo.');
    }
    await pool.query(
      `INSERT INTO inventario (nombre_insumo, categoria, cantidad, unidad, notas)
       VALUES (?, ?, ?, ?, ?)`,
      [nombre_insumo, categoria, cantidad, unidad, notas]
    );
    return res.redirect('/operacion');
  } catch (err) {
    console.error('Error al guardar insumo:', err);
    return res.status(500).send('No se pudo guardar el insumo.');
  }
});

router.post('/inventario/:id/ajustar', requiereAutenticacion, requiereOperacionClinica, async (req, res) => {
  const idInsumo = Number(req.params.id);
  const delta = Number(req.body.delta) || 0;
  const notas = req.body.notas !== undefined ? String(req.body.notas).trim() : null;

  try {
    if (notas !== null) {
      await pool.query(
        'UPDATE inventario SET cantidad = GREATEST(0, cantidad + ?), notas = ? WHERE id_insumo = ?',
        [delta, notas || null, idInsumo]
      );
    } else {
      await pool.query(
        'UPDATE inventario SET cantidad = GREATEST(0, cantidad + ?) WHERE id_insumo = ?',
        [delta, idInsumo]
      );
    }
    return res.redirect('/operacion');
  } catch (err) {
    console.error('Error al ajustar inventario:', err);
    return res.status(500).send('No se pudo actualizar el inventario.');
  }
});

module.exports = router;