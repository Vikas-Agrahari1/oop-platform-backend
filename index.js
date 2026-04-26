const { GoogleGenerativeAI } = require("@google/generative-ai");
const { OAuth2Client } = require('google-auth-library');
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const axios = require("axios");
const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");
const nodemailer = require("nodemailer");
require("dotenv").config();

const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);

const app = express();

// Middleware
app.use(cors());
app.use(express.json()); 

// Database Connection
const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: process.env.DB_PORT,
  
  // ssl: {
  //   rejectUnauthorized: false,
  // },
});

// --- EMAIL CONFIGURATION (Nodemailer) ---
const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: "agrahariv647@gmail.com", 
    pass: "aled jovh fkmf ihrp",    
  },
});

// Test Route
app.get("/", (req, res) => {
  res.send("OOP Platform Backend is Running!");
});

// --- AUTH APIs ---

// 1. REGISTER API
app.post("/register", async (req, res) => {
  const { username, email, password } = req.body;

  try {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!email || !emailRegex.test(email)) return res.status(400).json({ error: "Invalid Email Format!" });
    if (!password || password.length < 6) return res.status(400).json({ error: "Password must be at least 6 characters." });

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);

    const userExist = await pool.query("SELECT * FROM users WHERE email = $1", [email]);

    if (userExist.rows.length > 0) {
      const user = userExist.rows[0];
      if (user.is_verified) return res.status(400).json({ error: "User already registered. Please Login." });

      await pool.query(
        "UPDATE users SET username = $1, password_hash = $2, verification_token = $3 WHERE email = $4",
        [username, hashedPassword, otp, email]
      );
    } else {
      await pool.query(
        "INSERT INTO users (username, email, password_hash, is_verified, verification_token) VALUES ($1, $2, $3, FALSE, $4)",
        [username, email, hashedPassword, otp]
      );
    }

    await transporter.sendMail({
      from: '"OOP Master" <your_email@gmail.com>',
      to: email,
      subject: "Verify your Account - OOP Master",
      text: `Your Verification Code is: ${otp}`,
    });

    res.json({ message: "OTP sent successfully!" });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Server Error" });
  }
});

// 1.5 VERIFY OTP API
app.post("/verify-otp", async (req, res) => {
  const { email, otp } = req.body;
  try {
    const user = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
    if (user.rows.length === 0) return res.status(400).json({ error: "User not found" });

    if (user.rows[0].verification_token !== otp) return res.status(400).json({ error: "Invalid OTP" });

    await pool.query("UPDATE users SET is_verified = TRUE, verification_token = NULL WHERE email = $1", [email]);
    res.json({ message: "Account Verified! You can login now." });

  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Verification Failed" });
  }
});

// 2. LOGIN API
app.post("/login", async (req, res) => {
  const { email, password } = req.body;
  try {
    const user = await pool.query("SELECT * FROM users WHERE email = $1", [email]);
    if (user.rows.length === 0) return res.status(400).json({ error: "User not found" });

    if (user.rows[0].password_hash && !user.rows[0].is_verified) {
        return res.status(400).json({ error: "Email not verified! Please check your email for OTP." });
    }

    const validPassword = await bcrypt.compare(password, user.rows[0].password_hash);
    if (!validPassword) return res.status(400).json({ error: "Invalid Password" });

    const token = jwt.sign({ id: user.rows[0].id }, "secret_key_123", { expiresIn: "1h" });
    res.json({ token, user: { id: user.rows[0].id, username: user.rows[0].username } });

  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server Error");
  }
});

// --- GOOGLE LOGIN API ---
app.post("/google-login", async (req, res) => {
  const { token } = req.body; 
  try {
    const ticket = await googleClient.verifyIdToken({ idToken: token, audience: GOOGLE_CLIENT_ID });
    const { email, name } = ticket.getPayload();

    let user = await pool.query("SELECT * FROM users WHERE email = $1", [email]);

    if (user.rows.length === 0) {
      const newUser = await pool.query(
        "INSERT INTO users (username, email, is_verified) VALUES ($1, $2, TRUE) RETURNING *",
        [name, email]
      );
      user = newUser;
    }

    const jwtToken = jwt.sign({ id: user.rows[0].id }, "secret_key_123", { expiresIn: "1h" });
    res.json({ token: jwtToken, user: user.rows[0] });

  } catch (err) {
    console.error("Google Login Error:", err);
    res.status(400).json({ error: "Google Login Failed" });
  }
});


// --- PROBLEM & CODE APIs ---

