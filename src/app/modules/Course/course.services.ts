import { JwtPayload } from 'jsonwebtoken';
import { CourseModel } from './course.model';
import { ICourse, TCourseStatus } from './course.interface';
import { USER_ROLE } from '../Auth/auth.constant';
import QueryBuilder from '../../builder/QueryBuilder';
import AppError from '../../errors/AppError';
import httpStatus from 'http-status';
import { SAFE_USER_SELECT, UserModel } from '../User/user.model';
import { isObjectIdOrHexString } from 'mongoose';
import { ClassModel } from '../Class/class.model';
import { TaskModel } from '../Task/task.model';
import { SubmissionModel } from '../Submission/submission.model';
import { AttendanceModel } from '../Attendence/attendence.model';
import { AnnouncementModel, CommentModel } from '../Announcement/announcement.model';
import { StudentProgressModel } from '../Report/report.model';
import {
  addAssistantsToCourse,
  readAssistantIdsFromPayload,
  inactiveAccountReason,
  removeAssistantFromCourse,
  validateAssistantUsers,
} from './course.utils';

// ───────────────────────── shared helpers ─────────────────────────

const COURSE_STATUSES: TCourseStatus[] = ['Active', 'Pending', 'Complete'];

const requireId = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !isObjectIdOrHexString(value.trim())) {
    throw new AppError(httpStatus.BAD_REQUEST, `Please provide a valid ${label}`);
  }
  return value.trim().toLowerCase(); // stored ObjectIds are lower-case hex
};

const readText = (value: unknown, label: string): string | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AppError(httpStatus.BAD_REQUEST, `${label} must be a non-empty text`);
  }
  return value.trim();
};

const readStatus = (value: unknown): TCourseStatus | undefined => {
  if (value === undefined || value === '') return undefined;
  if (!COURSE_STATUSES.includes(value as TCourseStatus)) {
    throw new AppError(httpStatus.BAD_REQUEST, `Status must be one of: ${COURSE_STATUSES.join(', ')}`);
  }
  return value as TCourseStatus;
};

/**
 * Validates a teacher ID: the user must exist, have the teacher role, and be active
 * (approved, not blocked) with a verified email, the same rule the dashboard's
 * available-teachers list uses.
 */
const validateTeacher = async (teacherId: unknown): Promise<string> => {
  const id = requireId(teacherId, 'teacher ID');
  const teacher = await UserModel.findById(id).select('role status isOtpVerified');
  if (!teacher) {
    throw new AppError(httpStatus.NOT_FOUND, 'Teacher not found!');
  }
  if (teacher.role !== 'teacher') {
    throw new AppError(httpStatus.BAD_REQUEST, `The user you are trying to assign is a ${teacher.role}, not a teacher!`);
  }
  const problem = inactiveAccountReason(teacher);
  if (problem) {
    throw new AppError(httpStatus.BAD_REQUEST, `This teacher cannot be assigned: ${problem}.`);
  }
  return id;
};

/**
 * Validates a list of student IDs (deduplicated). Every user must be an approved student,
 * the same rule for every way a student can be enrolled.
 */
const validateStudentIds = async (raw: unknown): Promise<string[]> => {
  const list = typeof raw === 'string' ? [raw] : raw;
  if (!Array.isArray(list)) {
    throw new AppError(httpStatus.BAD_REQUEST, 'studentIds must be an array of student IDs');
  }
  const ids = [...new Set(list.map((id) => requireId(id, 'student ID')))];
  if (ids.length === 0) return ids;

  const validCount = await UserModel.countDocuments({
    _id: { $in: ids },
    role: 'student',
    status: 'in-progress',
    isOtpVerified: true,
  });
  if (validCount !== ids.length) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      'Some users are not valid students or are not approved yet.'
    );
  }
  return ids;
};

/** Sets totalEnrolled from the students array in one atomic step (no lost updates). */
const syncTotalEnrolled = async (id: string) => {
  await CourseModel.updateOne(
    { _id: id },
    [{ $set: { totalEnrolled: { $size: { $ifNull: ['$students', []] } } } }],
    { updatePipeline: true }
  );
  return CourseModel.findById(id);
};

const assertCourseNameIsFree = async (className: string, subjectName: string, exceptId?: string) => {
  // Case-insensitive: "Math" and "math" in the same class are the same subject.
  const isExists = await CourseModel.findOne({
    ...(exceptId ? { _id: { $ne: exceptId } } : {}),
    className,
    subjectName,
  }).collation({ locale: 'en', strength: 2 });
  if (isExists) {
    throw new AppError(httpStatus.CONFLICT, 'This subject is already exists in this class!');
  }
};

