/* eslint-disable @typescript-eslint/no-explicit-any */

import AppError from "../../errors/AppError";
import { TEditProfile } from "./user.constant";
import httpStatus from 'http-status';
import { UserModel } from "./user.model";
import QueryBuilder from "../../builder/QueryBuilder";
import { sendPushNotification, notifyParentsOfProfileChange } from "../../utils/sendNotification";
import { CourseModel } from "../Course/course.model";
import { removeAssistantFromAllCourses } from '../Course/course.utils';
import { StudentProgressModel } from "../Report/report.model";
import { AttendanceModel } from "../Attendence/attendence.model";
import { SubmissionModel } from "../Submission/submission.model";
import { NotificationModel } from "../Notification/notification.model";
import { CommentModel } from "../Announcement/announcement.model";



const updateProfileFromDB = async (id: string, payload: TEditProfile) => {

  const currentUser = await UserModel.findById(id);

  if (!currentUser) {
    throw new AppError(httpStatus.NOT_FOUND, "User not found!");
  }

  const changedFields: string[] = [];
  if (payload.firstName && payload.firstName !== currentUser.firstName) changedFields.push('name');
  if (payload.lastName && payload.lastName !== currentUser.lastName) changedFields.push('name');
  if (payload.contact && payload.contact !== currentUser.contact) changedFields.push('contact');
  // dob arrives as a Date (zod transform); compare timestamps, not a Date with a string.
  if (
    payload.dob &&
    new Date(payload.dob as any).getTime() !== (currentUser.dob ? new Date(currentUser.dob).getTime() : NaN)
  ) changedFields.push('date of birth');
  if (payload.gender && payload.gender !== currentUser.gender) changedFields.push('gender');

  const firstName = payload.firstName || currentUser.firstName;
  const lastName = payload.lastName || currentUser.lastName;

  if (payload.firstName || payload.lastName) {
    payload.fullName = `${firstName} ${lastName}`;
  }

  const result = await UserModel.findByIdAndUpdate(id, payload, {
    new: true,
    runValidators: true,
  });

  // If student's profile changed, notify all their parents
  if (currentUser.role === 'student' && changedFields.length > 0 && currentUser.parentIds && currentUser.parentIds.length > 0) {
    await notifyParentsOfProfileChange(id, changedFields);
  }

  return result;
};
const getMyProfileFromDB = async (id: string) => {
  const result = await UserModel.findById(id).populate({
    path: 'parentIds',
    select: 'fullName image contact email', 
  });

  if (!result) {
    throw new AppError(httpStatus.NOT_FOUND, "User not found!");
  }
  return result; 
};
/**
 * GET /user/single/:id. Admin, teachers, assistants, the user themself and a parent of
 * that student get the full profile (with parents); other students/parents get the
 * public fields only.
 */
const getProfileForViewer = async (id: string, viewer?: { userId?: string; role?: string }) => {
  const viewerId = viewer?.userId ? String(viewer.userId) : '';
  if (seesFullProfiles(viewer?.role) || viewerId === String(id)) {
    return getMyProfileFromDB(id);
  }
  if (viewer?.role === 'parent' && viewerId) {
    const isMyChild = await UserModel.exists({ _id: id, parentIds: viewerId });
    if (isMyChild) return getMyProfileFromDB(id);
  }
  const result = await UserModel.findById(id).select(PUBLIC_PROFILE_FIELDS);
  if (!result) {
    throw new AppError(httpStatus.NOT_FOUND, "User not found!");
  }
  return result;
};

const getSingleProfileFromDB = async (id: string, ) => {
  const result = await UserModel.findById(id);

  return result;
};


/**
 * Deletes a user and every reference to them, so no course/report keeps pointing at a
 * missing account. Used both by "delete my profile" and by the admin delete, so the
 * two behave identically.
 */
