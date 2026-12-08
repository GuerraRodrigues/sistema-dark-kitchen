export class HttpError extends Error {
  constructor(statusCode, message, details = undefined) {
    super(message);
    this.name = "HttpError";
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class ValidationError extends HttpError {
  constructor(errors) {
    super(422, "Dados inválidos.", { errors });
    this.name = "ValidationError";
    this.errors = errors;
  }
}