// ───────────────────────── services ─────────────────────────

const createCourseIntoDB = async (payload: ICourse) => {
  const raw = (payload ?? {}) as unknown as Record<string, unknown>;
  const className = readText(raw.className, 'Class name');
  const subjectName = readText(raw.subjectName, 'Subject name');
  if (!className) throw new AppError(httpStatus.BAD_REQUEST, 'Class name is required');
  if (!subjectName) throw new AppError(httpStatus.BAD_REQUEST, 'Subject name is required');

  await assertCourseNameIsFree(className, subjectName);

  const { assistantIds, legacyAssistantId } = readAssistantIdsFromPayload(raw);
  const requested = [
    ...(legacyAssistantId !== undefined ? [legacyAssistantId] : []),
    ...(assistantIds ?? []),
  ];
  const validAssistantIds = await validateAssistantUsers(requested);

  // Only these fields can be set; totalEnrolled always follows the students list.
  const coursePayload: Record<string, unknown> = {
    className,
    subjectName,
    assistantIds: validAssistantIds,
    assistantId: validAssistantIds[0] ?? null,
  };
  const status = readStatus(raw.status);
  if (status) coursePayload.status = status;
  if (typeof raw.image === 'string' && raw.image) coursePayload.image = raw.image;
  if (raw.teacherId !== undefined && raw.teacherId !== null && raw.teacherId !== '') {
    coursePayload.teacherId = await validateTeacher(raw.teacherId);
  }
  const students = raw.students !== undefined ? await validateStudentIds(raw.students) : [];
  coursePayload.students = students;
  coursePayload.totalEnrolled = students.length;

  return await CourseModel.create(coursePayload);
};

const updateCourseInfoInDB = async (id: string, payload: Partial<ICourse>) => {
  const raw = (payload ?? {}) as unknown as Record<string, unknown>;

  const currentCourse = await CourseModel.findById(id);
  if (!currentCourse) throw new AppError(httpStatus.NOT_FOUND, 'Course not found');

  // Assistants are managed only through /assign-assistant and /remove-assistant, and
  // totalEnrolled always follows the students list, so neither is taken from here.
  const update: Record<string, unknown> = {};
  const className = readText(raw.className, 'Class name');
  const subjectName = readText(raw.subjectName, 'Subject name');
  if (className !== undefined) update.className = className;
  if (subjectName !== undefined) update.subjectName = subjectName;
  const status = readStatus(raw.status);
  if (status) update.status = status;
  if (typeof raw.image === 'string' && raw.image) update.image = raw.image;
  if (raw.teacherId !== undefined && raw.teacherId !== null && raw.teacherId !== '') {
    // Re-sending the course's own teacher (an edit form posts every field) changes nothing,
    // so it is not re-checked: editing the course name must still work if that teacher was
    // blocked later. Only a different teacher has to be active.
    const unchanged =
      typeof raw.teacherId === 'string' &&
      currentCourse.teacherId?.toString() === raw.teacherId.trim().toLowerCase();
    if (!unchanged) update.teacherId = await validateTeacher(raw.teacherId);
  }
  if (raw.students !== undefined) {
    const students = await validateStudentIds(raw.students);
    update.students = students;
    update.totalEnrolled = students.length;
  }

  if (className !== undefined || subjectName !== undefined) {
    await assertCourseNameIsFree(
      className ?? currentCourse.className,
      subjectName ?? currentCourse.subjectName,
      id
    );
  }

  const result = await CourseModel.findByIdAndUpdate(id, update, {
    new: true,
    runValidators: true
  });
  if (!result) throw new AppError(httpStatus.NOT_FOUND, 'Course not found');
  return result;
};



const assignTeacherInDB = async (id: string, teacherId: string) => {
  const validTeacherId = await validateTeacher(teacherId);

  const result = await CourseModel.findByIdAndUpdate(id, { teacherId: validTeacherId }, { new: true });
  if (!result) throw new AppError(httpStatus.NOT_FOUND, 'Course not found');
  return result;
};

