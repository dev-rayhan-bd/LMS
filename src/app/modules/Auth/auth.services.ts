import AppError from "../../errors/AppError";

import httpStatus from "http-status";
import { TLoginAdmin, TLoginUser } from "./auth.interface";
import { createToken, verifyToken } from "./auth.utils";

import { JwtPayload } from "jsonwebtoken";
import bcrypt from "bcrypt";

import { TUser } from "../User/user.interface";
import { UserModel, normalizeEmail } from "../User/user.model";
import { sendMail } from "../../utils/sendMail";
import config from "../../config";
import { sendNotificationToAdmins } from "../../utils/sendNotification";
import crypto from "crypto";
import { CourseModel } from "../Course/course.model";
import { deleteUploadedFile } from "../../middleware/upload";

const hashResetToken = (token: string) =>
  crypto.createHash("sha256").update(token.trim().toLowerCase()).digest("hex");


// register new user
// const registeredUserIntoDB = async (payload: TUser) => {
//   const existing = await UserModel.isUserExistsByEmail(payload.email);
//   if (existing) {
//     throw new AppError(httpStatus.CONFLICT, "This user already exists!");
//   }
// const firstName=payload.firstName
// const lastName=payload.lastName
// const fullName=`${firstName} ${lastName}`
// payload.fullName=fullName
//   const refercode = await generateReferCode();

//   const otp = generateOtp();

//   const newUserData = {
//     ...payload,
//     refercode,
//     verification: {
//       code: otp,
//       expireDate: new Date(Date.now() + 1 * 60 * 1000), // 1-minute expiry
//     },
//   };

//   console.log("new user----->", newUserData);

//   const user = await UserModel.create(newUserData);

//   // Send OTP email
//   await sendMail(
//     payload.email,
//     "Your OTP Code",
//     `Your OTP code is: ${otp}. It will expire in 1 minute.`
//   );

//   return {
//     result: user,
//   };
// };

// Import necessary utilities


// Wrong OTP guesses allowed before the OTP is discarded (a new one must be requested).
const MAX_OTP_ATTEMPTS = 5;

/**
 * Counts one guess for the current OTP *before* it is compared. The counter is raised
 * atomically and only while it is below the limit, so many parallel requests can never
 * get more than MAX_OTP_ATTEMPTS guesses. Once the limit is reached the OTP is discarded.
 */
const consumeOtpAttempt = async (userId: unknown) => {
  const claimed = await UserModel.findOneAndUpdate(
    {
      _id: userId as any,
      $or: [
        { 'verification.attempts': { $lt: MAX_OTP_ATTEMPTS } },
        { 'verification.attempts': { $exists: false } },
      ],
    },
    { $inc: { 'verification.attempts': 1 } },
    { new: true }
  ).select('_id');
  if (!claimed) {
    await UserModel.findByIdAndUpdate(userId, {
      $set: { 'verification.code': null, 'verification.expireDate': null, 'verification.attempts': 0 },
    });
    throw new AppError(
      httpStatus.TOO_MANY_REQUESTS,
      'Too many wrong attempts. Please request a new OTP.'
    );
  }
};

// Roles a user may choose at self-registration. superAdmin is never allowed here.
const SELF_REGISTER_ROLES = ['student', 'teacher', 'assistant', 'parent'] as const;
// Profile fields a user may set at registration; everything else (role escalation,
// isOtpVerified, status, parentIds, zoom tokens, _id, ...) is ignored.
const REGISTER_OPTIONAL_FIELDS = ['contact', 'image', 'gender', 'about', 'dob'] as const;

// An account that never verified its email may be registered again after this long
// (e.g. the user typed a wrong address, or never received the OTP).
const UNVERIFIED_ACCOUNT_TTL_MS = 10 * 60 * 1000;

/** 6-digit OTP from a cryptographically secure source. */
export const generateOtp = () => crypto.randomInt(100000, 1000000).toString();

