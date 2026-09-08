module.exports = function requireStudent(req, res, next) {
  if (req.session && req.session.email && req.session.role === 'student') return next();
  return res.status(401).json({ error: 'Not authenticated' });
};
