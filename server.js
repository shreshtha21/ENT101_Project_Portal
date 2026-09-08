require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const sessionStore = require('./sessionStore');

const db = require('./db');
const authRoutes = require('./routes/auth');
const teamRoutes = require('./routes/teams');
const formRoutes = require('./routes/form');
const adminRoutes = require('./routes/admin');

const app = express();
app.set('trust proxy', 1);
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

if (!process.env.SESSION_SECRET) {
  console.warn('WARNING: SESSION_SECRET is not set — using an insecure default. Set it in .env.');
}

app.use(session({
  store: sessionStore,
  secret: process.env.SESSION_SECRET || 'insecure-dev-secret',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 1000 * 60 * 60 * 8,
  },
}));

// Health check endpoint for Render / monitoring
app.get('/healthz', (req, res) => {
  res.status(200).send('OK');
});

// Gate the HTML pages before static serving.
app.get(['/', '/index.html', '/form.html'], (req, res, next) => {
  if (!req.session || req.session.role !== 'student') return res.redirect('/login.html');
  if (req.path === '/') return res.redirect('/index.html');
  next();
});
app.get('/admin.html', (req, res, next) => {
  if (!req.session || req.session.role !== 'admin') return res.redirect('/admin-login.html');
  next();
});

app.use('/auth', authRoutes);
app.use('/api', teamRoutes);
app.use('/api', formRoutes);
app.use('/admin', adminRoutes);

app.use(express.static(path.join(__dirname, 'public')));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

const port = parseInt(process.env.PORT || '3000', 10);

(async () => {
  try {
    await db.initDb();
    app.listen(port, '0.0.0.0', async () => {
      const res = await db.query('SELECT COUNT(*)::int AS c FROM teams');
      const n = res.rows[0]?.c || 0;
      console.log(`ENT101 portal running at http://0.0.0.0:${port}  (${n} teams seeded)`);
      if (n === 0) console.log('No teams found — run: npm run seed');
    });
  } catch (err) {
    console.error('Failed to initialize database or start server:', err);
    process.exit(1);
  }
})();