/**
 * Throws 409 if the email belongs to an account. An account that never verified its OTP,
 * is older than UNVERIFIED_ACCOUNT_TTL_MS and is not referenced anywhere is removed instead,
 * so the email can be registered again.
 */
const ensureEmailIsFree = async (rawEmail: unknown) => {
  const email = normalizeEmail(rawEmail);
  if (!email) return;
  const existing = await UserModel.findOne({ email }).select('_id isOtpVerified createdAt image');
  if (!existing) return;

  const createdAt = (existing as any).createdAt as Date | undefined;
  const isStale =
    !existing.isOtpVerified &&
    createdAt instanceof Date &&
    Date.now() - createdAt.getTime() > UNVERIFIED_ACCOUNT_TTL_MS;

  if (isStale) {
    const [inCourse, isParent] = await Promise.all([
      CourseModel.exists({
        $or: [{ students: existing._id }, { teacherId: existing._id }, { assistantIds: existing._id }],
      }),
      UserModel.exists({ parentIds: existing._id }),
    ]);
    if (!inCourse && !isParent) {
      const removed = await UserModel.deleteOne({ _id: existing._id, isOtpVerified: false });
      if (removed.deletedCount === 1) {
        await deleteUploadedFile(existing.image);
        return;
      }
    }
  }
  throw new AppError(httpStatus.CONFLICT, "This user already exists!");
};

const registeredUserIntoDB = async (rawPayload: TUser) => {
  const input = (rawPayload ?? {}) as unknown as Record<string, unknown>;

  for (const field of ['firstName', 'lastName', 'email', 'password'] as const) {
    if (typeof input[field] !== 'string' || (input[field] as string).trim() === '') {
      throw new AppError(httpStatus.BAD_REQUEST, `${field} is required`);
    }
  }
  if (!SELF_REGISTER_ROLES.includes(input.role as (typeof SELF_REGISTER_ROLES)[number])) {
    throw new AppError(
      httpStatus.BAD_REQUEST,
      `role must be one of: ${SELF_REGISTER_ROLES.join(', ')}`
    );
  }

  const payload: Record<string, unknown> = {
    firstName: (input.firstName as string).trim(),
    lastName: (input.lastName as string).trim(),
    email: (input.email as string).trim().toLowerCase(),
    password: input.password,
    // Optional: a device without push support can still register.
    fcmToken: typeof input.fcmToken === 'string' ? input.fcmToken.trim() : '',
    role: input.role,
  };
  for (const field of REGISTER_OPTIONAL_FIELDS) {
    if (input[field] !== undefined && input[field] !== null && input[field] !== '') {
      payload[field] = input[field];
    }
  }

  await ensureEmailIsFree(payload.email);

  // Set default full name
  payload.fullName = `${payload.firstName} ${payload.lastName}`;
  const otp = generateOtp();

  // Logic: Only Teacher and Assistant need Admin Approval
  let userStatus = 'in-progress';
  if (payload.role === 'teacher' || payload.role === 'assistant') {
    userStatus = 'pending';
  }

  const newUserData = {
    ...payload,
    isOtpVerified: false,
    status: userStatus, // Setting status based on role
    verification: {
      code: otp,
      expireDate: new Date(Date.now() + 1 * 60 * 1000),
    },
  };

  const user = await UserModel.create(newUserData);

  // Send OTP for email verification. If the email cannot be sent, undo the registration so
  // the user can simply try again (instead of being stuck with "This user already exists!").
  try {
    await sendMail(payload.email as string, "Your OTP Code", `Your OTP code is: ${otp}`);
  } catch (error) {
    await UserModel.deleteOne({ _id: user._id });
    throw new AppError(
      httpStatus.SERVICE_UNAVAILABLE,
      "Could not send the OTP email. Please try again."
    );
  }

  // Notify Admin if the new user is a Teacher or Assistant (only once the account really exists)
  if (payload.role === 'teacher' || payload.role === 'assistant') {
    await sendNotificationToAdmins(
      'New Approval Request! 👤',
      `A new ${payload.role}, ${payload.fullName}, has registered and is waiting for your approval.`,
      'general'
    );
  }

  return { result: user };
};





