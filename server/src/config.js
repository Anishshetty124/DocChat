import "dotenv/config";

const required = ["MONGODB_URI", "JWT_SECRET", "INTERNAL_API_KEY"];
for (const name of required) {
  if (!process.env[name]) throw new Error(`${name} must be set in the environment.`);
}

export const config = {
  port: Number(process.env.PORT || 4000),
  clientOrigin: process.env.CLIENT_ORIGIN || "http://localhost:3000",
  mongoUri: process.env.MONGODB_URI,
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  cookieSecure: process.env.COOKIE_SECURE === "true",
  aiServiceUrl: process.env.AI_SERVICE_URL || "http://localhost:8000",
  internalApiKey: process.env.INTERNAL_API_KEY,
  maxFileBytes: Math.min(Number(process.env.MAX_FILE_BYTES || 1_048_576), 1_048_576),
};
