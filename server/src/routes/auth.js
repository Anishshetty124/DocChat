import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";

import { config } from "../config.js";
import { requireAuth } from "../middleware/auth.js";
import { User } from "../models/User.js";

export const authRouter = Router();

const signupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128),
});
const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(128),
});

function setSessionCookie(response, userId) {
  const token = jwt.sign({}, config.jwtSecret, {
    subject: userId.toString(),
    expiresIn: config.jwtExpiresIn,
  });
  response.cookie("docchat_token", token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "lax",
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

authRouter.post("/signup", async (request, response, next) => {
  const parsed = signupSchema.safeParse(request.body);
  if (!parsed.success) {
    return response.status(400).json({ error: "Enter a name, valid email, and password with at least 8 characters." });
  }
  try {
    const email = parsed.data.email.toLowerCase();
    if (await User.exists({ email })) {
      return response.status(409).json({ error: "An account with that email already exists." });
    }
    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    const user = await User.create({ name: parsed.data.name, email, passwordHash });
    setSessionCookie(response, user._id);
    return response.status(201).json({ user: { id: user._id, name: user.name, email: user.email } });
  } catch (error) {
    return next(error);
  }
});

authRouter.post("/login", async (request, response, next) => {
  const parsed = loginSchema.safeParse(request.body);
  if (!parsed.success) return response.status(400).json({ error: "Enter a valid email and password." });
  try {
    const user = await User.findOne({ email: parsed.data.email.toLowerCase() });
    if (!user || !(await bcrypt.compare(parsed.data.password, user.passwordHash))) {
      return response.status(401).json({ error: "Email or password is incorrect." });
    }
    setSessionCookie(response, user._id);
    return response.json({ user: { id: user._id, name: user.name, email: user.email } });
  } catch (error) {
    return next(error);
  }
});

authRouter.post("/logout", (request, response) => {
  response.clearCookie("docchat_token", {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "lax",
    path: "/",
  });
  response.json({ ok: true });
});

authRouter.get("/me", requireAuth, async (request, response, next) => {
  try {
    const user = await User.findById(request.userId).select("name email");
    if (!user) return response.status(401).json({ error: "Please sign in to continue." });
    return response.json({ user: { id: user._id, name: user.name, email: user.email } });
  } catch (error) {
    return next(error);
  }
});
