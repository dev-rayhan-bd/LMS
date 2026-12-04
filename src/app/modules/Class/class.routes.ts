import auth from "../../middleware/auth";
import { courseAccess, CourseResolvers } from '../../middleware/courseAccess';
import express, { NextFunction, Request, Response } from 'express';
import parseBody from '../../middleware/parseBody';
import { upload } from "../../middleware/multer";
import { ClassController } from "./class.controller";
import validateRequest from '../../middleware/validateRequest';
import { ClassValidation } from './class.validation';
const router = express.Router();

router.post('/add', auth('teacher', 'assistant'),  upload.array('documents', 10), parseBody, validateRequest(ClassValidation), courseAccess(CourseResolvers.body('course')), ClassController.createClass);
router.get('/:courseId', auth('teacher', 'assistant', 'student'), courseAccess(CourseResolvers.param('courseId')), ClassController.getClassesByCourse);
export const ClassRoutes=router