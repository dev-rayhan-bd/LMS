import { NextFunction, Request, Response } from 'express';
import { isObjectIdOrHexString, Types } from 'mongoose';
import httpStatus from 'http-status';
import AppError from '../errors/AppError';
import catchAsync from '../utils/catchAsync';
import { assertUserCanAccessCourses, isCourseMemberRole } from '../modules/Course/course.utils';
import { ClassModel } from '../modules/Class/class.model';
import { TaskModel } from '../modules/Task/task.model';
import { SubmissionModel } from '../modules/Submission/submission.model';
import { AnnouncementModel, CommentModel } from '../modules/Announcement/announcement.model';
import { UserModel } from '../modules/User/user.model';

/**
 * Course access check for the `teacher`, `assistant` and `student` roles.
 *
 * Works out which course(s) a request touches and rejects it with 403 unless the
 * logged-in user is linked to every one of them:
 *   teacher   → course.teacherId
 *   assistant → course.assistantIds
 *   student   → course.students (enrolled)
 * superAdmin passes straight through. Parents are checked per route (see parentOfStudent).
 *
 * A resolver returns the course IDs for a request. If the referenced record or course
 * does not exist, the check is skipped and the handler answers exactly as before
 * (e.g. an empty list or its own 404).
 *
 * Place this AFTER multer/parseBody/validateRequest when the IDs come from the body.
 */
type CourseIdResolver = (req: Request) => Promise<unknown[]>;

export const courseAccess = (resolver: CourseIdResolver) =>
  catchAsync(async (req: Request, _res: Response, next: NextFunction) => {
    const role = req.user?.role;
    if (!isCourseMemberRole(role)) return next();

    const courseIds = await resolver(req);
    await assertUserCanAccessCourses(role, req.user.userId, courseIds);
    next();
  });

/**
 * For routes that take a student ID in a param:
 *   parent  → must be one of that student's parents (student.parentIds)
 *   student → may only ask for their own ID
 * Other roles pass through (course staff are checked by courseAccess).
 */
export const studentParamAccess = (paramName: string) =>
  catchAsync(async (req: Request, _res: Response, next: NextFunction) => {
    const role = req.user?.role;
    const studentId = req.params?.[paramName];

    if (role === 'student') {
      if (studentId !== req.user.userId) {
        throw new AppError(httpStatus.FORBIDDEN, "You can only view your own progress.");
      }
    } else if (role === 'parent') {
      const id = typeof studentId === 'string' && isObjectIdOrHexString(studentId) ? studentId : null;
      const isParent = id
        ? await UserModel.exists({ _id: id, role: 'student', parentIds: req.user.userId })
        : null;
      if (!isParent) {
        throw new AppError(httpStatus.FORBIDDEN, "Access Denied: You are not this student's parent.");
      }
    }
    next();
  });

// ─────────────────────────────── helpers ───────────────────────────────

// Lookups only run for well-formed IDs; anything else is left to the handler,
// which answers exactly as it did before this check existed.
// Arrays / objects are rejected outright so they cannot be used to dodge the check.
const asId = (value: unknown): string | null => {
  if (value === undefined || value === null || value === '') return null;
  if (value instanceof Types.ObjectId) return value.toHexString();
  if (typeof value !== 'string') throw new AppError(httpStatus.BAD_REQUEST, 'Invalid ID');
  return isObjectIdOrHexString(value) ? value : null;
};

const courseOfClass = async (classId: unknown): Promise<unknown[]> => {
  const id = asId(classId);
  if (!id) return [];
  const doc = await ClassModel.findById(id).select('course').lean();
  return doc ? [doc.course] : [];
};

const courseOfTask = async (taskId: unknown): Promise<unknown[]> => {
  const id = asId(taskId);
  if (!id) return [];
  const doc = await TaskModel.findById(id).select('course').lean();
  return doc ? [doc.course] : [];
};

// The submission's course field is sent by the student, so the task's course is the
// trustworthy one. Both are checked so neither can point at someone else's course.
const courseOfSubmission = async (submissionId: unknown): Promise<unknown[]> => {
  const id = asId(submissionId);
  if (!id) return [];
  const doc = await SubmissionModel.findById(id).select('task course').lean();
  if (!doc) return [];
  return [...(await courseOfTask(doc.task)), doc.course];
};

