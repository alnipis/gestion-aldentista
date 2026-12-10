const express = require('express');
const { pool } = require('../config/db');
const { requiereAutenticacion } = require('../middlewares/auth');

const router = express.Router();

function requierePaciente(req, res, next) {
  const rol = String(req.session?.usuario?.rol || '').toLowerCase();
  if (rol === 'paciente') {
    return next();
  }
  return res.status(403).send('Esta sección es exclusiva para pacientes.');
}

function formatearFechaSoloDia(valor) {
  if (!valor) return null;
  const texto = String(valor).trim();
  if (!texto || texto.startsWith('0000-00-00')) return null;

  const isoDia = texto.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDia)) return null;

  const anio = Number(isoDia.slice(0, 4));
  if (anio < 1910 || anio > 2100) return null;

  const fecha = new Date(`${isoDia}T12:00:00`);
  if (Number.isNaN(fecha.getTime())) return null;

  return fecha.toLocaleDateString('es-MX');
}

function formatearFechaHora(valor) {
  if (!valor) return 'No registrada';
  const texto = String(valor).trim();
  if (!texto || texto.startsWith('0000-00-00')) return 'No registrada';

  const fecha = new Date(valor);
  if (Number.isNaN(fecha.getTime()) || fecha.getFullYear() < 1910) {
    return 'No registrada';
  }
  return fecha.toLocaleString('es-MX');
}

async function obtenerDatosPaciente(idUsuario) {
  const [pacientes] = await pool.query(
    `SELECT p.*, u.nombre_completo, u.correo
     FROM pacientes p
     JOIN usuarios u ON u.id_usuario = p.id_usuario
     WHERE p.id_usuario = ?
     LIMIT 1`,
    [idUsuario]
  );
  const paciente = pacientes[0] || null;
  if (!paciente) {
    return { paciente: null, proximaCita: null, atenciones: [], archivos: [], citas: [] };
  }

  paciente.fecha_nacimiento_formateada =
    formatearFechaSoloDia(paciente.fecha_nacimiento) || 'No registrada';
  paciente.fecha_inicio_ortodoncia_formateada =
    formatearFechaSoloDia(paciente.fecha_inicio_ortodoncia) || 'No registrada';

  const [citasProximas] = await pool.query(
    `SELECT *
     FROM vista_proximas_citas
     WHERE id_paciente = ?
       AND estado IN ('programada', 'confirmada')
       AND fecha_hora >= NOW()
     ORDER BY fecha_hora ASC
     LIMIT 1`,
    [paciente.id_paciente]
  );

  const [citas] = await pool.query(
    `SELECT c.*, uo.nombre_completo AS nombre_odontologo, t.nombre AS nombre_tratamiento
     FROM citas c
     JOIN odontologos o ON o.id_odontologo = c.id_odontologo
     JOIN usuarios uo ON uo.id_usuario = o.id_usuario
     JOIN tratamientos t ON t.id_tratamiento = c.id_tratamiento
     WHERE c.id_paciente = ?
     ORDER BY c.fecha_hora DESC`,
    [paciente.id_paciente]
  );

  const [atenciones] = await pool.query(
    `SELECT a.*, uo.nombre_completo AS nombre_odontologo, t.nombre AS nombre_tratamiento
     FROM atenciones a
     JOIN odontologos o ON o.id_odontologo = a.id_odontologo
     JOIN usuarios uo ON uo.id_usuario = o.id_usuario
     JOIN tratamientos t ON t.id_tratamiento = a.id_tratamiento
     WHERE a.id_paciente = ?
     ORDER BY a.fecha_atencion DESC`,
    [paciente.id_paciente]
  );

  const [archivos] = await pool.query(
    `SELECT id_archivo, nombre_original, tipo_mime, tamano_bytes, descripcion, subido_en
     FROM archivos_clinicos
     WHERE id_paciente = ?
     ORDER BY subido_en DESC`,
    [paciente.id_paciente]
  );

  return {
    paciente,
    proximaCita: citasProximas[0] || null,
    citas,
    atenciones,
    archivos
  };
}

