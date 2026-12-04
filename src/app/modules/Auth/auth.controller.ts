import AppError from '../../errors/AppError';
import { UserModel } from '../User/user.model';

import httpStatus from 'http-status';

import { NextFunction, Request, Response } from 'express';


import sendResponse from '../../utils/sendResponse';
import catchAsync from '../../utils/catchAsync';
import { AuthServices } from './auth.services';
import config from '../../config';
import uploadImage, { deleteUploadedFile } from '../../middleware/upload';

const REGISTER_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

const registerUser = async (
  req: Request,
  res: Response,
  next: NextFunction,
) => {
  // The body is already validated (validateRequest runs before this handler), so nothing
  // is uploaded for a request that would be rejected anyway.
  let uploadedUrl: string | undefined;
  try {
    const userPayload = req.body ?? {};

    if (req.file && req.file.size > REGISTER_IMAGE_MAX_BYTES) {
      throw new AppError(httpStatus.REQUEST_ENTITY_TOO_LARGE, 'Profile image must be 5MB or smaller');
    }
    // Reject duplicates before uploading anything, so no orphan image is left in S3.
    await AuthServices.ensureEmailIsFree(userPayload.email);

    if (req.file) {
      uploadedUrl = await uploadImage(req);
      userPayload.image = uploadedUrl;
    }
    const result = await AuthServices.registeredUserIntoDB(userPayload);

    sendResponse(res, {
      success: true,
      message: 'Otp is send your email succesfully!Please verify your otp',
      statusCode: httpStatus.CREATED,
      data: result,
    });
  } catch (err) {
    // The account was not created: remove the image that was already uploaded for it.
    await deleteUploadedFile(uploadedUrl);
    next(err);
  }
};

const VerifyOtpForRegistration=catchAsync(async (req:Request, res:Response) => {
    const { email,otp}= req.body;
  // console.log("request body",req.body);
    const result = await AuthServices.verifyOTPForRegistration(email,otp);
    //set refress token on cookies
  res.cookie('refreshToken', result.refreshToken, {
    secure: config.NODE_ENV === 'production',
    httpOnly: true,
    sameSite: 'none',
    maxAge: 1000 * 60 * 60 * 24 * 365,
  });
    sendResponse(res, {
      statusCode: httpStatus.OK,
      success: true,
      message: 'Otp Verify succesfully!',
      data: result,
    });
  });
const resendOtp = catchAsync(async (req, res) => {
    const {email} = req.body;
  // console.log("request body",req.body);
    const result = await AuthServices.resendOTP(email);
    
    sendResponse(res, {
      statusCode: httpStatus.OK,
      success: true,
      message: 'Otp is send again your email succesfully!',
      data: result,
    });
  });

const userLogin=catchAsync(async(req,res)=>{
  const result = await AuthServices.loginUser(req.body);

//set refress token on cookies
  res.cookie('refreshToken', result.refreshToken, {
    secure: config.NODE_ENV === 'production',
    httpOnly: true,
    sameSite: 'none',
    maxAge: 1000 * 60 * 60 * 24 * 365,
  });
    sendResponse(res, {
        success: true,
        message: 'Logged in Successfully',
        statusCode: httpStatus.OK,
        data: result,
      });
})
const AdminLogin=catchAsync(async(req,res)=>{
  const result = await AuthServices.loginAdmin(req.body);

//set refress token on cookies
  res.cookie('refreshToken', result.refreshToken, {
    secure: config.NODE_ENV === 'production',
    httpOnly: true,
    sameSite: 'none',
    maxAge: 1000 * 60 * 60 * 24 * 365,
  });
    sendResponse(res, {
        success: true,
        message: 'User Logged in Successfully',
        statusCode: httpStatus.OK,
        data: result,
      });
})

const changePassword = catchAsync(async (req, res) => {
    const { ...passwordData } = req.body;
//   console.log("request body",req.body);

const me = req.user
    const result = await AuthServices.changePassword(me, passwordData);
    //set refress token on cookies
  res.cookie('refreshToken', result.refreshToken, {
    secure: config.NODE_ENV === 'production',
    httpOnly: true,
    sameSite: 'none',
    maxAge: 1000 * 60 * 60 * 24 * 365,
  });
    sendResponse(res, {
      statusCode: httpStatus.OK,
      success: true,
      message: 'Password is updated succesfully!',
      data: result,
    });
  });
const resetPassword = catchAsync(async (req, res) => {
    const { ...passwordData } = req.body;
  // console.log("request body",req.body);
    const result = await AuthServices.resetPassword(passwordData);
    
    sendResponse(res, {
      statusCode: httpStatus.OK,
      success: true,
      message: 'Password is updated succesfully!',
      data: result,
    });
  });


const forgotPassword = catchAsync(async (req:Request, res:Response) => {
    const { email}= req.body;
  // console.log("request body",email);
    const result = await AuthServices.forgotPass(email);
    
    sendResponse(res, {
      statusCode: httpStatus.OK,
      success: true,
      message: 'Otp send succesfully!',
      data: result,
    });
  });
const verifyYourOTP = catchAsync(async (req:Request, res:Response) => {
    const { email,otp}= req.body;
  // console.log("request body",req.body);
    const result = await AuthServices.verifyOTP(email,otp);
    
    sendResponse(res, {
      statusCode: httpStatus.OK,
      success: true,
      message: 'Otp Verify succesfully!',
      data: result,
    });
  });
  const refreshToken = catchAsync(async (req, res) => {
    // const { refreshToken } = req.cookies;
    const { refreshToken } = req.body;
    // console.log('refreshToken',refreshToken);
  
    const result = await AuthServices.refreshToken(refreshToken);
  
    sendResponse(res, {
      statusCode: httpStatus.OK,
      success: true,
      message: 'Access token is retrieved succesfully!',
      data: result,
    });
  });



const accountDeletionPage = catchAsync(async (req: Request, res: Response) => {
  res.status(200).send(`
    <!DOCTYPE html>
    <html lang="en">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Account Deletion Request</title>
        <style>
            body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #f4f7f6; display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; }
            .card { background: white; padding: 40px; border-radius: 12px; box-shadow: 0 4px 20px rgba(0,0,0,0.08); text-align: center; max-width: 400px; width: 90%; }
            .icon { font-size: 50px; color: #4CAF50; margin-bottom: 20px; }
            h1 { color: #333; margin: 0 0 10px; font-size: 24px; }
            p { color: #666; font-size: 16px; line-height: 1.5; margin: 0 0 20px; }
            .footer { font-size: 14px; color: #999; }
        </style>
    </head>
    <body>
        <div class="card">
            <div class="icon">✓</div>
            <h1>Request Received</h1>
            <p>Your account will be deleted soon.</p>
            <p class="footer">If this was a mistake, please contact our support team immediately.</p>
        </div>
    </body>
    </html>
  `);
});






export const AuthControllers = {
  registerUser,userLogin,changePassword,refreshToken,forgotPassword,verifyYourOTP,resetPassword,VerifyOtpForRegistration,resendOtp,AdminLogin,accountDeletionPage
};