const deleteUserWithCleanup = async (id: string) => {
  const user = await UserModel.findById(id);
  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, 'User not found!');
  }

  // Never leave the system without an administrator.
  if (user.role === 'superAdmin') {
    const otherAdmins = await UserModel.countDocuments({ role: 'superAdmin', _id: { $ne: user._id } });
    if (otherAdmins === 0) {
      throw new AppError(httpStatus.BAD_REQUEST, 'The last super admin account cannot be deleted.');
    }
  }

  if (user.role === 'student') {
    // Remove from courses and keep totalEnrolled equal to the real number of students.
    await CourseModel.updateMany({ students: user._id }, [
      {
        $set: {
          students: { $filter: { input: '$students', as: 's', cond: { $ne: ['$$s', user._id] } } },
        },
      },
      { $set: { totalEnrolled: { $size: '$students' } } },
    ], { updatePipeline: true });
    await StudentProgressModel.deleteMany({ student: user._id });
    await AttendanceModel.deleteMany({ student: user._id });
    await SubmissionModel.deleteMany({ student: user._id });
  }

  if (user.role === 'teacher' || user.role === 'assistant') {
    await CourseModel.updateMany({ teacherId: user._id }, { $set: { teacherId: null } });
    // Removes only this assistant; other assistants on the same courses stay assigned.
    await removeAssistantFromAllCourses(id);
  }

  if (user.role === 'parent') {
    await UserModel.updateMany({ parentIds: user._id }, { $pull: { parentIds: user._id } });
  }

  await NotificationModel.deleteMany({ user: user._id });

  // Their comments (and the replies under them) would otherwise show a missing author.
  const ownComments = await CommentModel.find({ user: user._id }).select('_id').lean();
  const ownCommentIds = ownComments.map((c) => c._id);
  await CommentModel.deleteMany({
    $or: [{ user: user._id }, { parentCommentId: { $in: ownCommentIds } }],
  });
  await CommentModel.updateMany({ 'reportedBy.user': user._id }, { $pull: { reportedBy: { user: user._id } } });

  return await UserModel.findByIdAndDelete(id);
};

const deletePrifileFromDB = async (id: string) => deleteUserWithCleanup(id);

const deleteUserFromDB = async (id: string) => deleteUserWithCleanup(id);

// What a student or parent may see about another user (name, picture, role, email for
// finding a parent/child). Phone, birthday, status and family links stay private.
const PUBLIC_PROFILE_FIELDS = '_id firstName lastName fullName image role email about';
const PRIVATE_QUERY_FIELDS = new Set(['contact', 'dob', 'gender', 'status', 'parentIds', 'isOtpVerified']);
const seesFullProfiles = (role?: string) =>
  role === 'superAdmin' || role === 'teacher' || role === 'assistant';

const getAllUserFromDB = async (query: Record<string, unknown>, viewerRole?: string) => {
  const full = seesFullProfiles(viewerRole);
  // Students/parents cannot filter or sort by private fields either (that would leak them).
  const safeQuery = full
    ? query
    : Object.fromEntries(
        Object.entries(query ?? {}).filter(([key]) => !PRIVATE_QUERY_FIELDS.has(key.split('.')[0]))
      );
  if (!full && typeof safeQuery.sort === 'string') {
    safeQuery.sort = safeQuery.sort
      .split(',')
      .filter((p) => !PRIVATE_QUERY_FIELDS.has(p.trim().replace(/^-/, '').split('.')[0]))
      .join(',');
  }
  delete (safeQuery as Record<string, unknown>).fields;

  const queryBuilder = new QueryBuilder(UserModel.find(), safeQuery);
  queryBuilder.search(["firstName", "lastName", "email", "role"]).filter().sort().paginate();
  if (!full) queryBuilder.modelQuery.select(PUBLIC_PROFILE_FIELDS);
  const result = await queryBuilder.modelQuery;
  const meta = await queryBuilder.countTotal();

  return { meta, result };
};
const blockUserFromDB = async (id: string, status: unknown, actorId?: string) => {
  if (status !== 'blocked' && status !== 'in-progress') {
    throw new AppError(httpStatus.BAD_REQUEST, "status must be 'blocked' or 'in-progress'");
  }

  const user = await UserModel.findById(id);
  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, 'User not found!');
  }
  if (actorId && user._id.toString() === actorId) {
    throw new AppError(httpStatus.BAD_REQUEST, 'You cannot change your own status.');
  }
  if (user.role === 'superAdmin') {
    throw new AppError(httpStatus.BAD_REQUEST, 'A super admin cannot be blocked.');
  }
  // A teacher/assistant waiting for approval must go through approve, not unblock.
  if (status === 'in-progress' && user.status === 'pending') {
    throw new AppError(httpStatus.BAD_REQUEST, 'This user is pending approval. Use approve instead.');
  }

  // Blocking remembers the status it replaced; unblocking restores it. So a teacher who was
  // blocked while still pending goes back to pending (and still needs approval).
  let update: Record<string, unknown>;
  if (status === 'blocked') {
    update = user.status === 'blocked'
      ? { status }
      : { status, statusBeforeBlock: user.status };
  } else {
    const restored = user.status === 'blocked' && user.statusBeforeBlock === 'pending' ? 'pending' : status;
    update = { status: restored, statusBeforeBlock: null };
  }

  const result = await UserModel.findByIdAndUpdate(
    id,
    update,
    { new: true, runValidators: true }
  );

  return result;
};

