import express from 'express';


import { AuthControllers } from './auth.controller';
import { UserControllers } from '../User/user.controller';


import { USER_ROLE } from './auth.constant';

import { AuthValidation } from './authValidation';
import validateRequest from '../../middleware/validateRequest';
import auth from '../../middleware/auth';
import { upload } from '../../middleware/multer';
import parseBody from '../../middleware/parseBody';

const router = express.Router();

router.post(
  '/register',
  upload.single('image'),
  parseBody,
  validateRequest(AuthValidation.registerUserValidationSchema),
  AuthControllers.registerUser,
);
router.post(
  '/resendOtp',
  validateRequest(AuthValidation.forgotPasswordSchema),
  AuthControllers.resendOtp,
);
router.post('/login',
    validateRequest(AuthValidation.loginValidationSchema),
    AuthControllers.userLogin
);
router.post('/admin/login',
    validateRequest(AuthValidation.AdminloginValidationSchema),
    AuthControllers.AdminLogin
);
router.post('/changePassword',
    auth(USER_ROLE.teacher, USER_ROLE.superAdmin, USER_ROLE.student,USER_ROLE.parent,USER_ROLE.assistant),
    validateRequest(AuthValidation.changePasswordValidationSchema),
    AuthControllers.changePassword
)
router.post(
  '/refresh-token',
  validateRequest(AuthValidation.refreshTokenValidationSchema),
  AuthControllers.refreshToken,
);
router.post(
  '/forgotPass',
  validateRequest(AuthValidation.forgotPasswordSchema),
  AuthControllers.forgotPassword,
);
router.post(
  '/resetPass',
  validateRequest(AuthValidation.resetPasswordValidationSchema),
  AuthControllers.resetPassword,
);

router.post(
  '/verifyOtp',
  validateRequest(AuthValidation.verifyOtpSchema),
  AuthControllers.verifyYourOTP,
);
// Clears the caller's push token so this device stops getting their notifications.
router.post(
  '/logout',
  auth(USER_ROLE.teacher, USER_ROLE.superAdmin, USER_ROLE.student, USER_ROLE.parent, USER_ROLE.assistant),
  UserControllers.logout,
);
router.post(
  '/regOtpVerify',
  validateRequest(AuthValidation.verifyOtpSchema),
  AuthControllers.VerifyOtpForRegistration,
);
router.get(
  '/account-deletion-request',
  AuthControllers.accountDeletionPage
);

export const AuthRoutes = router;