const courseOfAnnouncement = async (announcementId: unknown): Promise<unknown[]> => {
  const id = asId(announcementId);
  if (!id) return [];
  const doc = await AnnouncementModel.findById(id).select('courseId').lean();
  return doc ? [doc.courseId] : [];
};

// A comment belongs to an announcement, a class or a task. Every target it names is
// checked, and so is the thread it replies to (walked up, bounded), so no field can
// point at a course the user is not linked to.
const courseOfCommentTarget = async (target: {
  announcementId?: unknown;
  classId?: unknown;
  taskId?: unknown;
  parentCommentId?: unknown;
}): Promise<unknown[]> => {
  const courseIds: unknown[] = [];
  let current: typeof target | null = target;
  for (let depth = 0; current && depth < 10; depth++) {
    if (current.announcementId) courseIds.push(...(await courseOfAnnouncement(current.announcementId)));
    if (current.classId) courseIds.push(...(await courseOfClass(current.classId)));
    if (current.taskId) courseIds.push(...(await courseOfTask(current.taskId)));

    const parentId = asId(current.parentCommentId);
    if (!parentId) break;
    current = (await CommentModel.findById(parentId)
      .select('announcementId classId taskId parentCommentId')
      .lean()) as typeof target | null;
  }
  return courseIds;
};

// ─────────────────────────────── resolvers ───────────────────────────────

export const CourseResolvers = {
  /** Course ID in a route param, e.g. /:courseId */
  param:
    (name: string): CourseIdResolver =>
    async (req) =>
      [req.params?.[name]],

  /** Course ID in the request body, e.g. { course } or { courseId } */
  body:
    (name: string): CourseIdResolver =>
    async (req) =>
      [req.body?.[name]],

  /** Class ID in a route param → its course */
  classParam:
    (name: string): CourseIdResolver =>
    async (req) =>
      courseOfClass(req.params?.[name]),

  /** Task ID in a route param → its course */
  taskParam:
    (name: string): CourseIdResolver =>
    async (req) =>
      courseOfTask(req.params?.[name]),

  /** Task ID in the request body → its course */
  taskBody:
    (name: string): CourseIdResolver =>
    async (req) =>
      courseOfTask(req.body?.[name]),

  /** Submission ID in a route param → its task's course */
  submissionParam:
    (name: string): CourseIdResolver =>
    async (req) =>
      courseOfSubmission(req.params?.[name]),

  /** Announcement ID in a route param → its course */
  announcementParam:
    (name: string): CourseIdResolver =>
    async (req) =>
      courseOfAnnouncement(req.params?.[name]),

  /** New comment: body.announcementId / classId / taskId / parentCommentId → course */
  commentBody: (): CourseIdResolver => async (req) => courseOfCommentTarget(req.body ?? {}),

  /** Existing comment ID in a route param → course of what it was posted on */
  commentParam:
    (name: string): CourseIdResolver =>
    async (req) => {
      const id = asId(req.params?.[name]);
      if (!id) return [];
      const comment = await CommentModel.findById(id)
        .select('announcementId classId taskId parentCommentId')
        .lean();
      return comment ? courseOfCommentTarget(comment as any) : [];
    },

  /** Offline marking: both the task's course and the course sent in the body */
  offlineSubmissionBody: (): CourseIdResolver => async (req) => [
    ...(await courseOfTask(req.body?.task)),
    req.body?.course,
  ],

  /**
   * Attendance marking: body is one record or { attendances: [...] } (same shape the
   * controller reads). Checks both the course sent in each record and the real course
   * of its class, so a record cannot pair someone else's class with your own course.
   */
  attendanceBody: (): CourseIdResolver => async (req) => {
    const body = req.body ?? {};
    const items: any[] = body.attendances ? (Array.isArray(body.attendances) ? body.attendances : []) : [body];
    const courseIds: unknown[] = [];
    for (const item of items) {
      courseIds.push(item?.course);
      courseIds.push(...(await courseOfClass(item?.class)));
    }
    return courseIds;
  },
};