// Removes the course's teacher. The course and its content are kept; it simply has no teacher
// until a new one is assigned with assign-teacher.
const unassignTeacherInDB = async (id: string) => {
  const courseId = requireId(id, 'course ID');
  const result = await CourseModel.findByIdAndUpdate(courseId, { $set: { teacherId: null } }, { new: true });
  if (!result) throw new AppError(httpStatus.NOT_FOUND, 'Course not found');
  return result;
};


// Adds one or more assistants to a course. Existing assistants are kept; re-assigning
// someone who is already on the course is a no-op. Accepts the legacy `assistantId`
// (single string) and/or `assistantIds` (array).
const assignAssistantInDB = async (id: string, payload: Record<string, unknown>) => {
  const { assistantIds, legacyAssistantId } = readAssistantIdsFromPayload(payload ?? {});
  const requested = [
    ...(legacyAssistantId !== undefined ? [legacyAssistantId] : []),
    ...(assistantIds ?? []),
  ];
  if (requested.length === 0) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Please provide assistantId or assistantIds');
  }

  const validAssistantIds = await validateAssistantUsers(requested);

  const result = await addAssistantsToCourse(id, validAssistantIds);
  if (!result) throw new AppError(httpStatus.NOT_FOUND, 'Course not found');
  return result;
};

// Removes a single assistant from a course; the other assistants stay assigned.
const removeAssistantFromCourseInDB = async (id: string, assistantId: unknown) => {
  if (typeof assistantId !== 'string' || assistantId.trim() === '') {
    throw new AppError(httpStatus.BAD_REQUEST, 'Please provide assistantId');
  }

  const course = await CourseModel.findById(id);
  if (!course) throw new AppError(httpStatus.NOT_FOUND, 'Course not found');

  const isAssigned = (course.assistantIds || []).some((a) => a.toString() === assistantId);
  if (!isAssigned) {
    throw new AppError(httpStatus.BAD_REQUEST, 'This assistant is not assigned to this course');
  }

  const result = await removeAssistantFromCourse(id, assistantId);
  if (!result) throw new AppError(httpStatus.NOT_FOUND, 'Course not found');
  return result;
};


const addStudentToCourseInDB = async (id: string, studentId: string) => {
  const validId = requireId(studentId, 'student ID');
  const course = await CourseModel.findById(id).select('_id');
  if (!course) throw new AppError(httpStatus.NOT_FOUND, 'Course not found');

  const student = await UserModel.findById(validId).select('role status isOtpVerified');
  if (!student) {
    throw new AppError(httpStatus.NOT_FOUND, 'Student not found!');
  }

  if (student.role !== 'student') {
    throw new AppError(httpStatus.BAD_REQUEST, `This user is a ${student.role}. Only students can be added to a course!`);
  }
  if (student.status !== 'in-progress' || !student.isOtpVerified) {
    throw new AppError(httpStatus.BAD_REQUEST, 'This student is not approved yet or is blocked.');
  }

  // Atomic: only adds the student if they are not in the list yet.
  const added = await CourseModel.findOneAndUpdate(
    { _id: id, students: { $ne: validId } },
    { $push: { students: validId } },
  );
  if (!added) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Student already enrolled');
  }
  return syncTotalEnrolled(id);
};

const addMultipleStudentsToCourseInDB = async (id: string, studentIds: string[]) => {
  const course = await CourseModel.findById(id).select('_id');
  if (!course) {
    throw new AppError(httpStatus.NOT_FOUND, 'Course not found');
  }

  const ids = await validateStudentIds(studentIds);
  if (ids.length === 0) {
    throw new AppError(httpStatus.BAD_REQUEST, 'At least one student ID is required');
  }

  const before = await CourseModel.findById(id).select('students').lean();
  const already = new Set((before?.students ?? []).map((s: any) => s.toString()));
  await CourseModel.updateOne(
    { _id: id },
    { $addToSet: { students: { $each: ids } } }
  );
  const updated = await syncTotalEnrolled(id);
  return { course: updated, changed: ids.filter((sid) => !already.has(sid)).length };
};




const removeStudentFromCourseInDB = async (id: string, studentId: string) => {
  const validId = requireId(studentId, 'student ID');
  const course = await CourseModel.findById(id).select('_id');
  if (!course) throw new AppError(httpStatus.NOT_FOUND, 'Course not found');

  // Atomic: only matches while the student is still in the list.
  const removed = await CourseModel.findOneAndUpdate(
    { _id: id, students: validId },
    { $pull: { students: validId } },
  );
  if (!removed) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Student not found in this course');
  }
  return syncTotalEnrolled(id);
};

