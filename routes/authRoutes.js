const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');
const { requiereAutenticacion } = require('../middlewares/auth');

const router = express.Router();

function rutaPorRol(rol) {
  switch (String(rol || '').toLowerCase()) {
    case 'admin':
      return '/admin/dashboard';
    case 'recepcionista':
    case 'odontologo':
      return '/operacion';
    case 'paciente':
      return '/mi-expediente';
    default:
      return '/dashboard';
  }
}

function renderMensajePassword(res, status, { exito, titulo, mensaje, volverUrl }) {
  return res.status(status).send(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${titulo} — Aldentista</title>
  <style>
    body { margin: 0; font-family: Arial, sans-serif; background: #f3e8ff; color: #2e1065; display: grid; place-items: center; min-height: 100vh; }
    .card { background: #fff; border: 1px solid #d8b4fe; border-radius: 12px; padding: 28px; max-width: 440px; text-align: center; box-shadow: 0 4px 12px rgba(107, 33, 168, 0.1); }
    h2 { color: ${exito ? '#166534' : '#991b1b'}; margin-top: 0; }
    a { display: inline-block; margin-top: 16px; background: #7e22ce; color: #fff; text-decoration: none; padding: 10px 18px; border-radius: 8px; font-weight: bold; }
    a:hover { background: #6b21a8; }
  </style>
</head>
<body>
  <div class="card">
    <h2>${titulo}</h2>
    <p>${mensaje}</p>
    <a href="${volverUrl}">Volver</a>
  </div>
</body>
</html>`);
}

router.get('/', (req, res) => {
  if (req.session && req.session.usuario) {
    return res.redirect(rutaPorRol(req.session.usuario.rol));
  }
  return res.redirect('/login');
});

router.get('/login', (req, res) => {
  if (req.session && req.session.usuario) {
    return res.redirect(rutaPorRol(req.session.usuario.rol));
  }
  return res.render('login', {
    titulo: 'Iniciar sesión — Aldentista',
    error: null,
    correo: ''
  });
});

router.post('/login', async (req, res) => {
  const correo = String(req.body.correo || '').trim().toLowerCase();
  const password = String(req.body.password || '');

  if (!correo || !password) {
    return res.status(400).render('login', {
      titulo: 'Iniciar sesión — Aldentista',
      error: 'Por favor ingresa tu correo y contraseña.',
      correo
    });
  }

  try {
    const [rows] = await pool.query(
      `SELECT id_usuario AS id, nombre_completo AS nombre, correo, password_hash, rol
       FROM usuarios
       WHERE LOWER(correo) = ?
       LIMIT 1`,
      [correo]
    );

    if (rows.length === 0) {
      return res.status(401).render('login', {
        titulo: 'Iniciar sesión — Aldentista',
        error: 'Correo o contraseña incorrectos.',
        correo
      });
    }

    const usuarioDB = rows[0];
    const passwordValida = await bcrypt.compare(password, usuarioDB.password_hash);

    if (!passwordValida) {
      return res.status(401).render('login', {
        titulo: 'Iniciar sesión — Aldentista',
        error: 'Correo o contraseña incorrectos.',
        correo
      });
    }

    const rolNormalizado = String(usuarioDB.rol || 'paciente').toLowerCase();
    req.session.usuario = {
      id: usuarioDB.id,
      id_usuario: usuarioDB.id,
      nombre: usuarioDB.nombre,
      nombre_completo: usuarioDB.nombre,
      correo: usuarioDB.correo,
      rol: rolNormalizado
    };

    return res.redirect(rutaPorRol(rolNormalizado));
  } catch (err) {
    console.error('Error en POST /login:', err);
    return res.status(500).render('login', {
      titulo: 'Iniciar sesión — Aldentista',
      error: 'Ocurrió un error al iniciar sesión. Intenta de nuevo.',
      correo
    });
  }
});

router.post('/cambiar-password', requiereAutenticacion, async (req, res) => {
  const idUsuario = Number(req.session.usuario?.id_usuario ?? req.session.usuario?.id);
  const rolUsuario = req.session.usuario?.rol;
  const volverUrl = rutaPorRol(rolUsuario);

  const passwordActual = String(req.body.password_actual || '');
  const passwordNueva = String(req.body.password_nueva || '');
  const passwordConfirmar = String(req.body.password_confirmar || '');

  try {
    if (!idUsuario) {
      throw new Error('Sesión inválida. Inicia sesión nuevamente.');
    }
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
      return renderMensajePassword(res, 404, {
        exito: false,
        titulo: 'Usuario no encontrado',
        mensaje: 'No se encontró tu cuenta en el sistema.',
        volverUrl
      });
    }

    const valida = await bcrypt.compare(passwordActual, usuarioDb.password_hash);
    if (!valida) {
      return renderMensajePassword(res, 400, {
        exito: false,
        titulo: 'Contraseña incorrecta',
        mensaje: 'La contraseña actual que ingresaste no es correcta. Inténtalo de nuevo.',
        volverUrl
      });
    }

    const nuevoHash = await bcrypt.hash(passwordNueva, 10);
    await pool.query(
      'UPDATE usuarios SET password_hash = ? WHERE id_usuario = ?',
      [nuevoHash, idUsuario]
    );

    return renderMensajePassword(res, 200, {
      exito: true,
      titulo: 'Contraseña actualizada',
      mensaje: 'Tu contraseña se cambió correctamente.',
      volverUrl
    });
  } catch (err) {
    console.error('Error al cambiar contraseña:', err);
    return renderMensajePassword(res, 400, {
      exito: false,
      titulo: 'No se pudo cambiar la contraseña',
      mensaje: err.message || 'Ocurrió un error al actualizar tu contraseña.',
      volverUrl
    });
  }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

router.get('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

module.exports = router;