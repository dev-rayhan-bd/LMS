import { Request, Response } from 'express';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import httpStatus from 'http-status';
import { NotificationModel } from './notification.model';
import AppError from '../../errors/AppError';
import { DEFAULT_LIMIT, MAX_LIMIT } from '../../builder/QueryBuilder';

// Same page / limit rules as every other list (a negative page or a huge limit is clamped).
const readPaging = (query: Record<string, unknown>) => {
  const page = Math.floor(Number(query?.page));
  const limit = Math.floor(Number(query?.limit));
  return {
    page: Number.isFinite(page) && page >= 1 ? page : 1,
    limit: Number.isFinite(limit) && limit >= 1 ? Math.min(limit, MAX_LIMIT) : DEFAULT_LIMIT,
  };
};



const getMyNotifications = catchAsync(async (req: Request, res: Response) => {
  const userId = req.user.userId;
  

  const { page, limit } = readPaging(req.query);
  const skip = (page - 1) * limit;


  const notifications = await NotificationModel.find({ user: userId })
    .sort({ createdAt: -1 }) 
    .skip(skip)
    .limit(limit);


  const total = await NotificationModel.countDocuments({ user: userId });
  const totalPages = Math.ceil(total / limit);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Notifications retrieved successfully',
    data: {
      notifications,
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
    },
  });
});

const markAsRead = catchAsync(async (req: Request, res: Response) => {
  const userId = req.user.userId;
  
  await NotificationModel.updateMany(
    { user: userId, isRead: false },
    { isRead: true }
  );

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'All notifications marked as read',
    data: null,
  });
});

const markSingleAsRead = catchAsync(async (req: Request, res: Response) => {
  const { id } = req.params; 
  const userId = req.user.userId;

  const result = await NotificationModel.findOneAndUpdate(
    { _id: id, user: userId },
    { isRead: true },
    { new: true }
  );

  if (!result) {
    throw new AppError(httpStatus.NOT_FOUND, 'Notification not found');
  }

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Notification marked as read',
    data: result,
  });
});


const getAdminNotifications = catchAsync(async (req: Request, res: Response) => {
  const { page, limit } = readPaging(req.query);
  const skip = (page - 1) * limit;


  const notifications = await NotificationModel.find({ role: 'superAdmin' })
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit);

  const total = await NotificationModel.countDocuments({ role: 'superAdmin' });
  const totalPages = Math.ceil(total / limit);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Admin notifications retrieved successfully',
    data: {
      notifications,
      pagination: { page, limit, total, totalPages },
    },
  });
});

export const NotificationController = { getMyNotifications, markAsRead,markSingleAsRead,getAdminNotifications };