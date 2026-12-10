const mysql = require('mysql2/promise');
require('dotenv').config();

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
});

// Garantiza la zona horaria configurada en cada conexión nueva del pool
pool.on('connection', (conn) => {
  const tz = process.env.DB_TIMEZONE || '-08:00';
  conn.query(`SET time_zone = '${tz}'`, (err) => {
    if (err) {
      console.error('Error configurando zona horaria en MySQL:', err.message);
    }
  });
});

async function probarConexion() {
  const conn = await pool.getConnection();
  try {
    const [rows] = await conn.query('SELECT @@session.time_zone AS tz, DATABASE() AS bd');
    console.log('Conexión a MySQL exitosa:', rows[0]);
  } finally {
    conn.release();
  }
}

module.exports = { pool, probarConexion };