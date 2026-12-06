require('dotenv').config();
const express = require('express');
const path = require('path');
const session = require('express-session');
const connectDB = require('./config/db');

const app = express();

// Connect to MongoDB
connectDB();

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, 'public')));

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.locals.messageToHtml = require('./services/sanitize').messageToHtml;
// Alphabetical, case-insensitive, so tags read the same on every card
app.locals.sortedTags = (tags) =>
  [...(tags || [])].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));

// Session middleware
app.use(session({
  secret: process.env.SESSION_SECRET || 'change-me-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV === 'production',
    httpOnly: true,
    maxAge: 7 * 24 * 60 * 60 * 1000 // 7 days
  }
}));

// Make current path and flash messages available to all views
app.use((req, res, next) => {
  res.locals.currentPath = req.path;
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  next();
});

// Routes
const { requireApiAuth } = require('./middleware/auth');
app.use('/api', requireApiAuth);
app.use('/api/videos', require('./routes/api/videos'));
app.use('/api/presentations', require('./routes/api/presentations'));
app.use('/mcp', requireApiAuth, require('./routes/mcp'));
app.use('/admin', require('./routes/admin'));
app.use('/hello', require('./routes/presentation'));

// Home page
app.get('/', (req, res) => {
  res.render('index', { title: 'Firehawk Video CMS' });
});

// Error handling
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).render('error', {
    title: 'Error',
    message: process.env.NODE_ENV === 'production'
      ? 'Something went wrong'
      : err.message
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).render('404', { title: 'Page Not Found' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`Admin dashboard: http://localhost:${PORT}/admin`);
});
