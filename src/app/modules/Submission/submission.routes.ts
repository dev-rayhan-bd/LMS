import express, { NextFunction, Request, Response } from 'express';
import parseBody from '../../middleware/parseBody';
import auth from '../../middleware/auth';
import { courseAccess, CourseResolvers } from '../../middleware/courseAccess';
import { upload } from '../../middleware/multer';
import validateRequest from '../../middleware/validateRequest';
import { SubmissionValidations } from './submission.validation';
import { SubmissionControllers } from './submission.controller';

const router = express.Router();


router.patch(
  '/task',
  auth('student'),
  upload.single('answerPdf'),
  parseBody,
  validateRequest(SubmissionValidations.createSubmissionSchema),
  courseAccess(CourseResolvers.taskBody('task')), SubmissionControllers.submitTask
);

router.patch(
  '/task/:id',
  auth('student'),
  upload.single('answerPdf'),
  parseBody,
  validateRequest(SubmissionValidations.updateSubmissionSchema),
  courseAccess(CourseResolvers.submissionParam('id')), SubmissionControllers.resubmitTask
);


router.patch(
  '/mark/:id',
  auth('teacher', 'assistant'),
  upload.single('correctAnswerPdf'),
  parseBody,
  validateRequest(SubmissionValidations.markSubmissionSchema),
  courseAccess(CourseResolvers.submissionParam('id')), SubmissionControllers.markSubmission
);

router.post(
  '/offline-mark',
  auth('teacher', 'assistant'),
  upload.single('correctAnswerPdf'),
  parseBody,
  validateRequest(SubmissionValidations.offlineMarkSubmissionSchema),
  courseAccess(CourseResolvers.offlineSubmissionBody()), SubmissionControllers.markOfflineSubmission
);


router.get(
  '/task/:taskId',
  auth('teacher', 'assistant'),
  courseAccess(CourseResolvers.taskParam('taskId')), SubmissionControllers.getSubmissionsByTask
);

// all submission (History)
router.get(
  '/my-submissions/:courseId',
  auth('student'),
  courseAccess(CourseResolvers.param('courseId')), SubmissionControllers.getMySubmissions
);

// single submission for teacher and student
router.get(
  '/:submissionId',
  auth('teacher', 'assistant', 'student'),
  courseAccess(CourseResolvers.submissionParam('submissionId')), SubmissionControllers.getSingleSubmission
);


export const SubmissionRoutes = router;