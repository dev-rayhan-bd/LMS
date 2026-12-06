import QueryBuilder from "../../builder/QueryBuilder";
import AppError from "../../errors/AppError";
import { sendNotificationToCourse, sendPushNotification, notifyParentsOfCourseStudents } from "../../utils/sendNotification";
import { ClassModel } from "../Class/class.model";
import { CourseModel } from "../Course/course.model";
import { TaskModel } from "../Task/task.model";
import { IAnnouncement, IComment } from "./announcement.interface";
import { AnnouncementModel, CommentModel } from "./announcement.model";
import httpStatus from 'http-status';
import { UserModel } from "../User/user.model";
// First 40 characters for a push preview. Counts whole characters (an emoji is never cut
// in half) and adds "..." only when something was actually cut off.
const PREVIEW_LENGTH = 40;

const HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'",
};

// Announcement details come from the dashboard's rich-text editor as HTML ("<p>X1 for you</p>").
// A push notification is plain text, so tags are dropped, block ends become spaces and the
// common entities are decoded before the preview is cut.
const htmlToPlainText = (html: string) =>
  html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6])>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(nbsp|amp|lt|gt|quot|apos|#39);/gi, (_, name: string) => HTML_ENTITIES[name.toLowerCase()] ?? ' ')
    .replace(/&#(\d{1,7});/g, (_, code: string) => (Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : ' '))
    .replace(/\s+/g, ' ')
    .trim();

const previewText = (text: unknown) => {
  const chars = Array.from(htmlToPlainText(String(text ?? '')));
  return chars.length > PREVIEW_LENGTH ? `${chars.slice(0, PREVIEW_LENGTH).join('')}...` : chars.join('');
};

const createAnnouncementIntoDB = async (payload: IAnnouncement) => {

  const isCourseExist = await CourseModel.findById(payload.courseId);
  if (!isCourseExist) {
    throw new AppError(httpStatus.NOT_FOUND, "Course not found! You cannot create an announcement for a non-existing course.");
  }

  const result = await AnnouncementModel.create(payload);

  const author = await UserModel.findById(payload.createdBy).select('role').lean();
  const authorLabel = author?.role === 'assistant' ? 'assistant' : author?.role === 'superAdmin' ? 'admin' : 'teacher';
  const preview = previewText(payload.details);

  // Notify all students in the course
  await sendNotificationToCourse(
    payload.courseId.toString(),
    'New Announcement! 📢',
    `New update from ${authorLabel}: "${preview}"`,
    'announcement'
  );  // Notify parents of all students in the course
  await notifyParentsOfCourseStudents(
    payload.courseId.toString(),
    'New Announcement for [StudentName] \ud83d\udce2',
    `New announcement for [StudentName]: "${preview}"`,
    'announcement'
  );  return result;
};

const getAnnouncementsByCourseFromDB = async (courseId: string, query: Record<string, unknown>) => {
  // Find announcements by courseId
  const announcementQuery = new QueryBuilder(
    AnnouncementModel.find({ courseId: courseId }),
    query
  ).sort().paginate();

  // Populate creator and nested comments with replies
  announcementQuery.modelQuery.populate([
    { path: 'createdBy', select: 'fullName image role' },
    { 
      path: 'comments', 
      strictPopulate: false, // Fixes the "StrictPopulateError"
      match: { parentCommentId: null, isHidden: { $ne: true } }, // Only top-level, visible comments
      select: '-reportedBy',
      populate: [
        { path: 'user', select: 'fullName image role' },
        { 
          path: 'replies', 
          strictPopulate: false, // Allows populating nested replies virtual
          match: { isHidden: { $ne: true } },
          select: '-reportedBy',
          populate: { path: 'user', select: 'fullName image role' } 
        }
      ] 
    }
  ]);

  const result = await announcementQuery.modelQuery;
  const meta = await announcementQuery.countTotal();
  return { meta, result };
};

// const addCommentIntoDB = async (payload: IComment) => {


//       // 1. Validate if the Announcement exists
//   const isAnnouncementExist = await AnnouncementModel.findById(payload.announcementId);
//   if (!isAnnouncementExist) {
//     throw new AppError(httpStatus.NOT_FOUND, "Announcement not found! You cannot comment on a non-existing announcement.");
//   }

//   // 2. If it's a reply, validate if the parent comment exists
//   if (payload.parentCommentId) {
//     const isParentCommentExist = await CommentModel.findById(payload.parentCommentId);
//     if (!isParentCommentExist) {
//       throw new AppError(httpStatus.NOT_FOUND, "The comment you are trying to reply to does not exist.");
//     }
//   }
//   const result = await CommentModel.create(payload);

//   // If this is a reply (teacher/assistant replying to a student)
//   if (payload.parentCommentId) {
//     const parentComment = await CommentModel.findById(payload.parentCommentId);
//     if (parentComment) {
//       await sendPushNotification(
//         parentComment.user.toString(),
//         'New Reply on your comment! 💬',
//         `Teacher replied to your comment in the course announcement.`,
//         'announcement'
//       );
//     }
//   }
//   return await result.populate('user', 'fullName image role');
// };



const COMMENT_TARGETS = ['announcementId', 'classId', 'taskId'] as const;

const addCommentIntoDB = async (payload: IComment) => {
  // A comment belongs to exactly one announcement, class or task.
  const targets = COMMENT_TARGETS.filter((key) => !!payload[key]);
  if (targets.length === 0) {
    throw new AppError(httpStatus.BAD_REQUEST, "Please provide announcementId, classId, or taskId.");
  }
  if (targets.length > 1) {
    throw new AppError(httpStatus.BAD_REQUEST, "Provide only one of announcementId, classId or taskId.");
  }
  const targetKey = targets[0];
  const targetId = String(payload[targetKey]);

  if (targetKey === 'announcementId') {
    const isAnnouncementExist = await AnnouncementModel.exists({ _id: targetId });
    if (!isAnnouncementExist) {
      throw new AppError(httpStatus.NOT_FOUND, "Announcement not found!");
    }
  } else if (targetKey === 'classId') {
    const isClassExist = await ClassModel.exists({ _id: targetId });
    if (!isClassExist) {
      throw new AppError(httpStatus.NOT_FOUND, "Class not found!");
    }
  } else {
    const isTaskExist = await TaskModel.exists({ _id: targetId });
    if (!isTaskExist) {
      throw new AppError(httpStatus.NOT_FOUND, "Task not found!");
    }
  }

  let parentComment = null;
  let threadParentId: unknown = null;
  if (payload.parentCommentId) {
    parentComment = await CommentModel.findById(payload.parentCommentId).select('user announcementId classId taskId parentCommentId isHidden');
    if (!parentComment || parentComment.isHidden) {
      throw new AppError(httpStatus.NOT_FOUND, "The comment you are trying to reply to does not exist.");
    }
    // A reply must stay in the same thread as the comment it answers.
    if (String(parentComment[targetKey] ?? '') !== targetId) {
      throw new AppError(httpStatus.BAD_REQUEST, "The reply must belong to the same post as the comment it answers.");
    }
    // Threads are one level deep (lists show comments and their replies only), so a reply
    // to a reply is attached to the top-level comment and stays visible.
    threadParentId = parentComment.parentCommentId ?? parentComment._id;
    // Replies under a hidden top-level comment are never shown either.
    if (parentComment.parentCommentId) {
      const top = await CommentModel.findById(parentComment.parentCommentId).select('isHidden').lean();
      if (!top || top.isHidden) {
        throw new AppError(httpStatus.NOT_FOUND, "The comment you are trying to reply to does not exist.");
      }
    }
  }

  const result = await CommentModel.create({
    user: payload.user,
    comment: payload.comment,
    [targetKey]: targetId,
    parentCommentId: threadParentId,
  } as any);

  if (parentComment && parentComment.user.toString() !== payload.user.toString()) {
    await sendPushNotification(
      parentComment.user.toString(),
      'New Reply on your comment! 💬',
      `Someone replied to your comment.`,
      'general'
    );
  }

  await result.populate('user', 'fullName image role');
  const comment = result.toObject();
  delete (comment as any).reportedBy;
  return comment;
};

const deleteAnnouncementFromDB = async (id: string) => {
  const announcement = await AnnouncementModel.findByIdAndDelete(id);
  if (!announcement) {
    throw new AppError(httpStatus.NOT_FOUND, "Announcement not found!");
  }
  await CommentModel.deleteMany({ announcementId: id }); // Delete associated comments
  return announcement;
};

const AUTO_HIDE_REPORTS = 3;

const reportCommentInDB = async (commentId: string, userId: string, reason: string) => {
  const comment = await CommentModel.findById(commentId).select('user');
  if (!comment) {
    throw new AppError(httpStatus.NOT_FOUND, "Comment not found!");
  }
  if (comment.user.toString() === userId) {
    throw new AppError(httpStatus.BAD_REQUEST, "You cannot report your own comment.");
  }

  // Atomic: the report is only added if this user has not reported the comment yet.
  const updated = await CommentModel.findOneAndUpdate(
    { _id: commentId, 'reportedBy.user': { $ne: userId } },
    { $push: { reportedBy: { user: userId, reason, createdAt: new Date() } } },
    { new: true },
  ).select('-reportedBy');

  if (!updated) {
    throw new AppError(httpStatus.BAD_REQUEST, "You have already reported this comment.");
  }

  // Reported by AUTO_HIDE_REPORTS different users: hide it from every list.
  const hidden = await CommentModel.findOneAndUpdate(
    { _id: commentId, [`reportedBy.${AUTO_HIDE_REPORTS - 1}`]: { $exists: true }, isHidden: { $ne: true } },
    { $set: { isHidden: true } },
    { new: true },
  ).select('-reportedBy');
  return hidden ?? updated;
};

export const AnnouncementServices = {
  createAnnouncementIntoDB,
  getAnnouncementsByCourseFromDB,
  addCommentIntoDB,
  deleteAnnouncementFromDB,
  reportCommentInDB
};