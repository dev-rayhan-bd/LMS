import express, { NextFunction, Request, Response } from 'express';
import parseBody from '../../middleware/parseBody';
import auth from '../../middleware/auth';
import { courseAccess, CourseResolvers } from '../../middleware/courseAccess';
import { upload } from '../../middleware/multer';
import validateRequest from '../../middleware/validateRequest';
import { TaskValidations } from './task.validation';
import { TaskControllers } from './task.controller';

const router = express.Router();


router.post(
  '/create',
  auth('teacher', 'assistant'),
 upload.array('documents', 10),
  parseBody,
  validateRequest(TaskValidations.createTaskValidationSchema),
  courseAccess(CourseResolvers.body('course')), TaskControllers.createTask
);

router.get(
  '/:courseId',
  auth('teacher', 'assistant', 'student'),
  courseAccess(CourseResolvers.param('courseId')), TaskControllers.getTasksByCourse
);

router.get(
  '/details/:id',
  auth('teacher', 'assistant', 'student'),
  courseAccess(CourseResolvers.taskParam('id')), TaskControllers.getSingleTaskDetail
);

// Body: { submissionsClosed: boolean }. true stops new submissions and edits for this task.
router.patch(
  '/submission-status/:id',
  auth('teacher', 'assistant', 'superAdmin'),
  validateRequest(TaskValidations.submissionStatusSchema),
  courseAccess(CourseResolvers.taskParam('id')), TaskControllers.setSubmissionStatus
);

export const TaskRoutes = router;