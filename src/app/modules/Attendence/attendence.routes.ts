import express from 'express';
import auth from '../../middleware/auth';
import { courseAccess, CourseResolvers } from '../../middleware/courseAccess';
import validateRequest from '../../middleware/validateRequest';
import { AttendanceControllers } from './attendence.controller';
import { AttendanceValidations } from './attendence.validation';
import catchAsync from '../../utils/catchAsync';

// The body is either one record or { attendances: [...] }. Both are validated and
// turned into { attendances: [...] } so the access check and the handler see one shape.
const validateAttendanceBody = catchAsync(async (req, _res, next) => {
  const body = req.body ?? {};
  if (body.attendances !== undefined) {
    req.body = await AttendanceValidations.bulkAttendanceSchema.parseAsync(body);
  } else {
    req.body = { attendances: [await AttendanceValidations.markAttendanceSchema.parseAsync(body)] };
  }
  next();
});


const router = express.Router();

router.post(
  '/mark',
  auth('teacher', 'assistant'),
  validateAttendanceBody,
  courseAccess(CourseResolvers.attendanceBody()), AttendanceControllers.markAttendance
);

router.get(
  '/all',
  auth('teacher', 'assistant'),
  AttendanceControllers.getAllAttendance
);


router.get(
  '/my-attendance',
  auth('student'),
  AttendanceControllers.getMyAttendance
);

router.get(
  '/stats/:courseId',
  auth('teacher', 'assistant', 'superAdmin'),
  courseAccess(CourseResolvers.param('courseId')), AttendanceControllers.getOverallStats
);

router.get(
  '/my-stats/:courseId', 
  auth('student'), 
  courseAccess(CourseResolvers.param('courseId')), AttendanceControllers.getMyStats
);


router.get(
  '/course-attendance/:classId',
  auth('teacher', 'assistant', 'superAdmin'),
  courseAccess(CourseResolvers.classParam('classId')), AttendanceControllers.getCourseAttendanceList
);

router.get(
  '/class-attendance/:classId',
  auth('teacher', 'assistant', 'superAdmin'), 
  courseAccess(CourseResolvers.classParam('classId')), AttendanceControllers.getClassAttendanceList
);


export const AttendanceRoutes = router;