/** Deletes a course and everything that belongs to it. */
const deleteCourseFromDB = async (id: string) => {
  const course = await CourseModel.findById(id).select('_id');
  if (!course) throw new AppError(httpStatus.NOT_FOUND, 'Course not found');

  const [classIds, taskIds, announcementIds] = await Promise.all([
    ClassModel.find({ course: id }).distinct('_id'),
    TaskModel.find({ course: id }).distinct('_id'),
    AnnouncementModel.find({ courseId: id }).distinct('_id'),
  ]);

  await Promise.all([
    CommentModel.deleteMany({
      $or: [
        { announcementId: { $in: announcementIds } },
        { classId: { $in: classIds } },
        { taskId: { $in: taskIds } },
      ],
    }),
    AnnouncementModel.deleteMany({ courseId: id }),
    SubmissionModel.deleteMany({ $or: [{ course: id }, { task: { $in: taskIds } }] }),
    AttendanceModel.deleteMany({ $or: [{ course: id }, { class: { $in: classIds } }] }),
    StudentProgressModel.deleteMany({ course: id }),
    TaskModel.deleteMany({ course: id }),
    ClassModel.deleteMany({ course: id }),
  ]);

  return await CourseModel.findByIdAndDelete(id);
};



const getAllCoursesFromDB = async (query: Record<string, unknown>) => {
  const courseQuery = new QueryBuilder(
    // Sensitive user fields (password, OTP, tokens) are never populated.
    CourseModel.find().populate([
      { path: 'teacherId', select: SAFE_USER_SELECT },
      { path: 'assistantId', select: SAFE_USER_SELECT },
      { path: 'assistantIds', select: SAFE_USER_SELECT },
      { path: 'students', select: SAFE_USER_SELECT },
    ]),
    query
  )
    .search(['className', 'subjectName'])
    .filter()
    .sort()
    .paginate()
    .fields();

  const result = await courseQuery.modelQuery;
  const meta = await courseQuery.countTotal();
  return { meta, result };
};


// const getMyCoursesFromDB = async (user: JwtPayload, query: Record<string, unknown>) => {
//   const { userId, role } = user;
//   let filter: any = {};

//   if (role === USER_ROLE.teacher) {
//     filter.teacher = userId;
//   } else if (role === USER_ROLE.assistant) {
//     filter.assistant = userId;
//   } else if (role === USER_ROLE.student) {
//     filter.students = { $in: [userId] };
//   } else {
//      throw new AppError(httpStatus.FORBIDDEN, "You don't have access to courses");
//   }

//   const courseQuery = new QueryBuilder(
//     CourseModel.find(filter).populate('teacher assistant students'),
//     query
//   )
//     .search(['className', 'subjectName'])
//     .filter()
//     .sort()
//     .paginate()
//     .fields();

//   const result = await courseQuery.modelQuery;
//   const meta = await courseQuery.countTotal();
//   return { meta, result };
// };


const getMyCoursesFromDB = async (user: JwtPayload, query: Record<string, unknown>) => {
  const { userId, role } = user;
  let filter: any = {};

  if (role === USER_ROLE.teacher) filter.teacherId = userId;
  else if (role === USER_ROLE.assistant) filter.assistantIds = userId;
  else if (role === USER_ROLE.student) filter.students = { $in: [userId] };


  const courseQuery = new QueryBuilder(
    CourseModel.find(filter),
    query
  )
    .search(['className', 'subjectName'])
    .filter()
    .sort()
    .paginate();

 
  if (role === USER_ROLE.student) {
    courseQuery.modelQuery.select('-students'); 
  }

 
  let populateOptions: any = [
    { path: 'teacherId', select: 'firstName lastName fullName image email' },
    { path: 'assistantId', select: 'firstName lastName fullName image email' },
    { path: 'assistantIds', select: 'firstName lastName fullName image email' }
  ];

  if (role === USER_ROLE.teacher || role === USER_ROLE.assistant) {
    populateOptions.push({
      path: 'students',
      select: 'firstName lastName fullName image email contact'
    });
  }

  courseQuery.modelQuery.populate(populateOptions);

  const result = await courseQuery.modelQuery;
  const meta = await courseQuery.countTotal();

  return { meta, result };
};


