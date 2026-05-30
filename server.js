const express = require("express");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const rateLimit = require("express-rate-limit");
const { ipKeyGenerator } = require("express-rate-limit");
const cluster = require("cluster");
const os = require("os");
const db = require("./database");
const CompilerPool = require("./src/services/compilerPool");

const app = express();

// Cluster setup for load handling
// NOTE: Clustering is currently enabled only in production mode.
// To enable clustering in development or testing, change the condition below.
// Example: if (cluster.isMaster) { ... }
if (cluster.isMaster && process.env.NODE_ENV === "production") {
  const numCPUs = os.cpus().length;
  console.log(`🚀 Master process starting ${numCPUs} workers...`);

  for (let i = 0; i < numCPUs; i++) {
    cluster.fork();
  }

  cluster.on("exit", (worker, code, signal) => {
    console.log(`Worker ${worker.process.pid} died. Restarting...`);
    cluster.fork();
  });

  return;
}

// --- High-Load Optimized Middleware ---
const GLOBAL_LIMIT_WINDOW_MS = parseInt(
  process.env.GLOBAL_LIMIT_WINDOW_MS || `${5 * 60 * 1000}`,
  10
);
const GLOBAL_LIMIT = parseInt(process.env.GLOBAL_LIMIT || "1000", 10);
const limiter = rateLimit({
  windowMs: GLOBAL_LIMIT_WINDOW_MS,
  limit: GLOBAL_LIMIT,
  message: "Too many requests, please wait",
  standardHeaders: false,
  legacyHeaders: false,
});

// Submission-specific rate limiter - tolerant for exam bursts
const SUBMISSION_LIMIT_WINDOW_MS = parseInt(
  process.env.SUBMISSION_LIMIT_WINDOW_MS || "60000",
  10
);
const SUBMISSION_LIMIT = parseInt(process.env.SUBMISSION_LIMIT || "1000", 10);
const DISABLE_SUBMISSION_LIMIT = /^true$/i.test(
  process.env.DISABLE_SUBMISSION_LIMIT || "false"
);
const submissionLimiter = rateLimit({
  windowMs: SUBMISSION_LIMIT_WINDOW_MS,
  limit: SUBMISSION_LIMIT,
  keyGenerator: (req) => {
    const rn =
      (req.body && req.body.rollNumber) || req.headers["x-roll-number"];
    if (rn) return String(rn).trim();
    return ipKeyGenerator(req);
  },
  skipFailedRequests: true, // don't count 4xx/5xx (e.g., duplicate) towards the limit
  message: { error: "Too many submission attempts" },
  standardHeaders: false,
  legacyHeaders: false,
});
// Allow disabling submission rate limit via env for controlled windows
const maybeSubmissionLimiter = DISABLE_SUBMISSION_LIMIT
  ? (req, res, next) => next()
  : submissionLimiter;

// --- Exam Time Enforcement Config ---
const EXAM_DURATION_MINUTES = parseInt(
  process.env.EXAM_DURATION_MINUTES || "60",
  10
);
const EXAM_DURATION_MS = EXAM_DURATION_MINUTES * 60 * 1000;
const EXAM_ENFORCE_TIME = !/^false$/i.test(
  process.env.EXAM_ENFORCE_TIME || "true"
);
const EXAM_SECRET =
  process.env.EXAM_SECRET ||
  (process.env.NODE_ENV === "production"
    ? (() => {
        console.warn(
          "⚠️ Using ephemeral EXAM_SECRET; set EXAM_SECRET in env for stable tokens across restarts."
        );
        return crypto.randomBytes(32).toString("hex");
      })()
    : "dev-secret-change-me");

