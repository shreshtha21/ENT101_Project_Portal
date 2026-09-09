const session = require('express-session');
const PgSession = require('connect-pg-simple')(session);
const { pool } = require('./db');

const store = new PgSession({
  pool: pool,
  tableName: 'sessions',
  createTableIfMissing: false,
});

module.exports = store;
