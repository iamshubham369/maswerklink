import express from "express";
import dotenv from "dotenv";
import mongoose from "mongoose";
import cors from "cors";
import path from "path";
import { fileURLToPath } from "url";
import bcrypt from "bcryptjs";
import nodemailer from "nodemailer";
import User from "./models/User.js";
import fs from "fs";


dotenv.config();
const app = express();
app.use(cors());
app.use(express.json());

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
app.use(express.static(path.join(__dirname, "public")));

const transporter = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: process.env.EMAIL_USER || "",
    pass: process.env.EMAIL_PASS || ""
  }
});

function generateLicenseId() {
  return "CNC-" + Math.floor(100000 + Math.random() * 900000);
}

app.post("/api/auth/signup", async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) return res.status(400).json({ message: "All fields required" });

    const existing = await User.findOne({ email });
    if (existing) return res.status(400).json({ message: "Email already registered" });

    const hashed = await bcrypt.hash(password, 10);
    const user = await User.create({ name, email, password: hashed, status: "pending" });

    const formLink = process.env.GOOGLE_FORM_LINK || "https://forms.gle/your_form_link";
    const mailText = `Hi ${name},\n\nPlease complete this verification form:\n${formLink}\n\nAfter verification you'll receive a license ID.`;

    try {
      if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
        await transporter.sendMail({
          from: process.env.EMAIL_USER,
          to: email,
          subject: "CNC Platform — Complete Verification",
          text: mailText
        });
        console.log("Email sent to", email);
      } else {
        console.log("Email contents:\n", mailText);
      }
    } catch (err) { console.error(err.message); }

    res.json({ message: "Signup successful. Please check your email for the Google Form link." });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Signup failed", error: err.message });
  }
});

app.patch("/api/auth/approve/:email", async (req, res) => {
  try {
    const email = req.params.email;
    const { licenseId } = req.body;
    const user = await User.findOne({ email });
    if (!user) return res.status(404).json({ message: "User not found" });
    user.status = "active";
    user.licenseId = licenseId || generateLicenseId();
    await user.save();

    const mailText = `Hi ${user.name},\n\nYour license is approved. License ID: ${user.licenseId}`;
    try {
      if (process.env.EMAIL_USER && process.env.EMAIL_PASS) {
        await transporter.sendMail({
          from: process.env.EMAIL_USER,
          to: email,
          subject: "CNC Platform — License Approved",
          text: mailText
        });
      } else {
        console.log("Approval email contents:\n", mailText);
      }
    } catch (err) { console.error(err.message); }

    res.json({ message: "User approved", licenseId: user.licenseId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Approval failed", error: err.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password, licenseId } = req.body;
    if (!email || !password || !licenseId) return res.status(400).json({ message: "All fields required" });

    const user = await User.findOne({ email });
    if (!user) return res.status(404).json({ message: "User not found" });
    if (user.status !== "active") return res.status(403).json({ message: "License not approved yet" });

    const match = await bcrypt.compare(password, user.password);
    if (!match) return res.status(400).json({ message: "Invalid password" });
    if (user.licenseId !== licenseId) return res.status(400).json({ message: "Invalid License ID" });

    const token = Buffer.from(`${user._id}`).toString("base64");
    res.json({ message: "Login successful", token, name: user.name, licenseId: user.licenseId });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Login failed", error: err.message });
  }
});

app.get("/api/auth/pending", async (req, res) => {
  try {
    const users = await User.find({ status: "pending" }).select("name email");
    res.json(users);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Error fetching pending users" });
  }
});
// --- ADMIN ROUTES ---

// Get all users
app.get("/api/admin/users", async (req, res) => {
  try {
    const users = await User.find({}, "-password"); // exclude password field
    res.json(users);
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Failed to fetch users" });
  }
});

// Delete user by email
app.delete("/api/admin/delete/:email", async (req, res) => {
  try {
    const email = req.params.email;
    const result = await User.findOneAndDelete({ email });
    if (!result) return res.status(404).json({ message: "User not found" });
    res.json({ message: "User deleted successfully" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: "Delete failed" });
  }
});

function saveUserLocally(user) {
  const filePath = "./users.json";

  let users = [];
  if (fs.existsSync(filePath)) {
    const data = fs.readFileSync(filePath, "utf-8");
    if (data) users = JSON.parse(data);
  }

  users.push({
    name: user.name,
    email: user.email,
    password: user.password, // hashed password
    licenseId: user.licenseId,
    status: user.status,
    createdAt: user.createdAt
  });

  fs.writeFileSync(filePath, JSON.stringify(users, null, 2));
}

const PORT = process.env.PORT || 5000;
mongoose.connect(process.env.MONGO_URI || "mongodb://localhost:27017/cnc-license")
  .then(() => { console.log("MongoDB connected"); app.listen(PORT, () => console.log("Server running on port", PORT)); })
  .catch(err => { console.error("MongoDB connection error:", err.message); app.listen(PORT, () => console.log("Server running (DB not connected) on port", PORT)); });