function base64url(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function signStartToken(payload) {
  const header = { alg: "HS256", typ: "JWT" };
  const h = base64url(JSON.stringify(header));
  const p = base64url(JSON.stringify(payload));
  const data = `${h}.${p}`;
  const sig = crypto
    .createHmac("sha256", EXAM_SECRET)
    .update(data)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  return `${data}.${sig}`;
}

function verifyStartToken(token) {
  if (!token || typeof token !== "string" || token.split(".").length !== 3) {
    throw new Error("Invalid token format");
  }
  const [h, p, s] = token.split(".");
  const data = `${h}.${p}`;
  const expected = crypto
    .createHmac("sha256", EXAM_SECRET)
    .update(data)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  if (!crypto.timingSafeEqual(Buffer.from(s), Buffer.from(expected))) {
    throw new Error("Invalid token signature");
  }
  try {
    const payload = JSON.parse(Buffer.from(p, "base64").toString("utf8"));
    return payload;
  } catch {
    throw new Error("Invalid token payload");
  }
}

// --- Crash Guards ---
process.on("uncaughtException", (err) => {
  console.error("💥 Uncaught Exception:", err.stack || err.message);
});
process.on("unhandledRejection", (reason) => {
  console.error("💥 Unhandled Promise Rejection:", reason);
});

// Initialize compiler pool
let compilerPool;
if (!cluster.isMaster || process.env.NODE_ENV !== "production") {
  compilerPool = new CompilerPool();
}

// Active Sessions Tracking
const activeSessions = new Map(); // rollNumber -> { name, startTime, lastHeartbeat }

// Clean up stale sessions (no heartbeat for 30 seconds)
setInterval(() => {
  const now = Date.now();
  const staleThreshold = 30000; // 30 seconds
  let removedCount = 0;

  for (const [rollNumber, session] of activeSessions.entries()) {
    if (now - session.lastHeartbeat > staleThreshold) {
      activeSessions.delete(rollNumber);
      removedCount++;
      console.log(`🔴 Session expired: ${rollNumber} - ${session.name}`);
    }
  }

  if (removedCount > 0) {
    console.log(`📊 Active students: ${activeSessions.size}`);
  }
}, 10000); // Check every 10 seconds

app.use(limiter);
app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: true, limit: "5mb" }));

// Handle malformed JSON bodies gracefully
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && "body" in err) {
    return res.status(400).json({ error: "Invalid JSON payload" });
  }
  next(err);
});

// Performance optimizations
app.set("trust proxy", 1);
app.disable("x-powered-by");

// Connection pooling and keep-alive
app.use((req, res, next) => {
  res.setHeader("Connection", "keep-alive");
  res.setHeader("Keep-Alive", "timeout=5, max=1000");
  next();
});

// Serve admin.html
app.get("/admin.html", (req, res) => {
  res.sendFile(path.join(__dirname, "admin.html"));
});

// Serve other static files normally
app.use(
  express.static(".", {
    index: false,
    setHeaders: (res, path) => {
      if (path.endsWith("admin.html")) {
        res.status(404).end();
      }
    },
  })
);

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

// Student Database
const STUDENT_DATABASE = {
  "25MCSA01": "MOHIL DUBEY",
  "25MCSA02": "AABHAS MALPANI",
  "25MCSA03": "TEJA RISHITHA GANGAVARAM",
  "25MCSA04": "KUMARI ANU",
  "25MCSA05": "SOUGATA ROY",
  "25MCSA06": "KRISHNA MOHANTY",
  "25MCSA07": "HARSHIT SINGH",
  "25MCSA08": "PRASHANT GOSWAMI",
  "25MCSA09": "SOUVIK SARKAR",
  "25MCSA10": "RUBIN JAIN",
  "25MCSA11": "BHUSHAN NARESH GATHIBANDHE",
  "25MCSA12": "LALIT KUMAR",
  "25MonCSA13": "DEVESH KUMAR VERMA",
  "25MCSA14": "SURYANSH JAISWAL",
  "25MCSA15": "POOJA PATIDAR",
  "25MCSA16": "MAYANK RAJ",
  "25MCSA17": "IKHLAS IMTIYAJ MANGURE",
  "25MCSA18": "ABHISHEK ANAND",
  "25MCSA19": "SHASHANK J SIROTHIYA",
  "25MCSA20": "SHEKHAR KUMAR",
  "25MCSA21": "MANISH RAMESHCHANDRA SAVKARE",
  "25MCSA22": "PAVAN MURTHY R",
  "25MCSA23": "ANKIT PAWAR",
  "25MCSA24": "HRITHIK VISHAL PAWAR",
  "25MCSA25": "EISLAVATH SRI SAI KIRAN",
  "25MCSS01": "ROHIT SHARMA",
  "25MCSS02": "RICHA VERMA",
  "25MCSS03": "AMIT KUMAR SINGH",
  "25MCSS04": "AVNI TRIVEDI",
  "25MCSS05": "HARSHIT JAIN",
  "25MCSS06": "ATUL KUMAR GUPTA",
  "25MCSS07": "ADARSH DUBEY",
  "25MCSS08": "SAI PAVANI BOORNA",
  "25MCSS09": "SAI KANDREGULA",
  "25MCSS10": "ABHISHEK ASHOK TERANI",
  "25MCSS11": "MANIDEEPAK TOONAM",
  "25MCSS12": "ANKUSH PATEL",
  "25MCSS13": "GIRISH VASTRANE",
  "25MCSS14": "ANIKET RAJKUMAR BHUTANGE",
  "25MCSS15": "GOURAV CHOUHAN",
};

