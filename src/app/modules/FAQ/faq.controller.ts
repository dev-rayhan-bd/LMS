import { Request, Response } from 'express';
import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import AppError from '../../errors/AppError';
import { FAQServices } from './faq.services';

// Only the question and the answer are stored; both must be non-empty text when sent.
const pickFaqFields = (body: any, requireAll: boolean) => {
  const payload: Record<string, string> = {};
  for (const key of ['Ques', 'Answere'] as const) {
    const value = body?.[key];
    if (value === undefined) {
      if (requireAll) throw new AppError(httpStatus.BAD_REQUEST, `${key} is required`);
      continue;
    }
    if (typeof value !== 'string' || value.trim() === '') {
      throw new AppError(httpStatus.BAD_REQUEST, `${key} must be a non-empty text`);
    }
    payload[key] = value.trim();
  }
  return payload as any;
};

const getAllFaq = catchAsync(async (req: Request, res: Response) => {
  const result = await FAQServices.getAllFAQFromDB(req?.query);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'FAQ retrived succesfully!',
    data: result,
  });
});

const getSingleFAQ = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const result = await FAQServices.getSingleFAQFromDB(id as string);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'FAQ retrived succesfully!',
    data: result,
  });
});

const createFAQ = catchAsync(async (req: Request, res: Response) => {
  const result = await FAQServices.addFAQIntoDB(pickFaqFields(req.body, true));
  sendResponse(res, {
    success: true,
    message: 'FAQ Created Successfull',
    statusCode: httpStatus.CREATED,
    data: result,
  });
});

const deleteFaq = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const result = await FAQServices.deleteFAQFromDB(id as string);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'FAQ deleted successfully!',
    data: result,
  });
});

const editFaq = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params;
  const result = await FAQServices.updateFAQFromDB(id as string, pickFaqFields(req.body, false));
  sendResponse(res, {
    success: true,
    message: `FAQ Edited Succesfull`,
    statusCode: httpStatus.OK,
    data: result,
  });
});

export const FaqControllers = {
  createFAQ, editFaq, getAllFaq, getSingleFAQ, deleteFaq
};
