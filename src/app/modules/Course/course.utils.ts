import { Types, isObjectIdOrHexString } from 'mongoose';
import httpStatus from 'http-status';
import AppError from '../../errors/AppError';
import { UserModel } from '../User/user.model';
import { CourseModel } from './course.model';

/**
 * Multiple-assistant support.
 *
 * `assistantIds` is the source of truth. The legacy `assistantId` field is kept so
 * existing clients keep working, and it always mirrors `assistantIds[0]` (or null).
 *
 * Every write to the assistant list goes through the helpers below. Each one runs
 * as a single atomic update pipeline, so `assistantIds` and `assistantId` can never
 * drift apart. Pipelines are sent through the native driver (`CourseModel.collection`)
 * with explicit ObjectIds, because Mongoose does not cast values inside pipelines.
 */

// Keeps the legacy `assistantId` equal to the first entry of `assistantIds`.
const syncPrimaryAssistantStage = {
  $set: {
    assistantId: { $ifNull: [{ $arrayElemAt: ['$assistantIds', 0] }, null] },
  },
};

const currentAssistantIds = { $ifNull: ['$assistantIds', []] };

const toObjectId = (id: unknown, label: string): Types.ObjectId => {
  if (id instanceof Types.ObjectId) return id;
  if (typeof id !== 'string' || !isObjectIdOrHexString(id)) {
    throw new AppError(httpStatus.BAD_REQUEST, `Invalid ${label}: ${String(id)}`);
  }
  return new Types.ObjectId(id);
};

const uniqueObjectIds = (ids: unknown[], label: string): Types.ObjectId[] => {
  const seen = new Set<string>();
  const result: Types.ObjectId[] = [];
  for (const id of ids) {
    const oid = toObjectId(id, label);
    const key = oid.toHexString();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(oid);
    }
  }
  return result;
};

/**
 * Reads assistant IDs from a request payload. Accepts `assistantIds` as an array
 * (or a single string from a plain form field) and the legacy `assistantId` string.
 * Returns `undefined` for a field that was not sent, so callers can tell
 * "not provided" apart from "provided but empty".
 */
export const readAssistantIdsFromPayload = (
  payload: Record<string, unknown>,
): { assistantIds?: unknown[]; legacyAssistantId?: unknown } => {
  const result: { assistantIds?: unknown[]; legacyAssistantId?: unknown } = {};

  if (payload.assistantIds !== undefined && payload.assistantIds !== null) {
    const raw = payload.assistantIds;
    if (Array.isArray(raw)) {
      result.assistantIds = raw;
    } else if (typeof raw === 'string') {
      result.assistantIds = raw.trim() === '' ? [] : [raw];
    } else {
      throw new AppError(httpStatus.BAD_REQUEST, 'assistantIds must be an array of user IDs');
    }
  }

  const legacy = payload.assistantId;
  if (typeof legacy === 'string' && legacy.trim() !== '') {
    result.legacyAssistantId = legacy;
  } else if (legacy instanceof Types.ObjectId) {
    result.legacyAssistantId = legacy;
  }

  return result;
};

/**
 * Checks that every ID belongs to an existing user with the `assistant` role.
 * Error messages match the original single-assistant endpoint.
 */
/**
 * Why an account cannot be given a course role, or null when it is active: approved
 * (not pending), not blocked, and email verified.
 */
export const inactiveAccountReason = (user: { status?: string; isOtpVerified?: boolean }): string | null => {
  if (user.status === 'blocked') return 'the account is blocked';
  if (user.status === 'pending') return 'the account is waiting for admin approval';
  if (user.status !== 'in-progress') return 'the account is not active';
  if (user.isOtpVerified !== true) return 'the email address has not been verified';
  return null;
};

export const validateAssistantUsers = async (ids: unknown[]): Promise<Types.ObjectId[]> => {
  const objectIds = uniqueObjectIds(ids, 'assistant ID');
  if (objectIds.length === 0) return objectIds;

  const users = await UserModel.find({ _id: { $in: objectIds } }).select('role status isOtpVerified fullName');
  const byId = new Map(users.map((u) => [u._id.toString(), u]));

  for (const oid of objectIds) {
    const user = byId.get(oid.toHexString());
    if (!user) {
      throw new AppError(httpStatus.NOT_FOUND, 'Assistant not found!');
    }
    if (user.role !== 'assistant') {
      throw new AppError(
        httpStatus.BAD_REQUEST,
        `The user you are trying to assign is a ${user.role}, not an assistant!`,
      );
    }
    const problem = inactiveAccountReason(user);
    if (problem) {
      const name = user.fullName ? ` (${user.fullName})` : '';
      throw new AppError(httpStatus.BAD_REQUEST, `This assistant${name} cannot be assigned: ${problem}.`);
    }
  }

  return objectIds;
};

/** Appends assistants to a course (keeps order, ignores duplicates). Returns null if the course does not exist. */
export const addAssistantsToCourse = async (courseId: string, assistantIds: Types.ObjectId[]) => {
  const courseOid = toObjectId(courseId, 'course ID');
  const result = await CourseModel.collection.findOneAndUpdate(
    { _id: courseOid },
    [
      {
        $set: {
          assistantIds: {
            $reduce: {
              input: { $literal: assistantIds },
              initialValue: currentAssistantIds,
              in: {
                $cond: [
                  { $in: ['$$this', '$$value'] },
                  '$$value',
                  { $concatArrays: ['$$value', ['$$this']] },
                ],
              },
            },
          },
        },
      },
      syncPrimaryAssistantStage,
    ],
    { returnDocument: 'after' },
  );
  return result ? CourseModel.findById(courseOid) : null;
};