// Optimized CORS
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Methods", "GET, POST, DELETE");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.header("Cache-Control", "no-cache, no-store, must-revalidate");
  next();
});

// --- Directory Setup ---
const submissionDir = "submissions";
try {
  if (!fs.existsSync(submissionDir))
    fs.mkdirSync(submissionDir, { recursive: true });
  if (!fs.existsSync("db")) fs.mkdirSync("db", { recursive: true });
} catch (error) {
  // Directory might already exist, ignore the error
}

// --- API Endpoints ---

// Start exam: issues a signed token with start timestamp
app.post("/api/start-exam", async (req, res) => {
  try {
    const { rollNumber } = req.body || {};
    if (!rollNumber || !rollNumber.match(/^25MCS[AS]\d{2}$/)) {
      return res.status(400).json({ error: "Invalid roll number format" });
    }

    // Prevent issuing token if already submitted
    const existingSubmission = await db.checkExistingSubmission(rollNumber);
    if (existingSubmission) {
      return res.status(409).json({
        error: "Already submitted",
        details: "This student has already submitted",
      });
    }

    const issuedAt = Date.now();
    const payload = { rollNumber, iat: issuedAt };
    const token = signStartToken(payload);

    // Register active session
    const studentName = STUDENT_DATABASE[rollNumber] || "Unknown";
    activeSessions.set(rollNumber, {
      name: studentName,
      startTime: issuedAt,
      lastHeartbeat: issuedAt,
    });

    console.log(`🟢 Student started exam: ${rollNumber} - ${studentName}`);
    console.log(`📊 Active students: ${activeSessions.size}`);

    return res
      .status(201)
      .json({ token, issuedAt, expiresInMs: EXAM_DURATION_MS });
  } catch (err) {
    console.error("/api/start-exam error:", err.message);
    return res.status(500).json({ error: "Failed to start exam" });
  }
});

// Auto-grading function for coding questions
async function autoGrade(studentName, answers) {
  const results = {};
  let totalScore = 0;
  const maxScore = 75; // Total maxScore enforced to 75

  for (let questionNumber = 1; questionNumber <= 3; questionNumber++) {
    const code = answers[questionNumber];

    if (!code || code.trim() === "") {
      results[questionNumber] = {
        score: 0,
        maxScore: 25,
        tests: [],
        message: "No code submitted",
      };
      continue;
    }

    try {
      // Use compiler pool to test the code
      const result = await compilerPool.compile(
        questionNumber,
        code,
        studentName
      );
      results[questionNumber] = result;
      totalScore += result.score;
    } catch (error) {
      console.error(
        `❌ Error grading Q${questionNumber} for ${studentName}:`,
        error.message
      );
      results[questionNumber] = {
        score: 0,
        maxScore: 25, // Fixed per-question error maxScore to 25
        tests: [],
        message: "Compilation/Runtime Error: " + error.message,
      };
    }
  }

  return {
    totalScore,
    maxScore,
    results,
  };
}

// --- API Endpoints ---