export const verifyOTPForRegistration = async (email: string, otp: string) => {
  const user = await UserModel.findOne({ email: normalizeEmail(email) });
  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, "User not found");
  }

  // This endpoint only completes registration. Without this check, a forgot-password OTP
  // could be used here as a password-less login for an already verified account.
  if (user.isOtpVerified) {
    // A verified account still waiting for admin approval gets the same answer as the first,
    // successful verification, so the app can show "pending approval" instead of an error.
    if (user.status === 'pending') {
      throw new AppError(
        httpStatus.LOCKED,
        "OTP verified successfully! However, your account is pending admin approval. You can login once approved."
      );
    }
    throw new AppError(httpStatus.BAD_REQUEST, "User is already verified!");
  }
  if (user.status === 'blocked') {
    throw new AppError(httpStatus.FORBIDDEN, 'Your account is blocked by admin!');
  }

  //  Check OTP expiry
  if (
    !user.verification?.expireDate ||
    user.verification.expireDate < new Date()
  ) {
    throw new AppError(
      httpStatus.UNAUTHORIZED,
      "OTP has expired,resend Otp And try again"
    );
  }

  //  Compare OTP
  await consumeOtpAttempt(user._id);
  const isMatch = user.compareVerificationCode(otp);
  if (!isMatch) {
    throw new AppError(httpStatus.UNAUTHORIZED, "OTP not matched, try again");
  }
  // when otp is verified
  user.isOtpVerified = true;
  //  If successful, you can clear the OTP
  user.verification = undefined;
  await user.save();

  if (user.status === 'pending') {
    throw new AppError(
      httpStatus.LOCKED,
      "OTP verified successfully! However, your account is pending admin approval. You can login once approved."
    );
  }

  // Generate JWT tokens
  const jwtPayload = {
    userId: user._id!.toString(),
    role: user?.role,
  };
  const accessToken = createToken(
    jwtPayload,
    config.jwt_access_secret as string,
    config.jwt_access_expires_in as string
  );
  const refreshToken = createToken(
    jwtPayload,
    config.jwt_refresh_secret as string,
    config.jwt_refresh_expires_in as string
  );
    await sendNotificationToAdmins(
    'New User Registered! 👤',
    `${user.fullName} has just joined Educology.`,
    'general'
  );
  return {
    status: httpStatus.OK,
    message: "OTP verified successfully",
    accessToken,
    refreshToken,
  };
};
// resend otp
// auth.service.ts

// Mail problems are reported as 503 with a clear message instead of a bare 500.
const sendOtpMail = async (to: string, subject: string, text: string) => {
  try {
    await sendMail(to, subject, text);
  } catch (error: any) {
    console.error("OTP mail error:", error?.message ?? error);
    throw new AppError(httpStatus.SERVICE_UNAVAILABLE, "Could not send the OTP email. Please try again.");
  }
};

