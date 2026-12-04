import { Request, Response } from 'express';
import httpStatus from 'http-status';

import AppError from '../../errors/AppError';
import Terms from './terms.model';
import sendResponse from '../../utils/sendResponse';
import catchAsync from '../../utils/catchAsync';

// Creates the single Terms & Conditions record, or updates it. Always responds with the saved document.
const createOrUpdateTerms = catchAsync(async (req: Request, res: Response) => {
  const { termsCondition } = req.body;

  if (typeof termsCondition !== 'string' || termsCondition.trim() === '') {
    throw new AppError(httpStatus.BAD_REQUEST, 'Terms & Conditions text is required');
  }

  const existed = await Terms.exists({});
  const saved = await Terms.findOneAndUpdate(
    {},
    { $set: { termsCondition } },
    { upsert: true, new: true, runValidators: true, sort: { createdAt: 1 } },
  );

  return sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: existed ? 'Terms & Condition updated successfully' : 'Terms & Condition created successfully',
    data: saved,
  });
});

const getTerms = catchAsync(async (req: Request, res: Response) => {
  const terms = await Terms.findOne().sort({ createdAt: 1 });

  if (!terms) {
    throw new AppError(httpStatus.NOT_FOUND, 'No Terms found!');
  }

  return sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Terms retrieved successfully',
    data: terms,
  });
});

export default {
  createOrUpdateTerms,
  getTerms,
};