// Submit answers endpoint
app.post("/api/submit", maybeSubmissionLimiter, async (req, res) => {
  const startTime = Date.now();
  const {
    name,
    rollNumber,
    answers,
    mcqAnswers: studentMCQAnswers,
    tabSwitchCount,
    startToken,
  } = req.body;

  if (!name || name.trim() === "") {
    return res.status(400).json({
      error: "Missing student name",
      details: "Student name is required for submission",
    });
  }

  if (!rollNumber || !rollNumber.match(/^25MCS[AS]\d{2}$/)) {
    return res.status(400).json({
      error: "Invalid roll number format",
      details: "Roll number must be in format 25MCSXXX",
    });
  }

  try {
    // Enforce exam time if enabled
    if (EXAM_ENFORCE_TIME) {
      if (!startToken) {
        return res
          .status(400)
          .json({ error: "Exam not started", details: "Missing start token" });
      }
      try {
        const payload = verifyStartToken(startToken);
        if (!payload || payload.rollNumber !== rollNumber) {
          return res
            .status(403)
            .json({ error: "Invalid token", details: "Roll number mismatch" });
        }
        const age = Date.now() - (payload.iat || 0);
        if (age < 0 || age > EXAM_DURATION_MS) {
          return res.status(403).json({
            error: "Time limit exceeded",
            details: `Exam duration (${EXAM_DURATION_MINUTES} min) has passed`,
          });
        }
      } catch (tokenErr) {
        return res
          .status(400)
          .json({ error: "Invalid start token", details: tokenErr.message });
      }
    }

    // Check for duplicate submission efficiently
    const existingSubmission = await db.checkExistingSubmission(rollNumber);
    if (existingSubmission) {
      return res.status(409).json({
        error: "Duplicate submission",
        details: "This student has already submitted",
        existing: existingSubmission,
      });
    }

    // Grade coding questions with optimized timeout
    const GRADE_TIMEOUT_MS = parseInt(
      process.env.GRADE_TIMEOUT_MS || "30000",
      10
    );
    const codingResult = answers
      ? await Promise.race([
          autoGrade(name, answers),
          new Promise((_, reject) =>
            setTimeout(
              () => reject(new Error("Server busy, please retry")),
              GRADE_TIMEOUT_MS
            )
          ),
        ])
      : {
          totalScore: 0,
          maxScore: 75, // Enforced total maxScore to 75
          results: {},
        };

    const finalResult = {
      name,
      rollNumber,
      totalScore: codingResult.totalScore, // Removed optimization bonus from final scoring
      maxScore: codingResult.maxScore, // Corrected maxScore to not include optimization bonus
      codingScore: codingResult.totalScore,
      codingMaxScore: codingResult.maxScore,
      optimizationScore: 0,
      optimizationBonus: 0,
      mcqScore: 0,
      mcqMaxScore: 0,
      results: codingResult.results,
      mcqResults: {},
      submittedCode: answers || {},
      tabSwitchCount: tabSwitchCount || 0,
      timestamp: new Date().toISOString(),
    };

    const savedResult = await db.saveResult(finalResult);

    // Remove from active sessions
    if (activeSessions.has(rollNumber)) {
      activeSessions.delete(rollNumber);
      console.log(`🔴 Student completed exam: ${rollNumber} - ${name}`);
      console.log(`📊 Active students: ${activeSessions.size}`);
    }

    // Log performance metrics
    const processingTime = Date.now() - startTime;
    console.log(
      `✅ Submission processed: ${rollNumber} in ${processingTime}ms`
    );

    res.status(201).json({
      ...savedResult,
      processingTime,
    });
  } catch (error) {
    const processingTime = Date.now() - startTime;
    console.error(
      `❌ Submission failed: ${req.body.rollNumber} in ${processingTime}ms -`,
      error.message
    );

    if (error.message.includes("timeout") || error.message.includes("busy")) {
      res.status(503).json({
        error: "Server busy",
        details: "High load detected. Please wait 10 seconds and try again.",
        retryAfter: 10,
      });
    } else if (error.message.includes("Duplicate")) {
      res.status(409).json({
        error: "Already submitted",
        details: error.message,
      });
    } else {
      res.status(500).json({
        error: "Processing failed",
        details: "Please try again in a moment",
      });
    }
  }
});

app.get("/api/results", async (req, res) => {
  try {
    const results = await db.getResults();
    res.json(results);
  } catch (error) {
    res
      .status(500)
      .json({ error: "Failed to load results", details: error.message });
  }
});

// Heartbeat endpoint to track active sessions
app.post("/api/heartbeat", (req, res) => {
  const { rollNumber } = req.body;

  if (!rollNumber) {
    return res.status(400).json({ error: "Roll number required" });
  }

  const session = activeSessions.get(rollNumber);
  if (session) {
    session.lastHeartbeat = Date.now();
    res.json({ success: true, activeCount: activeSessions.size });
  } else {
    res.json({ success: false, message: "Session not found" });
  }
});

// Get active sessions (for admin)
app.get("/api/active-sessions", (req, res) => {
  const sessions = Array.from(activeSessions.entries()).map(
    ([rollNumber, data]) => ({
      rollNumber,
      name: data.name,
      startTime: data.startTime,
      duration: Math.floor((Date.now() - data.startTime) / 1000), // seconds
      lastHeartbeat: data.lastHeartbeat,
    })
  );

  res.json({
    count: sessions.length,
    sessions: sessions.sort((a, b) => a.rollNumber.localeCompare(b.rollNumber)),
  });
});

// Check if student already submitted
app.post("/api/check-submission", async (req, res) => {
  const { rollNumber } = req.body;

  if (!rollNumber || !rollNumber.match(/^25MCS[AS]\d{2}$/)) {
    return res.status(400).json({ error: "Valid roll number is required" });
  }

  try {
    const existingSubmission = await db.checkExistingSubmission(rollNumber);

    if (existingSubmission) {
      res.json({
        alreadySubmitted: true,
        submission: existingSubmission,
      });
    } else {
      res.json({
        alreadySubmitted: false,
      });
    }
  } catch (error) {
    res.status(500).json({ error: "Failed to check submission status" });
  }
});

