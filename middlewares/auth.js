function requiereAutenticacion(req, res, next) {
  if (!req.session || !req.session.usuario) {
    return res.redirect('/login');
  }
  next();
}

function requiereRol(...rolesPermitidos) {
  return (req, res, next) => {
    if (!req.session || !req.session.usuario) {
      return res.redirect('/login');
    }
    const rolUsuario = req.session.usuario.rol;
    if (!rolesPermitidos.includes(rolUsuario)) {
      return res.status(403).render('confirmacion', {
        exito: false,
        titulo: 'Acceso denegado',
        mensaje: `Tu rol (${rolUsuario}) no tiene permisos para acceder a esta sección.`,
        volverUrl: '/dashboard'
      });
    }
    next();
  };
}

module.exports = { requiereAutenticacion, requiereRol };