const resendOTP = async (email: string) => {
  const user = await UserModel.findOne({ email: normalizeEmail(email) });

  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, "User not found!");
  }

  if (user.isOtpVerified) {
    throw new AppError(httpStatus.BAD_REQUEST, "User is already verified!");
  }

  if (user.verification?.expireDate) {
    const lastOtpTime =
      new Date(user.verification.expireDate).getTime() - 60 * 1000; // OTP creation time
    const now = Date.now();
    const timeDiff = (now - lastOtpTime) / 1000; // seconds

    if (timeDiff < 30) {
      const waitTime = Math.ceil(30 - timeDiff);
      throw new AppError(
        httpStatus.TOO_MANY_REQUESTS,
        `Please wait ${waitTime} seconds before requesting a new OTP`
      );
    }
  }

  const otp = generateOtp();

  const hashedOtp = bcrypt.hashSync(otp, Number(config.bcrypt_salt_rounds));

  await UserModel.findByIdAndUpdate(user._id, {
    verification: {
      code: hashedOtp,
      expireDate: new Date(Date.now() + 1 * 60 * 1000), // 1-minute expiry
    },
  });

  await sendOtpMail(
    user.email,
    "Your New OTP Code",
    `Your new OTP code is: ${otp}. It will expire in 1 minute.`
  );

  return {
    message: "OTP sent successfully!",
  };
};
// login user
const loginUser = async (payload: TLoginUser) => {
  const user = await UserModel.isUserExistsByEmail(payload.email);
  // console.log('login user',user);
  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, "This user is not found!");
  }
  if (!(await UserModel.isPasswordMatched(payload?.password, user?.password))) {
    throw new AppError(httpStatus.BAD_REQUEST, "Password is incorrect!");
  }
  // Ensure OTP is verified
  if (!user.isOtpVerified) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "OTP verification is required before logging in!"
    );
  }

  if (user.status === 'pending') {
    throw new AppError(
      httpStatus.LOCKED,
      "Your account is still pending admin approval. Please wait for confirmation."
    );
  }
if (user.status === 'blocked') {
  throw new AppError(httpStatus.FORBIDDEN, 'Your account is blocked by admin!');
}

  // Save this device's push token only after a successful login, and remove it from any
  // other account that used the same device, so one user never gets another user's
  // notifications (e.g. a parent and a student sharing a phone).
  if (payload.fcmToken) {
    await UserModel.updateMany(
      { fcmToken: payload.fcmToken, _id: { $ne: user._id } },
      { $set: { fcmToken: '' } }
    );
    await UserModel.findByIdAndUpdate(user._id, { fcmToken: payload.fcmToken });
  }
  // Logging in with the password cancels a forgot-password reset that was never used.
  if (user.passwordResetAllowedUntil) {
    await UserModel.updateOne(
      { _id: user._id },
      { $set: { passwordResetAllowedUntil: null, passwordResetTokenHash: null } }
    );
  }

  const jwtPayload = {
    userId: user._id!.toString(),
    role: user?.role,
  };

  const accessToken = createToken(
    jwtPayload,
    config.jwt_access_secret as string,
    config.jwt_access_expires_in as string
  );
  const refreshToken = createToken(
    jwtPayload,
    config.jwt_refresh_secret as string,
    config.jwt_refresh_expires_in as string
  );

  return {
    accessToken,
    refreshToken,
  };
};
const loginAdmin = async (payload: TLoginAdmin) => {
  const user = await UserModel.isUserExistsByEmail(payload.email);
  // console.log('login user',user);
  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, "This user is not found!");
  }
  if (!(await UserModel.isPasswordMatched(payload?.password, user?.password))) {
    throw new AppError(httpStatus.BAD_REQUEST, "Password is incorrect!");
  }

  // Only superAdmin can access the dashboard
  if (user.role !== 'superAdmin') {
    throw new AppError(
      httpStatus.UNAUTHORIZED,
      'Access denied! Only administrators can access the dashboard.'
    );
  }

  // Ensure OTP is verified
  if (!user.isOtpVerified) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "OTP verification is required before logging in!"
    );
  }

  if (user.status === 'pending') {
    throw new AppError(
      httpStatus.LOCKED,
      "Your account is still pending admin approval. Please wait for confirmation."
    );
  }

if (user.status === 'blocked') {
  throw new AppError(httpStatus.FORBIDDEN, 'Your account is blocked by admin!');
}

if (user.status !== 'in-progress') {
  throw new AppError(httpStatus.FORBIDDEN, 'Your account is not active!');
}

  const jwtPayload = {
    userId: user._id!.toString(),
    role: user?.role,
  };

  const accessToken = createToken(
    jwtPayload,
    config.jwt_access_secret as string,
    config.jwt_access_expires_in as string
  );
  const refreshToken = createToken(
    jwtPayload,
    config.jwt_refresh_secret as string,
    config.jwt_refresh_expires_in as string
  );

  return {
    accessToken,
    refreshToken,
  };
};