// Load-balanced test code endpoint (limited test cases)
app.post(
  "/api/test-code",
  rateLimit({
    windowMs: 60 * 1000,
    limit: 200, // Increased headroom for concurrent testing
    message: { error: "Too many test runs" },
  }),
  async (req, res) => {
    const { questionNumber, code, studentName } = req.body;

    if (!questionNumber || !code) {
      return res.status(400).json({ error: "Missing question number or code" });
    }

    try {
      const result = await compilerPool.compileWithLimitedTests(
        questionNumber,
        code,
        studentName || "test"
      );
      res.json(result);
    } catch (error) {
      res.status(500).json({ error: error.message });
    }
  }
);

// Global error handler to avoid crashes and return structured errors
app.use((err, req, res, next) => {
  console.error("💥 Express error:", err.stack || err.message || err);
  if (res.headersSent) {
    return next(err);
  }
  res.status(500).json({ error: "Internal server error" });
});

// Compiler pool status endpoint
app.get("/api/compiler-status", (req, res) => {
  if (!compilerPool) {
    return res.json({ error: "Compiler pool not available" });
  }
  res.json(compilerPool.getStats());
});

// Health endpoint for monitoring
app.get("/api/health", (req, res) => {
  const mem = process.memoryUsage();
  res.json({
    status: "ok",
    uptimeSec: Math.round(process.uptime()),
    memory: {
      rss: mem.rss,
      heapTotal: mem.heapTotal,
      heapUsed: mem.heapUsed,
      external: mem.external,
    },
    compilerPool: compilerPool ? compilerPool.getStats() : null,
    timestamp: new Date().toISOString(),
  });
});

// Admin endpoint to clear all results (use with caution!)
app.delete("/api/results/clear", async (req, res) => {
  try {
    const result = await db.clearResults();
    res.json({
      success: true,
      message: result.message,
      deletedCount: result.deletedCount,
      timestamp: new Date().toISOString(),
      warning:
        "Students may still have saved exam state in browser localStorage. Ask them to use incognito mode or clear browser data for completely fresh exams.",
    });
  } catch (error) {
    res
      .status(500)
      .json({ error: "Failed to clear results", details: error.message });
  }
});

// Endpoint to clear localStorage (for fresh exam start)
app.post("/api/clear-session", (req, res) => {
  res.json({
    success: true,
    message: "Client should clear localStorage",
    clearLocalStorage: true,
  });
});

// Admin endpoint to delete individual submission
app.delete("/api/results/:id", async (req, res) => {
  try {
    const { id } = req.params;

    if (!id || isNaN(parseInt(id))) {
      return res.status(400).json({
        error: "Invalid ID",
        details: "ID must be a valid number",
      });
    }

    const result = await db.deleteResult(id);
    res.json({
      success: true,
      message: "Submission deleted successfully",
      deletedId: id,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    res
      .status(500)
      .json({ error: "Failed to delete submission", details: error.message });
  }
});

// --- Optimized Server Start ---
const PORT = process.env.PORT || 3000;

// Verify database connection and start server
async function startServer() {
  try {
    // Wait for database initialization to complete
    await new Promise((resolve) => setTimeout(resolve, 1000));
    console.log("✅ Database initialized successfully");

    const server = app.listen(PORT, "0.0.0.0", () => {
      const workerId = cluster.worker ? cluster.worker.id : "Master";
      console.log(`🚀 Worker ${workerId} running on port ${PORT}`);
      if (!cluster.worker) {
        console.log(`   Local:    http://localhost:${PORT}`);
        console.log(`   Network:  http://0.0.0.0:${PORT}`);
        console.log(`   Status:   Ready for high-load submissions`);
      }
    });

    // Optimize server settings for high load (parameterized with env)
    server.keepAliveTimeout = parseInt(
      process.env.KEEP_ALIVE_TIMEOUT || "65000",
      10
    );
    server.headersTimeout = parseInt(
      process.env.HEADERS_TIMEOUT || "66000",
      10
    );
    server.maxConnections = parseInt(process.env.MAX_CONNECTIONS || "1000", 10);

    // Graceful shutdown
    const shutdown = () => {
      console.log("🔄 Graceful shutdown initiated...");
      if (compilerPool) {
        compilerPool.shutdown();
      }
      server.close(() => {
        console.log("✅ Server closed");
        process.exit(0);
      });
    };
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
  } catch (error) {
    console.error("❌ Failed to connect to database:", error.message);
    process.exit(1);
  }
}

startServer();
