import jwt from "jsonwebtoken";

import { config } from "../config.js";

export function requireAuth(request, response, next) {
  const token = request.cookies.docchat_token;
  if (!token) return response.status(401).json({ error: "Please sign in to continue." });

  try {
    const claims = jwt.verify(token, config.jwtSecret);
    request.userId = claims.sub;
    return next();
  } catch {
    response.clearCookie("docchat_token");
    return response.status(401).json({ error: "Your session expired. Please sign in again." });
  }
}