// change password api
const changePassword = async (
  me: JwtPayload,
  payload: { oldPassword: string; newPassword: string }
) => {
  // checking if the user exists
  const user = await UserModel.isUserExistsById(me.userId);
  
  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, "This user is not found!");
  }

  // check user status
  if (user.status === "blocked") {
    throw new AppError(httpStatus.FORBIDDEN, "This user is blocked!");
  }

  // checking if the password is correct
  const isPasswordMatched = await UserModel.isPasswordMatched(
    payload.oldPassword, 
    user?.password
  );
  
  if (!isPasswordMatched) {
    throw new AppError(httpStatus.FORBIDDEN, "Old password is incorrect!");
  }

  //  Check: new password should not be same as old password
  if (payload.oldPassword === payload.newPassword) {
    throw new AppError(
      httpStatus.BAD_REQUEST, 
      "New password cannot be same as old password!"
    );
  }

  // hash new password
  const newHashedPassword = await bcrypt.hash(
    payload.newPassword,
    Number(config.bcrypt_salt_rounds)
  );


  const passwordChangedAt = new Date(Date.now() - 1000);

  const updated = await UserModel.findOneAndUpdate(
    { _id: user._id },
    {
      password: newHashedPassword,
      passwordChangedAt: passwordChangedAt,
      // A pending forgot-password reset is cancelled by any successful password change.
      passwordResetAllowedUntil: null,
      passwordResetTokenHash: null,
    }
  );
  if (!updated) {
    throw new AppError(httpStatus.NOT_FOUND, "This user is not found!");
  }

  // Create new tokens AFTER setting passwordChangedAt
  const jwtPayload = {
    userId: user._id!.toString(),
    role: user?.role,
  };

  const accessToken = createToken(
    jwtPayload,
    config.jwt_access_secret as string,
    config.jwt_access_expires_in as string
  );
  
  const refreshToken = createToken(
    jwtPayload,
    config.jwt_refresh_secret as string,
    config.jwt_refresh_expires_in as string
  );

  return { accessToken, refreshToken };
};
// forgot password api
const resetPassword = async (payload: {
  email: string;
  newPassword: string;
  resetToken?: string;
}) => {
  // Older app versions send no token; they still rely on the 10-minute window opened by
  // /verifyOtp. Once REQUIRE_PASSWORD_RESET_TOKEN is on, the token is mandatory.
  if (!payload.resetToken && config.require_password_reset_token) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "Please verify the OTP sent to your email before resetting your password."
    );
  }
  // checking if the user is exist
  // console.log("payload->",payload);
  const user = await UserModel.isUserExistsByEmail(payload.email);
  //   console.log('change pass user',user);
  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, "This user is not found !");
  }
  if (user.status === "blocked") {
    throw new AppError(httpStatus.FORBIDDEN, "Your account is blocked by admin!");
  }

  //hash new password
  const newHashedPassword = await bcrypt.hash(
    payload.newPassword,
    Number(config.bcrypt_salt_rounds)
  );

  // A reset is only allowed right after the forgot-password OTP was verified (/verifyOtp),
  // and only once: the permission is consumed atomically by this same update.
  // A token that was sent must match the one issued by /verifyOtp (only its hash is stored).
  const updated = await UserModel.findOneAndUpdate(
    {
      _id: user._id,
      passwordResetAllowedUntil: { $gt: new Date() },
      ...(payload.resetToken ? { passwordResetTokenHash: hashResetToken(payload.resetToken) } : {}),
    },
    {
      password: newHashedPassword,
      passwordChangedAt: new Date(),
      passwordResetAllowedUntil: null,
      passwordResetTokenHash: null,
    }
  );
  if (!updated) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      "Please verify the OTP sent to your email before resetting your password."
    );
  }
  //   console.log('pass change 89 line',result);
  return null;
};

// refresh token