const removeMultipleStudentsFromCourseInDB = async (id: string, studentIds: string[]) => {
  const course = await CourseModel.findById(id).select('_id');
  if (!course) {
    throw new AppError(httpStatus.NOT_FOUND, 'Course not found');
  }

  const list = typeof studentIds === 'string' ? [studentIds] : studentIds;
  if (!Array.isArray(list) || list.length === 0) {
    throw new AppError(httpStatus.BAD_REQUEST, 'At least one student ID is required');
  }
  const ids = [...new Set(list.map((sid) => requireId(sid, 'student ID')))];

  const before = await CourseModel.findById(id).select('students').lean();
  const enrolled = new Set((before?.students ?? []).map((s: any) => s.toString()));
  await CourseModel.updateOne(
    { _id: id },
    { $pull: { students: { $in: ids } } }
  );
  const updated = await syncTotalEnrolled(id);
  return { course: updated, changed: ids.filter((sid) => enrolled.has(sid)).length };
};



const getTeacherDashboardStatsFromDB = async (userId: string) => {

  const assignedCourses = await CourseModel.find({
    $or: [{ teacherId: userId }, { assistantIds: userId }],
  });

  const totalCourses = assignedCourses.length;


  const allStudentIds = assignedCourses.reduce((acc: string[], course) => {
    const studentIds = course.students.map((id) => id.toString());
    return [...acc, ...studentIds];
  }, []);


  const uniqueStudentsCount = new Set(allStudentIds).size;

  return {
    totalAssignedCourses: totalCourses,
    totalUniqueStudents: uniqueStudentsCount,
  };
}











// Students the admin can add to this course: active (not blocked), email verified, and not
// enrolled yet. The same rules add-student / add-students enforce, so every listed student
// can be added without an error. Supports ?search=&page=&limit=&sort=.
const getAvailableStudentsFromDB = async (courseId: string, query: Record<string, unknown>) => {
  const id = requireId(courseId, 'course ID');
  const course = await CourseModel.findById(id).select('students').lean();
  if (!course) throw new AppError(httpStatus.NOT_FOUND, 'Course not found');
  return listActiveUsers('student', course.students ?? [], query);
};

// Active (approved, not blocked), email-verified users of one role, minus excludeIds, for the
// dashboard's Add Student / Assign Teacher / Assign Assistant dialogs.
// Supports ?search=&page=&limit=&sort=.
const listActiveUsers = async (
  role: 'student' | 'teacher' | 'assistant',
  excludeIds: unknown[],
  query: Record<string, unknown>,
) => {
  const baseFilter: Record<string, unknown> = {
    role,
    status: 'in-progress',
    isOtpVerified: true,
    ...(excludeIds.length > 0 ? { _id: { $nin: excludeIds } } : {}),
  };
  const userQuery = new QueryBuilder(UserModel.find(baseFilter), query)
    .search(['firstName', 'lastName', 'fullName', 'email'])
    .filter()
    .sort()
    .paginate();
  userQuery.modelQuery.select(SAFE_USER_SELECT);

  const result = await userQuery.modelQuery;
  const meta = await userQuery.countTotal();
  return { meta, result };
};

// All active teachers, the course's current teacher included (the dialog marks it "Current").
const getAvailableTeachersFromDB = async (courseId: string, query: Record<string, unknown>) => {
  const id = requireId(courseId, 'course ID');
  const course = await CourseModel.exists({ _id: id });
  if (!course) throw new AppError(httpStatus.NOT_FOUND, 'Course not found');
  return listActiveUsers('teacher', [], query);
};

// Active assistants not assigned to this course yet.
const getAvailableAssistantsFromDB = async (courseId: string, query: Record<string, unknown>) => {
  const id = requireId(courseId, 'course ID');
  const course = await CourseModel.findById(id).select('assistantIds').lean();
  if (!course) throw new AppError(httpStatus.NOT_FOUND, 'Course not found');
  return listActiveUsers('assistant', course.assistantIds ?? [], query);
};

export const CourseServices = {
  getAvailableStudentsFromDB,
  getAvailableTeachersFromDB,
  getAvailableAssistantsFromDB,
  createCourseIntoDB,
  updateCourseInfoInDB,
  assignTeacherInDB,
  unassignTeacherInDB,
  assignAssistantInDB,
  removeAssistantFromCourseInDB,
  addStudentToCourseInDB,
  removeStudentFromCourseInDB,
  deleteCourseFromDB,
  getAllCoursesFromDB,
  getMyCoursesFromDB,
  addMultipleStudentsToCourseInDB,removeMultipleStudentsFromCourseInDB,getTeacherDashboardStatsFromDB
};