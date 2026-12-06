/* eslint-disable no-unused-vars */
/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-explicit-any */
import express, { NextFunction, Request, Response } from 'express';
import parseBody from '../../middleware/parseBody';



import { UserControllers } from './user.controller';

import { editProfileSchema, updateFcmTokenSchema } from '../Auth/authValidation';

import { USER_ROLE } from '../Auth/auth.constant';
import { upload } from '../../middleware/multer';
import auth from '../../middleware/auth';
import validateRequest from '../../middleware/validateRequest';


const router = express.Router();

router.patch(
  '/edit-profile',
  // auth first, so anonymous callers cannot make the server buffer large uploads
  auth(USER_ROLE.teacher, USER_ROLE.superAdmin, USER_ROLE.student,USER_ROLE.parent,USER_ROLE.assistant),
  upload.single('image'),
  parseBody,
  validateRequest(editProfileSchema),
  UserControllers.updateProfile,
);


router.get(
  '/profile',
 
  auth(USER_ROLE.teacher, USER_ROLE.superAdmin, USER_ROLE.student,USER_ROLE.parent,USER_ROLE.assistant),
  UserControllers.getMyProfile,
);
router.get(
  '/my-profile',
 
  auth(USER_ROLE.teacher, USER_ROLE.superAdmin, USER_ROLE.student,USER_ROLE.parent,USER_ROLE.assistant),
  UserControllers.getMyProfile,
);
router.get(
  '/single/:id',
  // Login required (was public). Sensitive fields are stripped by the user schema's toJSON.
  auth(USER_ROLE.teacher, USER_ROLE.superAdmin, USER_ROLE.student,USER_ROLE.parent,USER_ROLE.assistant),
  UserControllers.getSingleProfile,
);
router.get(
  '/all',
 
  auth(USER_ROLE.teacher, USER_ROLE.superAdmin, USER_ROLE.student,USER_ROLE.parent,USER_ROLE.assistant),
  UserControllers.getAllUser,
);

router.patch(
  '/fcm-token',
  auth(USER_ROLE.teacher, USER_ROLE.superAdmin, USER_ROLE.student, USER_ROLE.parent, USER_ROLE.assistant),
  validateRequest(updateFcmTokenSchema),
  UserControllers.updateFcmToken,
);

router.delete('/delete-profile',auth(USER_ROLE.teacher, USER_ROLE.superAdmin, USER_ROLE.student,USER_ROLE.parent,USER_ROLE.assistant),UserControllers.deleteProfile);

router.delete('/delete-user/:id',auth(USER_ROLE.superAdmin),UserControllers.deleteUser);

router.patch(
  '/approve/:id',
  auth(USER_ROLE.superAdmin), // Only superAdmin can approve
  UserControllers.approveUser
);


router.patch(
  '/block-user/:id',
  auth(USER_ROLE.superAdmin),
  UserControllers.toggleUserBlock
);


router.patch('/assign-parent', auth('student'), UserControllers.assignParent);
router.patch('/remove-parent', auth('student'), UserControllers.removeParent);
router.get(
  '/my-children',
  auth(USER_ROLE.parent), 
  UserControllers.getMyChildren
);

export const UserRoutes = router;
