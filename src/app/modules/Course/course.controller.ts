import httpStatus from 'http-status';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { CourseServices } from './course.services';
import uploadImage from '../../middleware/upload';
import AppError from '../../errors/AppError';

const createCourse = catchAsync(async (req, res) => {
  const image = req.file ? await uploadImage(req) : undefined;
  const result = await CourseServices.createCourseIntoDB({ ...req.body, image });
  sendResponse(res, { statusCode: httpStatus.CREATED, success: true, message: 'Course created', data: result });
});

const updateCourseInfo = catchAsync(async (req, res) => {
  const image = req.file ? await uploadImage(req) : undefined;
  const payload = { ...req.body };
  if (image) payload.image = image;
  const result = await CourseServices.updateCourseInfoInDB(req.params.id as string, payload);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Course info updated', data: result });
});



const assignTeacher = catchAsync(async (req, res) => {
  const result = await CourseServices.assignTeacherInDB(req.params.id as string, req.body.teacherId);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Teacher assigned', data: result });
});

const unassignTeacher = catchAsync(async (req, res) => {
  const result = await CourseServices.unassignTeacherInDB(req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Teacher unassigned', data: result });
});

const assignAssistant = catchAsync(async (req, res) => {
  // Body: { assistantId: string } (legacy) and/or { assistantIds: string[] }
  const result = await CourseServices.assignAssistantInDB(req.params.id as string, req.body);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Assistant assigned', data: result });
});

const removeAssistant = catchAsync(async (req, res) => {
  // Body: { assistantId: string }
  const result = await CourseServices.removeAssistantFromCourseInDB(req.params.id as string, req.body?.assistantId);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Assistant removed', data: result });
});

const addStudent = catchAsync(async (req, res) => {
  const result = await CourseServices.addStudentToCourseInDB(req.params.id as string, req.body.studentId);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Student added', data: result });
});

const removeStudent = catchAsync(async (req, res) => {
  const result = await CourseServices.removeStudentFromCourseInDB(req.params.id as string, req.body.studentId);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Student removed', data: result });
});

const deleteCourse = catchAsync(async (req, res) => {
  await CourseServices.deleteCourseFromDB(req.params.id as string);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Course deleted', data: null });
});

const getAllCourses = catchAsync(async (req, res) => {
  const result = await CourseServices.getAllCoursesFromDB(req.query);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Courses retrieved', data: result });
});
const getMyCourses = catchAsync(async (req, res) => {
  const result = await CourseServices.getMyCoursesFromDB(req.user,req.query);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Courses retrieved', data: result });
});

const addMultipleStudents = catchAsync(async (req, res) => {
  const { id } = req.params;
  const { studentIds } = req.body; // Expecting an array of strings

  // A single ID string is accepted too.
  const list = typeof studentIds === 'string' ? [studentIds] : studentIds;
  if (!Array.isArray(list) || list.length === 0) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Please provide an array of student IDs');
  }

  const { course, changed } = await CourseServices.addMultipleStudentsToCourseInDB(id as string, list);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: `${changed} student(s) added to the course successfully`,
    data: course,
  });
});
const removeMultipleStudents = catchAsync(async (req, res) => {
  const { id } = req.params;
  const { studentIds } = req.body;

  const list = typeof studentIds === 'string' ? [studentIds] : studentIds;
  if (!Array.isArray(list) || list.length === 0) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Please provide an array of student IDs to remove');
  }

  const { course, changed } = await CourseServices.removeMultipleStudentsFromCourseInDB(id as string, list);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: `${changed} student(s) removed from the course successfully`,
    data: course,
  });
});
const getTeacherDashboardStats = catchAsync(async (req, res) => {
  const userId = req.user.userId;

  const result = await CourseServices.getTeacherDashboardStatsFromDB(userId);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Teacher dashboard statistics retrieved successfully',
    data: result,
  });
});


const getAvailableStudents = catchAsync(async (req, res) => {
  const result = await CourseServices.getAvailableStudentsFromDB(req.params.id as string, req.query);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Available students retrieved', data: result });
});

const getAvailableTeachers = catchAsync(async (req, res) => {
  const result = await CourseServices.getAvailableTeachersFromDB(req.params.id as string, req.query);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Available teachers retrieved', data: result });
});

const getAvailableAssistants = catchAsync(async (req, res) => {
  const result = await CourseServices.getAvailableAssistantsFromDB(req.params.id as string, req.query);
  sendResponse(res, { statusCode: httpStatus.OK, success: true, message: 'Available assistants retrieved', data: result });
});

export const CourseControllers = {
  getAvailableStudents,
  getAvailableTeachers,
  getAvailableAssistants,
  createCourse,
  updateCourseInfo,

  assignTeacher,
  unassignTeacher,
  assignAssistant,
  removeAssistant,
  addStudent,
  removeStudent,
  deleteCourse,
  getAllCourses,
  getMyCourses,addMultipleStudents,removeMultipleStudents,getTeacherDashboardStats
};