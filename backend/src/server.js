
require('dotenv').config();

const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const mongoose = require('mongoose');

// API Routes
const authRoutes = require('./routes/authRoutes');
const marketRoutes = require('./routes/marketRoutes');
const stockRoutes = require('./routes/stockRoutes');
const watchlistRoutes = require('./routes/watchlistRoutes');
const alertRoutes = require('./routes/alertRoutes');
const systemRoutes = require('./routes/systemRoutes');
const optionChainRoutes = require('./routes/optionChainRoutes');

// Socket Handler
const { initMarketSocket } = require('./sockets/marketSocket');

const app = express();
const server = http.createServer(app);

// --------------------------------------------------
// SECURITY
// --------------------------------------------------

app.use(
  helmet({
    contentSecurityPolicy: false
  })
);

// --------------------------------------------------
// ALLOWED FRONTEND ORIGINS
// --------------------------------------------------

const allowedOrigins = [
  // Localhost
  'http://localhost:5173',
  'http://localhost:5174',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',

  // LAN frontend
  'http://192.168.1.4:5173',
  'http://192.168.1.4:5174',

  'http://192.168.1.16:5173',
  'http://192.168.1.16:5174',

  'http://192.168.1.30:5173',
  'http://192.168.1.30:5174',

  'http://192.168.31.233:5173',
  'http://192.168.31.233:5174',

  'http://10.206.239.146:5173',
  'http://10.206.239.146:5174',

  // Production frontend
  'https://stock-analysis-bearbull.netlify.app',

  // Environment frontend URL
  process.env.CLIENT_URL
].filter(Boolean);

// --------------------------------------------------
// COMMON CORS CONFIGURATION
// --------------------------------------------------

const corsOptions = {
  origin(origin, callback) {
    // Allow requests without origin (e.g. Postman)
    if (!origin) {
      return callback(null, true);
    }

    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    console.warn(`[CORS] Blocked origin: ${origin}`);

    return callback(
      new Error('Origin not allowed by CORS')
    );
  },

  credentials: true,

  methods: [
    'GET',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS'
  ],

  allowedHeaders: [
    'Content-Type',
    'Authorization'
  ],

  optionsSuccessStatus: 204
};

// Express CORS
app.use(cors(corsOptions));

// Preflight requests
app.options(/.*/, cors(corsOptions));

// --------------------------------------------------
// REQUEST PARSING
// --------------------------------------------------

app.use(express.json({ limit: '1mb' }));

app.use(
  express.urlencoded({
    extended: true,
    limit: '1mb'
  })
);

// --------------------------------------------------
// API RATE LIMITER
// --------------------------------------------------

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,

  message: {
    success: false,
    message: 'Too many requests. Please try again later.'
  }
});

app.use('/api', apiLimiter);

// --------------------------------------------------
// SOCKET.IO CONFIGURATION
// --------------------------------------------------

const io = new Server(server, {
  cors: corsOptions
});

// Initialize Socket.IO
initMarketSocket(io);

// --------------------------------------------------
// API ROUTES
// --------------------------------------------------

app.use('/api/auth', authRoutes);
app.use('/api/market', marketRoutes);
app.use('/api/stocks', stockRoutes);
app.use('/api/watchlist', watchlistRoutes);
app.use('/api/alerts', alertRoutes);
app.use('/api/system', systemRoutes);
app.use('/api/options', optionChainRoutes);

// --------------------------------------------------
// HEALTH CHECK
// --------------------------------------------------

app.get('/', (req, res) => {
  res.status(200).json({
    name: 'TradeSense AI — Indian Intraday Market Scanner',
    version: '1.0.0',
    status: 'ACTIVE',

    mode: process.env.MARKET_DATA_MODE || 'free_live',

    database:
      mongoose.connection.readyState === 1
        ? 'CONNECTED'
        : 'DISCONNECTED',

    socketIO: 'INITIALIZED',

    timestamp: new Date().toISOString()
  });
});

// --------------------------------------------------
// UNKNOWN API ROUTES
// --------------------------------------------------

app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    message: `API route not found: ${req.method} ${req.originalUrl}`
  });
});

// --------------------------------------------------
// CENTRAL ERROR HANDLER
// --------------------------------------------------

app.use((err, req, res, next) => {
  if (err.message === 'Origin not allowed by CORS') {
    return res.status(403).json({
      success: false,
      message: 'Frontend origin is not allowed by CORS.'
    });
  }

  console.error(
    '[ServerError]',
    err.stack || err.message
  );

  if (res.headersSent) {
    return next(err);
  }

  const statusCode = err.status || err.statusCode || 500;

  res.status(statusCode).json({
    success: false,
    message:
      statusCode >= 500
        ? 'Internal Server Error'
        : err.message || 'Request failed'
  });
});

// --------------------------------------------------
// MONGODB CONNECTION
// --------------------------------------------------

const MONGO_URI = process.env.MONGO_URI;

if (!MONGO_URI) {
  console.error(
    '[MongoDB] MONGO_URI is missing from backend/.env'
  );
} else {
  mongoose
    .connect(MONGO_URI)
    .then(() => {
      console.log('[MongoDB] Connected successfully.');
    })
    .catch((error) => {
      console.error(
        '[MongoDB Error]',
        error.message
      );
    });
}

// --------------------------------------------------
// START SERVER
// --------------------------------------------------

const PORT = process.env.PORT || 5000;

server.listen(PORT, '0.0.0.0', () => {
  console.log('================================================');
  console.log('TradeSense AI backend running');

  console.log(`Local URL: http://localhost:${PORT}`);
  console.log(`LAN URL: http://192.168.1.4:${PORT}`);

  console.log(
    `Market Data Mode: ${process.env.MARKET_DATA_MODE || 'free_live'}`
  );

  console.log('Socket.IO server initialized');

  console.log('Allowed frontend origins:');

  allowedOrigins.forEach((origin) => {
    console.log(`- ${origin}`);
  });

  console.log('================================================');
});

// --------------------------------------------------
// GRACEFUL SHUTDOWN
// --------------------------------------------------

let isShuttingDown = false;

function shutdown(signal) {
  if (isShuttingDown) return;

  isShuttingDown = true;

  console.log(
    `[Server] ${signal} received. Closing server...`
  );

  server.close(() => {
    io.close(async () => {
      try {
        if (mongoose.connection.readyState !== 0) {
          await mongoose.disconnect();
        }

        console.log('[Server] Shutdown complete.');

        process.exit(0);
      } catch (error) {
        console.error(
          '[Server] Shutdown error:',
          error.message
        );

        process.exit(1);
      }
    });
  });

  setTimeout(() => {
    console.error(
      '[Server] Forced shutdown after timeout.'
    );

    process.exit(1);
  }, 10000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));

process.on('SIGTERM', () => shutdown('SIGTERM'));