// Helper Function to Run Judge0 (With Base64 Encoding/Decoding)
const runJudge0 = async (code, language_id, input) => {
  const options = {
    method: 'POST',
    url: 'https://judge0-ce.p.rapidapi.com/submissions',
    params: { base64_encoded: 'true', fields: '*' }, // <--- CHANGED to 'true'
    headers: {
      'content-type': 'application/json',
      'Content-Type': 'application/json',
      'X-RapidAPI-Key': process.env.JUDGE0_API_KEY,
      'X-RapidAPI-Host': 'judge0-ce.p.rapidapi.com'
    },
    data: {
      language_id: language_id || 62,
      source_code: Buffer.from(code).toString('base64'), // <--- Encode Code
      stdin: Buffer.from(input || "").toString('base64') // <--- Encode Input
    }
  };

  const response = await axios.request(options);
  const token = response.data.token;

  // Wait 2 seconds (Simple polling)
  await new Promise(resolve => setTimeout(resolve, 2000));

  const resultOptions = {
    method: 'GET',
    url: `https://judge0-ce.p.rapidapi.com/submissions/${token}`,
    params: { base64_encoded: 'true', fields: '*' }, // <--- CHANGED to 'true'
    headers: {
      'X-RapidAPI-Key': process.env.JUDGE0_API_KEY,
      'X-RapidAPI-Host': 'judge0-ce.p.rapidapi.com'
    }
  };

  const result = await axios.request(resultOptions);
  
  // DECODING LOGIC (Base64 se wapas Normal Text banana)
  const decode = (str) => str ? Buffer.from(str, 'base64').toString('utf-8') : "";

  // Result object ko modify karke return kar rahe hain
  return {
      ...result.data,
      stdout: decode(result.data.stdout),
      stderr: decode(result.data.stderr),
      compile_output: decode(result.data.compile_output),
      message: decode(result.data.message)
  };
};

// Compile & Run Code (UPDATED FOR MULTIPLE TEST CASES)
app.post("/compile", async (req, res) => {
  const { code, language_id, problem_id } = req.body;

  try {
    // 1. Get ALL Test Cases for this problem
    const testCasesRes = await pool.query(
      "SELECT input, output FROM test_cases WHERE problem_id = $1 ORDER BY id ASC",
      [problem_id]
    );

    // If no test cases (Fallback for old/easy problems without hidden cases)
    if (testCasesRes.rows.length === 0) {
       const legacyResult = await runJudge0(code, language_id, "");
       return res.json({ 
         ...legacyResult, 
         test_status: "Passed", 
         expected_output: "No Test Case Found" 
       });
    }


    // 2. Loop through ALL Test Cases (Anti-Cheat Logic)
    for (const testCase of testCasesRes.rows) {
      
      const result = await runJudge0(code, language_id, testCase.input);
      
      const actualOutput = result.stdout ? result.stdout.trim() : ""; // User ka output
      const expectedOutput = testCase.output.trim(); // Sahi jawab

      // Error Handling (Compilation Error)
      if (result.status && result.status.id !== 3) {
         return res.json({
           ...result,
           test_status: "Error",
           error_message: result.compile_output || result.stderr
         });
      }

      // Check Mismatch
      if (actualOutput !== expectedOutput) {
        return res.json({
          test_status: "Failed",
          // 👇 Ye teen cheezein Frontend ko bhejna zaroori hai:
          failed_input: testCase.input,       // 1. Input kya tha?
          expected_output: expectedOutput,    // 2. Sahi jawab kya hona chahiye tha?
          user_output: actualOutput           // 3. User ne kya print kiya?
        });
      }
    }

    // 3. If Loop finishes, ALL Passed!
    res.json({
      test_status: "Passed",
      stdout: "All Test Cases Passed! 🚀",
      expected_output: "All Matched"
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Execution Failed" });
  }
});

// AI Code Review
app.post("/review", async (req, res) => {
  const { code, language, problemTitle, problemDescription } = req.body;
  try {
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" }); 

    const cleanDescription = problemDescription ? problemDescription.replace(/<[^>]+>/g, '') : "No description provided.";

    const prompt = `
      You are an expert OOP Mentor.
      
      CONTEXT:
      The student is trying to solve the following problem:
      **Problem Title:** ${problemTitle}
      **Problem Requirement:** ${cleanDescription}
      
      STUDENT CODE (${language}):
      ${code}
      
      INSTRUCTIONS:
      Review the code strictly based on the specific problem requirements above.
      
      Provide feedback in this format:
      1. **Task Fulfillment:** (Does the code actually solve the problem described?)
      2. **OOP Concepts Used:** (Encapsulation, Inheritance, etc.)
      3. **Suggestions:** (How to improve code specifically for this problem?)
      
      Keep it concise and encouraging.
    `;
    const result = await model.generateContent(prompt);
    const response = await result.response;
    res.json({ feedback: response.text() });
  } catch (error) {
    console.error("AI Error:", error);
    res.status(500).json({ error: "AI Review Failed" });
  }
});

// 👇 New Route: Silent OOP Verifier
app.post("/verify-oop", async (req, res) => {
  const { code, language, problemTitle } = req.body;

  try {
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });

    // Strict Prompt for JSON response
    const prompt = `
      Analyze the following ${language} code for the problem "${problemTitle}".
      
      Code:
      ${code}

      Task:
      Determine strictly if the user has used **Object-Oriented Programming (Classes and Objects)** to solve the problem.
      
      - If they used a Class and created an Object instance -> Valid OOP.
      - If they just used print statements or procedural functions without a class structure -> Invalid OOP.

      Return ONLY a JSON string in this format (no other text):
      {
        "isOOP": true/false,
        "message": "Short reason why"
      }
    `;

    const result = await model.generateContent(prompt);
    const response = await result.response;
    const text = response.text();
    
    // Clean JSON (kabhi kabhi AI markdown ```json laga deta hai)
    const cleanText = text.replace(/```json/g, "").replace(/```/g, "").trim();
    
    res.json(JSON.parse(cleanText));

  } catch (error) {
    console.error("AI Verify Error:", error);
    // Agar AI fail ho jaye, to by default code ko pass maan lo (User ka nuksan na ho)
    res.json({ isOOP: true, message: "AI validation skipped" });
  }
});