const refreshToken = async (token: string) => {
  // checking if the given token is valid
  const decoded = verifyToken(token, config.jwt_refresh_secret as string);

  const { userId, iat } = decoded;

  // checking if the user is exist
  const user = await UserModel.isUserExistsById(userId);

  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, "This user is not found !");
  }

  // checking if the user is blocked
  const userStatus = user?.status;

  if (userStatus === "blocked") {
    throw new AppError(httpStatus.FORBIDDEN, "This user is blocked ! !");
  }

  if (
    user.passwordChangedAt &&
    UserModel.isJWTIssuedBeforePasswordChanged(
      user.passwordChangedAt,
      iat as number
    )
  ) {
    throw new AppError(httpStatus.UNAUTHORIZED, "You are not authorized !");
  }

  const jwtPayload = {
    userId: user._id!.toString(),
    role: user?.role,
  };

  const accessToken = createToken(
    jwtPayload,
    config.jwt_access_secret as string,
    config.jwt_access_expires_in as string
  );

  return {
    accessToken,
  };
};

export const forgotPass = async (email: string) => {
  const user = await UserModel.findOne({ email: normalizeEmail(email) });

  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, "User not found");
  }
  if (user.status === "blocked") {
    throw new AppError(httpStatus.FORBIDDEN, "Your account is blocked by admin!");
  }

  // Same 30-second cooldown as /resendOtp, so this cannot be used to flood an inbox.
  if (user.verification?.expireDate) {
    const lastOtpTime = new Date(user.verification.expireDate).getTime() - 60 * 1000;
    const secondsSinceLast = (Date.now() - lastOtpTime) / 1000;
    if (secondsSinceLast < 30) {
      throw new AppError(
        httpStatus.TOO_MANY_REQUESTS,
        `Please wait ${Math.ceil(30 - secondsSinceLast)} seconds before requesting a new OTP`
      );
    }
  }

  // 1. Generate 6-digit OTP
  const otp = generateOtp();

  // 2. Save OTP + expiration to user object
  user.verification = {
    code: otp,
    expireDate: new Date(Date.now() + 1 * 60 * 1000), // 1 minute expiry
  };

  // 3. Save user to trigger pre-save hook (which hashes the OTP)
  await user.save();

  // 4. Send email
  await sendOtpMail(
    user.email,
    "Your OTP Code",
    `Your OTP code is: ${otp}. It will expire in 1 minute.`
  );
};
export const verifyOTP = async (email: string, otp: string) => {
  const user = await UserModel.findOne({ email: normalizeEmail(email) });
  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, "User not found");
  }
  if (user.status === "blocked") {
    throw new AppError(httpStatus.FORBIDDEN, "Your account is blocked by admin!");
  }

  //  Check OTP expiry
  if (
    !user.verification?.expireDate ||
    user.verification.expireDate < new Date()
  ) {
    throw new AppError(
      httpStatus.UNAUTHORIZED,
      "OTP has expired,resend Otp And try again"
    );
  }

  //  Compare OTP
  await consumeOtpAttempt(user._id);
  const isMatch = user.compareVerificationCode(otp);
  if (!isMatch) {
    throw new AppError(httpStatus.UNAUTHORIZED, "OTP not matched, try again");
  }

  //  If successful, clear the OTP and allow one password reset within the next 10 minutes
  user.verification = undefined;
  // The app passes resetToken to /resetPass; only its hash is kept in the database.
  const resetToken = crypto.randomBytes(32).toString("hex");
  user.passwordResetAllowedUntil = new Date(Date.now() + 10 * 60 * 1000);
  user.passwordResetTokenHash = hashResetToken(resetToken);
  await user.save();

  return {
    status: httpStatus.OK,
    message: "OTP verified successfully",
    resetToken,
    resetTokenExpiresInSeconds: 10 * 60,
  };
};

export const AuthServices = {
  registeredUserIntoDB,
  ensureEmailIsFree,
  loginUser,
  changePassword,
  refreshToken,
  forgotPass,
  verifyOTP,
  verifyOTPForRegistration,
  resetPassword,
  resendOTP,
  loginAdmin
};