const approveUserFromDB = async (id: string) => {
  const user = await UserModel.findById(id);
  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, 'User not found!');
  }

  // Check if already approved
  if (user.status === 'in-progress') {
    throw new AppError(httpStatus.BAD_REQUEST, 'User is already approved!');
  }
  // Approval is only for pending sign-ups; a blocked user must be unblocked explicitly.
  if (user.status !== 'pending') {
    throw new AppError(httpStatus.BAD_REQUEST, 'Only pending users can be approved.');
  }

  const result = await UserModel.findByIdAndUpdate(
    id,
    { status: 'in-progress' },
    { new: true }
  );

  // Send Push Notification to the Teacher/Assistant
  await sendPushNotification(
    id,
    'Account Approved! 🎉',
    'Your account has been reviewed and approved by the admin. You can now access all features.',
    'general'
  );

  return result;
};

const assignParentToStudentInDB = async (studentId: string, rawParentIds: unknown[]) => {
  // Ignore duplicates/empties so [p1, p1] does not fail the count check below.
  const parentIds = [...new Set(rawParentIds.filter((p): p is string => typeof p === 'string' && p.trim() !== ''))];
  if (parentIds.length === 0) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Please provide parentIds');
  }
  // 1. Validate all parent IDs exist and have 'parent' role
  const parents = await UserModel.find({ _id: { $in: parentIds }, role: 'parent' });
  if (parents.length !== parentIds.length) {
    throw new AppError(httpStatus.NOT_FOUND, "One or more valid Parents not found with the provided IDs");
  }

  // 2. Add parent IDs to student (using $addToSet to avoid duplicates)
  const result = await UserModel.findByIdAndUpdate(
    studentId,
    { $addToSet: { parentIds: { $each: parentIds } } },
    { new: true }
  );

  // Notify each Parent
  for (const parent of parents) {
    await sendPushNotification(
      parent._id.toString(),
      'New Student Linked! 👨\u200d👩\u200d👦',
      `${result?.fullName} has added you as their parent in Educology.`,
      'general'
    );
  }

  return result;
};

const removeParentFromStudentInDB = async (studentId: string, parentId: string) => {
  // 1. Check student exists
  const student = await UserModel.findById(studentId);
  if (!student) {
    throw new AppError(httpStatus.NOT_FOUND, "Student not found!");
  }

  // 2. Check the parent is actually assigned
  if (!student.parentIds || !student.parentIds.some(id => id.toString() === parentId)) {
    throw new AppError(httpStatus.BAD_REQUEST, "This parent is not assigned to the student.");
  }

  // 3. Remove the parent from parentIds array
  const result = await UserModel.findByIdAndUpdate(
    studentId,
    { $pull: { parentIds: parentId } },
    { new: true }
  );

  // Notify removed Parent
  await sendPushNotification(
    parentId,
    'Student Unlinked 👋',
    `${result?.fullName} has removed you as a parent in Educology.`,
    'general'
  );

  return result;
};

const getMyChildrenFromDB = async (parentId: string) => {
  const result = await UserModel.find({ 
    parentIds: { $in: [parentId] }, 
    role: 'student' 
  }).select('firstName lastName fullName image email contact dob gender');

  return result;
};


// Firebase can rotate a device's push token at any time; the app sends the new one here.
// A token belongs to one device, so it is taken off any other account that still has it
// (the same rule as login).
const updateFcmTokenInDB = async (userId: string, fcmToken: string) => {
  await UserModel.updateMany({ fcmToken, _id: { $ne: userId } }, { $set: { fcmToken: '' } });
  const result = await UserModel.findByIdAndUpdate(userId, { $set: { fcmToken } }, { new: true });
  if (!result) throw new AppError(httpStatus.NOT_FOUND, 'User not found');
  return null;
};

// Logout: the device stops receiving this user's push notifications.
const clearFcmTokenInDB = async (userId: string) => {
  await UserModel.updateOne({ _id: userId }, { $set: { fcmToken: '' } });
  return null;
};

export const UserServices = {
  updateFcmTokenInDB,
  clearFcmTokenInDB,
  updateProfileFromDB,
  getMyProfileFromDB,
  deletePrifileFromDB,
  getAllUserFromDB,getSingleProfileFromDB,getProfileForViewer,deleteUserFromDB,blockUserFromDB,approveUserFromDB,assignParentToStudentInDB,removeParentFromStudentInDB,getMyChildrenFromDB

};
