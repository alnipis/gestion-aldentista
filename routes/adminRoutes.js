const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');

const router = express.Router();

function requireAdmin(req, res, next) {
  if (!req.session || !req.session.usuario) {
    return res.redirect('/login');
  }
  if (String(req.session.usuario.rol || '').toLowerCase() !== 'admin') {
    return res.status(403).send('Acceso denegado: solo administradores.');
  }
  return next();
}

function normalizarFechaISO(valor) {
  if (!valor) return null;
  const texto = String(valor).trim();
  if (!texto || texto.startsWith('0000-00-00')) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return null;

  const anio = Number(texto.slice(0, 4));
  if (anio < 1910 || anio > 2100) return null;

  return texto;
}

router.get('/dashboard', requireAdmin, async (req, res) => {
  try {
    const [usuarios] = await pool.query(
      `SELECT id_usuario AS id, nombre_completo, correo, rol, puesto
       FROM usuarios
       ORDER BY id_usuario ASC`
    );

    const [[{ totalUsuarios }]] = await pool.query(
      'SELECT COUNT(*) AS totalUsuarios FROM usuarios'
    );

    return res.render('admin_dashboard', {
      titulo: 'Panel Admin — Aldentista',
      usuario: req.session.usuario,
      usuarios,
      totalUsuarios,
      mensaje: null,
      error: null
    });
  } catch (err) {
    console.error('Error en GET /admin/dashboard:', err);
    return res.status(500).send('Error al cargar el panel de administración.');
  }
});

router.post('/usuarios', requireAdmin, async (req, res) => {
  const nombre_completo = String(req.body.nombre_completo || '').trim();
  const correo = String(req.body.correo || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const rol = String(req.body.rol || 'paciente').trim().toLowerCase();
  const puesto = String(req.body.puesto || '').trim() || null;
  const telefono = String(req.body.telefono || '').trim() || null;
  const fecha_nacimiento = normalizarFechaISO(req.body.fecha_nacimiento);

  try {
    if (!nombre_completo || !correo || !password) {
      throw new Error('Completa nombre, correo y contraseña.');
    }

    const password_hash = await bcrypt.hash(password, 10);
    const [resultado] = await pool.query(
      `INSERT INTO usuarios (nombre_completo, correo, password_hash, rol, puesto)
       VALUES (?, ?, ?, ?, ?)`,
      [nombre_completo, correo, password_hash, rol, puesto]
    );

    const nuevoIdUsuario = resultado.insertId;

    if (rol === 'paciente') {
      await pool.query(
        `INSERT INTO pacientes (id_usuario, telefono, fecha_nacimiento, contacto_emergencia)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           telefono = COALESCE(VALUES(telefono), telefono),
           fecha_nacimiento = COALESCE(VALUES(fecha_nacimiento), fecha_nacimiento)`,
        [nuevoIdUsuario, telefono, fecha_nacimiento, 'No registrado']
      );
    } else if (rol === 'odontologo') {
      await pool.query(
        'INSERT IGNORE INTO odontologos (id_usuario, especialidad) VALUES (?, ?)',
        [nuevoIdUsuario, puesto || 'Odontología general']
      );
    }

    return res.redirect('/admin/dashboard');
  } catch (err) {
    console.error('Error al crear usuario:', err);
    return res.status(400).send(`No se pudo crear el usuario: ${err.message}`);
  }
});

// Editar puesto o etiqueta visible de un usuario desde el panel admin
router.post('/usuarios/:id/puesto', requireAdmin, async (req, res) => {
  const idUsuario = Number(req.params.id);
  const puesto = String(req.body.puesto || '').trim() || null;

  try {
    await pool.query('UPDATE usuarios SET puesto = ? WHERE id_usuario = ?', [puesto, idUsuario]);
    return res.redirect('/admin/dashboard');
  } catch (err) {
    console.error('Error al actualizar puesto:', err);
    return res.status(400).send('No se pudo actualizar el puesto.');
  }
});

router.post('/usuarios/:id/eliminar', requireAdmin, async (req, res) => {
  const idEliminar = Number(req.params.id);
  const idSesion = Number(req.session.usuario.id_usuario ?? req.session.usuario.id);

  if (idSesion === idEliminar) {
    return res.status(400).send('No puedes eliminar tu propia sesión activa.');
  }

  try {
    await pool.query('DELETE FROM usuarios WHERE id_usuario = ?', [idEliminar]);
    return res.redirect('/admin/dashboard');
  } catch (err) {
    console.error('Error al eliminar usuario:', err);
    return res.status(400).send(
      'No se pudo eliminar el usuario (revisa si tiene registros ligados en odontólogos, pacientes, citas o atenciones).'
    );
  }
});

module.exports = router;