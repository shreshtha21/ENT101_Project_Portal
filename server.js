require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const SqliteStore = require('./sessionStore');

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
  store: new SqliteStore(),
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
app.listen(port, () => {
  const n = db.prepare('SELECT COUNT(*) c FROM teams').get().c;
  console.log(`ENT101 portal running at http://localhost:${port}  (${n} teams seeded)`);
  if (n === 0) console.log('No teams found — run: npm run seed');
});
