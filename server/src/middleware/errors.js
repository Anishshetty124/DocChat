import multer from "multer";

export function notFound(request, response) {
  response.status(404).json({ error: "That endpoint does not exist." });
}

export function handleError(error, request, response, next) {
  if (response.headersSent) return next(error);
  if (error?.statusCode >= 400 && error.statusCode < 500) {
    return response.status(error.statusCode).json({ error: error.message });
  }
  if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
    return response.status(413).json({ error: "Files must be no larger than 1 MB." });
  }
  if (error?.name === "ValidationError") {
    return response.status(400).json({ error: "Please check the submitted information." });
  }
  if (error?.code === 11000) {
    return response.status(409).json({ error: "An account with that email already exists." });
  }
  console.error("Request failed:", error);
  return response.status(500).json({ error: "Something went wrong. Please try again." });
}
