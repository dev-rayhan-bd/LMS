import express, { NextFunction, Request, Response } from 'express';
import parseBody from '../../middleware/parseBody';
import auth from '../../middleware/auth';
import { courseAccess, CourseResolvers } from '../../middleware/courseAccess';
import { upload } from '../../middleware/multer';
import validateRequest from '../../middleware/validateRequest';
import { AnnouncementValidations } from './announcement.validation';
import { AnnouncementControllers } from './announcement.controller';

const router = express.Router();


// Announcement operations
router.post(
  '/create',
  auth('teacher', 'assistant'),
  upload.single('document'),
  parseBody,
  validateRequest(AnnouncementValidations.createAnnouncementSchema),
  courseAccess(CourseResolvers.body('courseId')), AnnouncementControllers.createAnnouncement
);

router.get(
  '/course/:courseId',
  auth('teacher', 'assistant', 'student'),
  courseAccess(CourseResolvers.param('courseId')), AnnouncementControllers.getCourseAnnouncements
);

router.delete(
  '/:id',
  auth('teacher', 'assistant', 'superAdmin'),
  courseAccess(CourseResolvers.announcementParam('id')), AnnouncementControllers.deleteAnnouncement
);

// Comment operations
router.post(
  '/comment',
  auth('teacher', 'assistant', 'student'),
  validateRequest(AnnouncementValidations.createCommentSchema),
  courseAccess(CourseResolvers.commentBody()), AnnouncementControllers.addComment
);

router.post(
  '/comment/:commentId/report',
  auth('teacher', 'assistant', 'student'),
  validateRequest(AnnouncementValidations.reportCommentSchema),
  courseAccess(CourseResolvers.commentParam('commentId')), AnnouncementControllers.reportComment
);

export const AnnouncementRoutes = router;