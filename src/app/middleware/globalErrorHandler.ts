/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable no-unused-vars */
import { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';
import config from '../config';
import { TErrorSources } from '../interface/error';
import handleZodError from '../errors/handleZodError';
import handleValidationError from '../errors/handleValidateError';
import handleCastError from '../errors/handleCastError';
import handleDuplicateError from '../errors/handleDuplicateError';
import AppError from '../errors/AppError';
import { MulterError } from 'multer';




const globalErrorHandler: ErrorRequestHandler = (err, req, res, next): void => {
  // console.log(err.statusCode);
  //setting default values
  let statusCode = 500;
  let message = 'Something went wrong!';
  let errorSources: TErrorSources = [
    {
      path: '',
      message: 'Something went wrong',
    },
  ];

  if (err instanceof ZodError) {
    const simplifiedError = handleZodError(err);
    statusCode = simplifiedError?.statusCode;
    message = simplifiedError?.message;
    errorSources = simplifiedError?.errorSources;
  } else if (err?.name === 'ValidationError') {
    const simplifiedError = handleValidationError(err);
    statusCode = simplifiedError?.statusCode;
    message = simplifiedError?.message;
    errorSources = simplifiedError?.errorSources;
  } else if (err?.name === 'CastError') {
    const simplifiedError = handleCastError(err);
    statusCode = simplifiedError?.statusCode;
    message = simplifiedError?.message;
    errorSources = simplifiedError?.errorSources;
  } else if (err?.code === 11000) {
    const simplifiedError = handleDuplicateError(err);
    statusCode = simplifiedError?.statusCode;
    message = simplifiedError?.message;
    errorSources = simplifiedError?.errorSources;
  } else if (err instanceof AppError) {
    statusCode = err?.statusCode;
    message = err.message;
    errorSources = [
      {
        path: '',
        message: err?.message,
      },
    ];
  } else if (err instanceof MulterError) {
    statusCode = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : err.message;
    errorSources = [{ path: err.field ?? '', message }];
  } else if (err instanceof Error) {
    // Errors that carry their own client-error status (malformed JSON body, payload too large,
    // multer fileFilter, ...) keep it instead of becoming a 500.
    const ownStatus = Number((err as any).status ?? (err as any).statusCode);
    if (ownStatus >= 400 && ownStatus < 500) statusCode = ownStatus;
    else if (err.message === 'Only images and PDFs are allowed!') statusCode = 400;
    message = err.message;
    errorSources = [
      {
        path: '',
        message: err?.message,
      },
    ];
  }

  console.error(`❌ [${statusCode}] ${req.method} ${req.originalUrl} — ${message}`);

  // An unexpected 500 can carry internal details (driver/SDK messages); hide them in production.
  if (statusCode >= 500 && !(err instanceof AppError) && config.NODE_ENV === 'production') {
    message = 'Something went wrong!';
    errorSources = [{ path: '', message }];
  }

  //ultimate return
  // The raw `err` object is never sent: it can contain secrets (e.g. an axios error carries the
  // request's Authorization header) and internal details. The stack is sent in development only.
  res.status(statusCode).json({
    success: false,
    message,
    errorSources,
    stack: config.NODE_ENV === 'development' ? err?.stack : null,
  });
};

export default globalErrorHandler;
