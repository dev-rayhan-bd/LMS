import { Request, Response } from 'express';
import httpStatus from 'http-status';

import AppError from '../../errors/AppError';
import About from './about.model';
import sendResponse from '../../utils/sendResponse';
import catchAsync from '../../utils/catchAsync';

// Creates the single "About us" record, or updates it. Always responds with the saved document.
const createOrUpdateTerms = catchAsync(async (req: Request, res: Response) => {
  const { aboutUs } = req.body;

  if (typeof aboutUs !== 'string' || aboutUs.trim() === '') {
    throw new AppError(httpStatus.BAD_REQUEST, 'About us text is required');
  }

  const existed = await About.exists({});
  const saved = await About.findOneAndUpdate(
    {},
    { $set: { aboutUs } },
    { upsert: true, new: true, runValidators: true, sort: { createdAt: 1 } },
  );

  return sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: existed ? 'About us updated successfully' : 'About us created successfully',
    data: saved,
  });
});

const getTerms = catchAsync(async (req: Request, res: Response) => {
  const about = await About.findOne().sort({ createdAt: 1 });

  if (!about) {
    throw new AppError(httpStatus.NOT_FOUND, 'No About us!');
  }

  return sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'About us retrieved successfully',
    data: about,
  });
});

export default {
  createOrUpdateTerms,
  getTerms,
};
