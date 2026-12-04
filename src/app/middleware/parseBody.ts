import { NextFunction, Request, Response } from 'express';
import httpStatus from 'http-status';
import AppError from '../errors/AppError';

/**
 * Multipart routes send their JSON payload as a string in the `body` form field.
 * This replaces req.body with the parsed object. Bad JSON gives a 400 (not a 500), and
 * a missing body (Express 5 leaves req.body undefined) becomes an empty object.
 */
const parseBody = (req: Request, _res: Response, next: NextFunction) => {
  if (req.body === undefined || req.body === null) {
    req.body = {};
    return next();
  }

  const raw = req.body.body;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return next(new AppError(httpStatus.BAD_REQUEST, 'The "body" field must be a JSON object'));
      }
      req.body = parsed;
    } catch {
      return next(new AppError(httpStatus.BAD_REQUEST, 'The "body" field is not valid JSON'));
    }
  }
  next();
};

export default parseBody;
