import { Request, Response } from 'express';
import httpStatus from 'http-status';

import AppError from '../../errors/AppError';
import PrivacyPolicy from './privacyPolicy.model';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';

// Creates the single Privacy Policy record, or updates it. Always responds with the saved document.
const createOrUpdatePrivacyPolicy = catchAsync(async (req: Request, res: Response) => {
  const { privacyPolicy } = req.body;

  if (typeof privacyPolicy !== 'string' || privacyPolicy.trim() === '') {
    throw new AppError(httpStatus.BAD_REQUEST, 'Privacy policy text is required');
  }

  const existed = await PrivacyPolicy.exists({});
  const saved = await PrivacyPolicy.findOneAndUpdate(
    {},
    { $set: { privacyPolicy } },
    { upsert: true, new: true, runValidators: true, sort: { createdAt: 1 } },
  );

  return sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: existed ? 'Privacy Policy updated successfully' : 'Privacy Policy created successfully',
    data: saved,
  });
});

const getPrivacyPolicy = catchAsync(async (req: Request, res: Response) => {
  const privacyPolicy = await PrivacyPolicy.findOne().sort({ createdAt: 1 });

  if (!privacyPolicy) {
    throw new AppError(httpStatus.NOT_FOUND, 'No Privacy Policy found!');
  }

  return sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Privacy Policy retrieved successfully',
    data: privacyPolicy,
  });
});

export default {
  createOrUpdatePrivacyPolicy,
  getPrivacyPolicy,
};