router.get('/mi-expediente', requiereAutenticacion, requierePaciente, async (req, res) => {
  const idUsuario = Number(req.session.usuario.id_usuario ?? req.session.usuario.id);
  try {
    const datos = await obtenerDatosPaciente(idUsuario);
    return res.render('mi_expediente', {
      usuario: req.session.usuario,
      ...datos
    });
  } catch (err) {
    console.error('Error en GET /mi-expediente:', err);
    return res.status(500).send('Error al cargar tu expediente clínico.');
  }
});

// Descargar historial completo del caso como documento HTML descargable
router.get('/mi-expediente/descargar', requiereAutenticacion, requierePaciente, async (req, res) => {
  const idUsuario = Number(req.session.usuario.id_usuario ?? req.session.usuario.id);
  try {
    const { paciente, proximaCita, citas, atenciones, archivos } = await obtenerDatosPaciente(idUsuario);
    const nombrePaciente = paciente?.nombre_completo || req.session.usuario.nombre || 'Paciente';

    const sesionesHtml = atenciones
      .map(
        (s) => `
        <div style="border:1px solid #d8b4fe;border-radius:8px;padding:12px;margin-bottom:12px;">
          <strong>${s.nombre_tratamiento}</strong> — ${formatearFechaHora(s.fecha_atencion)} (Dr./Dra. ${s.nombre_odontologo})<br/>
          <b>Diagnóstico / Motivo:</b> ${s.diagnostico}<br/>
          <b>Observaciones y evolución:</b> ${s.notas_seguimiento}<br/>
          <b>Indicaciones:</b> ${s.indicaciones_paciente || 'Sin indicaciones adicionales'}<br/>
          <b>Costo registrado:</b> $${Number(s.costo_final || 0).toFixed(2)}
        </div>`
      )
      .join('');

    const citasHtml = citas
      .map(
        (c) =>
          `<li>${formatearFechaHora(c.fecha_hora)} — <b>${c.nombre_tratamiento}</b> (${c.estado}) — ${c.motivo_consulta || 'Consulta'}</li>`
      )
      .join('');

    const archivosHtml = archivos
      .map(
        (a) =>
          `<li>${a.nombre_original} (${a.tipo_mime}) — ${a.descripcion || 'Sin descripción'} — ${formatearFechaSoloDia(a.subido_en) || 'Sin fecha'}</li>`
      )
      .join('');

    const htmlReporte = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Historial Clínico — ${nombrePaciente}</title>
  <style>
    body { font-family: Arial, sans-serif; color: #1e1b4b; max-width: 820px; margin: 24px auto; padding: 0 16px; }
    h1, h2 { color: #6b21a8; }
  </style>
</head>
<body>
  <h1>Aldentista — Historial Clínico Completo</h1>
  <p><b>Paciente:</b> ${nombrePaciente} | <b>Correo:</b> ${paciente?.correo || req.session.usuario.correo || ''}</p>
  <p><b>Fecha de nacimiento:</b> ${paciente?.fecha_nacimiento_formateada || 'No registrada'}</p>
  <p><b>Teléfono:</b> ${paciente?.telefono || 'No registrado'}</p>
  <p><b>Próxima cita:</b> ${proximaCita ? formatearFechaHora(proximaCita.fecha_hora) : 'No programada'}</p>

  <h2>Sesiones, avances y observaciones</h2>
  ${sesionesHtml || '<p>Aún no hay sesiones registradas.</p>'}

  <h2>Historial de citas</h2>
  <ul>${citasHtml || '<li>Sin citas registradas.</li>'}</ul>

  <h2>Fotos, radiografías y documentos adjuntos</h2>
  <ul>${archivosHtml || '<li>Sin archivos adjuntos.</li>'}</ul>
</body>
</html>`;

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="historial_clinico_aldentista.html"');
    return res.send(htmlReporte);
  } catch (err) {
    console.error('Error al descargar historial:', err);
    return res.status(500).send('No se pudo generar la descarga de tu historial.');
  }
});

module.exports = router;