// Get Problems (UPDATED: Added ORDER BY id ASC)
app.get("/problems", async (req, res) => {
  try {
    // 👇 Added Sorting Logic
    const allProblems = await pool.query("SELECT * FROM problems ORDER BY id ASC");
    res.json(allProblems.rows);
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server Error");
  }
});

app.get("/problems/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const problem = await pool.query("SELECT * FROM problems WHERE id = $1", [id]);
    res.json(problem.rows[0]);
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server Error");
  }
});

// Submit Code
app.post("/submit", async (req, res) => {
  const { user_id, problem_id, code, language, status, ai_feedback } = req.body;
  try {
    const newSubmission = await pool.query(
      `INSERT INTO submissions 
      (user_id, problem_id, code, language, status, ai_feedback, passed_test_cases, total_test_cases) 
      VALUES ($1, $2, $3, $4, $5, $6, 0, 0) RETURNING *`,
      [user_id, problem_id, code, language || 'java', status, ai_feedback]
    );
    res.json({ message: "Saved Successfully!", data: newSubmission.rows[0] });
  } catch (err) {
    console.error(err.message);
    res.status(500).json({ error: "Failed to save submission" });
  }
});

// Get Submission
app.get("/submissions/:userId/:problemId", async (req, res) => {
  try {
    const { userId, problemId } = req.params;
    const submission = await pool.query(
      "SELECT * FROM submissions WHERE user_id = $1 AND problem_id = $2 ORDER BY submitted_at DESC LIMIT 1",
      [userId, problemId]
    );
    res.json(submission.rows[0]); 
  } catch (err) {
    console.error(err.message);
    res.status(500).send("Server Error");
  }
});

// --- USER DASHBOARD API ---
app.get("/dashboard/:userId", async (req, res) => {
  const { userId } = req.params;
  try {
    const userRes = await pool.query("SELECT username, email, created_at FROM users WHERE id = $1", [userId]);
    if (userRes.rows.length === 0) return res.status(404).json({ error: "User not found" });

    const totalSolvedRes = await pool.query(
      "SELECT COUNT(DISTINCT problem_id) FROM submissions WHERE user_id = $1 AND status = 'Accepted'",
      [userId]
    );
    const mySolvedCount = parseInt(totalSolvedRes.rows[0].count) || 0;

    const rankRes = await pool.query(`
      SELECT COUNT(*) as better_users 
      FROM (
        SELECT user_id, COUNT(DISTINCT problem_id) as score 
        FROM submissions 
        WHERE status = 'Accepted' 
        GROUP BY user_id
      ) as leaderboard
      WHERE score > $1
    `, [mySolvedCount]);
    
    const myRank = parseInt(rankRes.rows[0].better_users) + 1;

    const difficultyRes = await pool.query(`
      SELECT p.difficulty_level, COUNT(DISTINCT s.problem_id) as count
      FROM submissions s
      JOIN problems p ON s.problem_id = p.id
      WHERE s.user_id = $1 AND s.status = 'Accepted'
      GROUP BY p.difficulty_level
    `, [userId]);

    const historyRes = await pool.query(`
      SELECT s.status, s.created_at, p.title, p.difficulty_level 
      FROM submissions s
      JOIN problems p ON s.problem_id = p.id
      WHERE s.user_id = $1
      ORDER BY s.created_at DESC LIMIT 5
    `, [userId]);

    const difficultyMap = { Easy: 0, Medium: 0, Hard: 0 };
    difficultyRes.rows.forEach(row => {
      const level = row.difficulty_level.charAt(0).toUpperCase() + row.difficulty_level.slice(1).toLowerCase();
      if (difficultyMap[level] !== undefined) difficultyMap[level] = parseInt(row.count);
    });

    res.json({
      user: userRes.rows[0],
      totalSolved: mySolvedCount,
      rank: myRank,
      difficultyStats: [
        { name: 'Easy', value: difficultyMap.Easy, color: '#22c55e' },
        { name: 'Medium', value: difficultyMap.Medium, color: '#eab308' },
        { name: 'Hard', value: difficultyMap.Hard, color: '#ef4444' }
      ],
      recentActivity: historyRes.rows
    });

  } catch (err) {
    console.error("Dashboard Error:", err.message);
    res.status(500).json({ error: "Server Error" });
  }
});

// Start Server
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
});