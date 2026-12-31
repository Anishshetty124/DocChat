import mongoose from "mongoose";

import app from "./app.js";
import { config } from "./config.js";

try {
  await mongoose.connect(config.mongoUri);
  app.listen(config.port, () => {
    console.log(`DocChat API listening on http://localhost:${config.port}`);
  });
} catch (error) {
  console.error("Could not connect to MongoDB:", error);
  process.exitCode = 1;
}