/** Removes one assistant from a course. Returns null if the course does not exist. */
export const removeAssistantFromCourse = async (courseId: string, assistantId: string) => {
  const courseOid = toObjectId(courseId, 'course ID');
  const assistantOid = toObjectId(assistantId, 'assistant ID');
  const result = await CourseModel.collection.findOneAndUpdate(
    { _id: courseOid },
    [
      {
        $set: {
          assistantIds: {
            $filter: {
              input: currentAssistantIds,
              as: 'a',
              cond: { $ne: ['$$a', assistantOid] },
            },
          },
        },
      },
      syncPrimaryAssistantStage,
    ],
    { returnDocument: 'after' },
  );
  return result ? CourseModel.findById(courseOid) : null;
};

/** Removes an assistant from every course (used when the user account is deleted). */
export const removeAssistantFromAllCourses = async (assistantId: string) => {
  const assistantOid = toObjectId(assistantId, 'assistant ID');
  await CourseModel.collection.updateMany(
    { $or: [{ assistantIds: assistantOid }, { assistantId: assistantOid }] },
    [
      {
        $set: {
          assistantIds: {
            $filter: {
              input: currentAssistantIds,
              as: 'a',
              cond: { $ne: ['$$a', assistantOid] },
            },
          },
        },
      },
      syncPrimaryAssistantStage,
    ],
  );
};

/**
 * One-time, idempotent migration from the single `assistantId` field to `assistantIds`.
 * Runs on every startup; only touches courses that do not have `assistantIds` yet.
 */
export const migrateCourseAssistants = async () => {
  const result = await CourseModel.collection.updateMany({ assistantIds: { $exists: false } }, [
    {
      $set: {
        assistantIds: {
          $cond: [{ $ifNull: ['$assistantId', false] }, ['$assistantId'], []],
        },
      },
    },
    syncPrimaryAssistantStage,
  ]);
  if (result.modifiedCount > 0) {
    console.log(`✅ Migrated ${result.modifiedCount} course(s) to multiple-assistant format`);
  }
};

// Roles whose access is limited to the courses they are assigned to.
export const COURSE_STAFF_ROLES = ['teacher', 'assistant'] as const;
export type TCourseStaffRole = (typeof COURSE_STAFF_ROLES)[number];

export const isCourseStaffRole = (role: unknown): role is TCourseStaffRole =>
  role === 'teacher' || role === 'assistant';

// teacher → course.teacherId, assistant → course.assistantIds
const staffMembershipFilter = (role: TCourseStaffRole, userOid: Types.ObjectId) =>
  role === 'teacher' ? { teacherId: userOid } : { assistantIds: userOid };

// Roles whose access to course content depends on their link to the course.
export type TCourseMemberRole = TCourseStaffRole | 'student';

export const isCourseMemberRole = (role: unknown): role is TCourseMemberRole =>
  role === 'teacher' || role === 'assistant' || role === 'student';

/**
 * Course access check: throws 403 if any EXISTING course in `courseIds` is not linked
 * to the user:
 *   teacher   → course.teacherId
 *   assistant → course.assistantIds
 *   student   → course.students (enrolled)
 * IDs that are missing, malformed or point to a course that does not exist are ignored,
 * so the handler answers exactly as before (e.g. an empty list or its own 404).
 */
export const assertUserCanAccessCourses = async (
  role: TCourseMemberRole,
  userId: string,
  courseIds: unknown[],
) => {
  // Arrays / objects / numbers are never valid IDs. Rejecting them here (instead of
  // skipping them) stops values such as { course: ["<id>"] } from slipping past the check.
  for (const id of courseIds) {
    if (id === undefined || id === null || id === '') continue;
    if (!(id instanceof Types.ObjectId) && typeof id !== 'string') {
      throw new AppError(httpStatus.BAD_REQUEST, 'Invalid course ID');
    }
  }
  const ids = uniqueObjectIds(
    courseIds
      .map((id) => (id instanceof Types.ObjectId ? id : typeof id === 'string' ? id.trim() : id))
      .filter((id) => id instanceof Types.ObjectId || (typeof id === 'string' && isObjectIdOrHexString(id))),
    'course ID',
  );
  if (ids.length === 0) return;

  const userOid = toObjectId(userId, 'user ID');
  const membership =
    role === 'teacher'
      ? { teacherId: userOid }
      : role === 'assistant'
        ? { assistantIds: userOid }
        : { students: userOid };

  // One query: every existing course among `ids` must match the membership filter.
  const notLinked = await CourseModel.exists({ _id: { $in: ids }, $nor: [membership] });

  if (notLinked) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      role === 'student' ? 'You are not enrolled in this course!' : 'You are not assigned to this course!',
    );
  }
};

/** IDs of every course the teacher / assistant is assigned to. */
export const getStaffCourseIds = async (role: TCourseStaffRole, userId: string): Promise<Types.ObjectId[]> => {
  return CourseModel.find(staffMembershipFilter(role, toObjectId(userId, 'user ID'))).distinct('_id');
};
